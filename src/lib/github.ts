// Hand-written client for the part of the GitHub REST API the app uses.
// The token is sent only in the Authorization header, never in a URL, and is
// never logged or put into an error message.

import { config, isWritablePath } from '../config.ts';
import { ConflictError, RepoError } from './client.ts';
import type { BranchRef, CommitInput, FileAt, Head, MergeResult, RateLimit, RepoClient } from './client.ts';

export interface GitHubOptions {
  owner: string;
  repo: string;
  token: string;
  apiBase?: string;
  mainBranch?: string;
  /** Injected in tests. */
  fetchImpl?: typeof fetch;
  retries?: number;
}

const JSON_ACCEPT = 'application/vnd.github+json';
const RAW_ACCEPT = 'application/vnd.github.raw+json';
const API_VERSION = '2022-11-28';

interface RequestOptions { accept?: string; body?: unknown; /** Path is relative to the API root, not the repository. */ root?: boolean }

export function encodePath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}

function decodeBase64Utf8(data: string): string {
  const binary = atob(data.replace(/\s+/g, ''));
  const bytes = Uint8Array.from(binary, ch => ch.charCodeAt(0));
  return new TextDecoder('utf-8').decode(bytes);
}

export class GitHubClient implements RepoClient {
  readonly demo = false;
  readonly owner: string;
  readonly repo: string;
  readonly #token: string;
  readonly #apiBase: string;
  readonly #main: string;
  readonly #fetch: typeof fetch;
  readonly #retries: number;

  constructor(options: GitHubOptions) {
    this.owner = options.owner;
    this.repo = options.repo;
    this.#token = options.token;
    this.#apiBase = options.apiBase ?? config.apiBase;
    this.#main = options.mainBranch ?? config.mainBranch;
    this.#fetch = options.fetchImpl ?? ((input, init) => fetch(input, init));
    this.#retries = options.retries ?? config.commitRetries;
  }

  get #base(): string {
    return `${this.#apiBase}/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}`;
  }

  async #send(method: string, path: string, options: RequestOptions = {}): Promise<Response> {
    const headers: Record<string, string> = {
      Accept: options.accept ?? JSON_ACCEPT,
      Authorization: `Bearer ${this.#token}`,
      'X-GitHub-Api-Version': API_VERSION,
    };
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    let response: Response;
    try {
      response = await this.#fetch(`${options.root ? this.#apiBase : this.#base}${path}`, {
        method,
        headers,
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      });
    } catch {
      throw new RepoError(0, 'network request failed');
    }
    if (response.ok) return response;
    let message = response.statusText || 'request failed';
    try {
      const data: unknown = await response.json();
      if (data && typeof data === 'object' && typeof (data as { message?: unknown }).message === 'string') {
        message = (data as { message: string }).message;
      }
    } catch { /* body was not JSON */ }
    const rateLimited = (response.status === 403 || response.status === 429)
      && (response.headers.get('x-ratelimit-remaining') === '0' || /rate limit/i.test(message));
    throw new RepoError(response.status, message, rateLimited);
  }

  async #json<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
    const response = await this.#send(method, path, options);
    if (response.status === 204) return undefined as T;
    return await response.json() as T;
  }

  async readRaw(path: string, ref: string): Promise<string> {
    const response = await this.#send('GET', `/contents/${encodePath(path)}?ref=${encodeURIComponent(ref)}`, { accept: RAW_ACCEPT });
    return await response.text();
  }

  async readFile(path: string, ref: string): Promise<FileAt | null> {
    let data: { type?: string; sha?: string; content?: string; encoding?: string };
    try {
      data = await this.#json('GET', `/contents/${encodePath(path)}?ref=${encodeURIComponent(ref)}`);
    } catch (err) {
      if (err instanceof RepoError && err.status === 404) return null;
      throw err;
    }
    if (Array.isArray(data) || data.type !== 'file' || typeof data.sha !== 'string') {
      throw new RepoError(422, `${path} is not a file`);
    }
    // Files over 1 MB come back without content; read them through the raw media type.
    const text = data.encoding === 'base64' && typeof data.content === 'string' && data.content !== ''
      ? decodeBase64Utf8(data.content)
      : await this.readRaw(path, ref);
    return { text, sha: data.sha };
  }

  async getHead(branch: string = this.#main): Promise<Head> {
    const ref = await this.#json<{ object: { sha: string } }>('GET', `/git/ref/heads/${encodePath(branch)}`);
    const commit = await this.#json<{ tree: { sha: string } }>('GET', `/git/commits/${ref.object.sha}`);
    return { commitSha: ref.object.sha, treeSha: commit.tree.sha };
  }

  /**
   * One commit for the whole change: ref -> commit -> tree -> commit -> fast-forward ref.
   * When the branch moved since the caller read it, the touched paths are compared with
   * what the caller saw; a difference is a conflict, otherwise the change is rebuilt on
   * the new head. A rejected fast-forward (422/409) is retried up to `retries` times.
   * A file with null content is deleted.
   */
  async commitFiles(input: CommitInput): Promise<{ commitSha: string }> {
    for (const file of input.files) {
      if (!isWritablePath(file.path)) {
        throw new Error(`refusing to write outside data/ (and the merge plan files), or to a path under data/updates or data/captures that is not a timeline or capture file: ${file.path}`);
      }
    }
    let checkedAt = input.base.commitSha;
    for (let attempt = 0; attempt <= this.#retries; attempt++) {
      const head = await this.getHead();
      if (head.commitSha !== checkedAt) {
        const changed: string[] = [];
        for (const file of input.files) {
          const current = await this.readFile(file.path, head.commitSha);
          if ((current?.sha ?? null) !== (input.base.shas[file.path] ?? null)) changed.push(file.path);
        }
        if (changed.length > 0) throw new ConflictError('the files changed in the repository', changed);
        checkedAt = head.commitSha;
      }
      const tree = await this.#json<{ sha: string }>('POST', '/git/trees', {
        body: {
          base_tree: head.treeSha,
          // A null sha removes the path from the tree.
          tree: input.files.map(file => (file.content === null
            ? { path: file.path, mode: '100644', type: 'blob', sha: null }
            : { path: file.path, mode: '100644', type: 'blob', content: file.content })),
        },
      });
      const commit = await this.#json<{ sha: string }>('POST', '/git/commits', {
        body: { message: input.message, tree: tree.sha, parents: [head.commitSha] },
      });
      try {
        await this.#json('PATCH', `/git/refs/heads/${encodePath(this.#main)}`, { body: { sha: commit.sha, force: false } });
        return { commitSha: commit.sha };
      } catch (err) {
        if (err instanceof RepoError && (err.status === 422 || err.status === 409)) continue;
        throw err;
      }
    }
    throw new ConflictError(
      `the repository kept changing during ${this.#retries + 1} attempts. Nothing was written; try again in a moment.`,
    );
  }

  async listBranches(prefix: string): Promise<BranchRef[]> {
    const refs = await this.#json<{ ref: string; object: { sha: string } }[]>(
      'GET', `/git/matching-refs/heads/${encodePath(prefix)}?per_page=100`,
    );
    return refs
      .filter(r => r.ref.startsWith('refs/heads/'))
      .map(r => ({ name: r.ref.slice('refs/heads/'.length), sha: r.object.sha }));
  }

  async changedFiles(base: string, head: string): Promise<string[]> {
    const data = await this.#json<{ files?: { filename: string }[] }>(
      'GET', `/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}?per_page=100`,
    );
    return (data.files ?? []).map(f => f.filename);
  }

  async contains(commitSha: string, ref: string): Promise<boolean> {
    if (commitSha === ref) return true;
    try {
      const data = await this.#json<{ status?: string }>(
        'GET', `/compare/${encodeURIComponent(commitSha)}...${encodeURIComponent(ref)}?per_page=1`,
      );
      return data.status === 'ahead' || data.status === 'identical';
    } catch (err) {
      if (err instanceof RepoError && err.status === 404) return false;
      throw err;
    }
  }

  async merge(base: string, head: string, message: string): Promise<MergeResult> {
    const response = await this.#send('POST', '/merges', { body: { base, head, commit_message: message } });
    if (response.status === 204) return { merged: false, sha: null };
    const data = await response.json() as { sha?: string };
    return { merged: true, sha: data.sha ?? null };
  }

  async deleteBranch(name: string): Promise<void> {
    try {
      await this.#send('DELETE', `/git/refs/heads/${encodePath(name)}`);
    } catch (err) {
      // Already gone (deleted elsewhere, or by a repeated tap): the outcome the caller wanted.
      if (err instanceof RepoError && (err.status === 404 || (err.status === 422 && /does not exist/i.test(err.message)))) return;
      throw err;
    }
  }

  async repoExists(): Promise<boolean> {
    try {
      await this.#json('GET', '');
      return true;
    } catch (err) {
      if (err instanceof RepoError && err.status === 404) return false;
      throw err;
    }
  }

  async rateLimit(): Promise<RateLimit | null> {
    const data = await this.#json<{ resources?: { core?: { limit: number; remaining: number; reset: number } } }>('GET', '/rate_limit', { root: true });
    const core = data.resources?.core;
    return core ? { limit: core.limit, remaining: core.remaining, resetAt: new Date(core.reset * 1000).toISOString() } : null;
  }
}

import { describe, expect, it } from 'vitest';
import { ConflictError, describeError, RepoError } from '../src/lib/client.ts';
import { GitHubClient } from '../src/lib/github.ts';
import { loadIndex, LoadError } from '../src/lib/load.ts';

const TOKEN = 'test-token-not-real';

interface Call { method: string; url: string; headers: Record<string, string>; body: unknown; init: RequestInit }
type Reply = { status?: number; json?: unknown; text?: string; headers?: Record<string, string> };
type Handler = (call: Call) => Reply | undefined;

function mockFetch(handler: Handler) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const call: Call = {
      method: init.method ?? 'GET',
      url: String(input),
      headers: init.headers as Record<string, string>,
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
      init,
    };
    calls.push(call);
    const reply = handler(call) ?? { status: 404, json: { message: 'Not Found' } };
    const status = reply.status ?? 200;
    const body = status === 204 ? null : reply.text ?? JSON.stringify(reply.json ?? {});
    return new Response(body, { status, headers: reply.headers });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

const client = (fetchImpl: typeof fetch) => new GitHubClient({ owner: 'someone', repo: 'data-repo', token: TOKEN, fetchImpl });
const path = (call: Call) => call.url.replace('https://api.github.com/repos/someone/data-repo', '');
const b64 = (text: string) => btoa(String.fromCharCode(...new TextEncoder().encode(text)));

describe('reads', () => {
  it('reads a raw file from a ref with the raw media type and no caching', async () => {
    const { fetchImpl, calls } = mockFetch(() => ({ text: '{"ok":true}' }));
    const text = await client(fetchImpl).readRaw('index.json', 'index');
    expect(text).toBe('{"ok":true}');
    expect(calls).toHaveLength(1);
    const call = calls[0] as Call;
    expect(call.url).toBe('https://api.github.com/repos/someone/data-repo/contents/index.json?ref=index');
    expect(call.headers.Accept).toBe('application/vnd.github.raw+json');
    expect(call.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(call.init.cache).toBe('no-store');
    expect(call.init.credentials).toBe('omit');
  });

  it('never puts the token in a URL', async () => {
    const { fetchImpl, calls } = mockFetch(() => ({ text: '[]' }));
    const c = client(fetchImpl);
    await c.readRaw('data/notes/2026/a b.md', 'main');
    await c.listBranches('eval/');
    for (const call of calls) expect(call.url).not.toContain(TOKEN);
    expect((calls[0] as Call).url).toContain('/contents/data/notes/2026/a%20b.md?ref=main');
  });

  it('decodes a file with its blob sha, and returns null for a missing file', async () => {
    const { fetchImpl } = mockFetch(call => (path(call).startsWith('/contents/data/products/acme-sheets.json')
      ? { json: { type: 'file', sha: 'blob1', encoding: 'base64', content: `${b64('{"name":"Caf\u00e9"}').slice(0, 10)}\n${b64('{"name":"Caf\u00e9"}').slice(10)}` } }
      : undefined));
    const c = client(fetchImpl);
    expect(await c.readFile('data/products/acme-sheets.json', 'main')).toEqual({ text: '{"name":"Caf\u00e9"}', sha: 'blob1' });
    expect(await c.readFile('data/products/missing.json', 'main')).toBeNull();
  });

  it('lists evaluation branches', async () => {
    const { fetchImpl, calls } = mockFetch(() => ({ json: [{ ref: 'refs/heads/eval/acme-sheets-2026-05-01', object: { sha: 'abc' } }] }));
    expect(await client(fetchImpl).listBranches('eval/')).toEqual([{ name: 'eval/acme-sheets-2026-05-01', sha: 'abc' }]);
    expect(path(calls[0] as Call)).toBe('/git/matching-refs/heads/eval/?per_page=100');
  });

  it('merges and deletes an evaluation branch', async () => {
    const { fetchImpl, calls } = mockFetch(call => (call.method === 'POST' ? { status: 201, json: { sha: 'merge1' } } : { status: 204 }));
    const c = client(fetchImpl);
    expect(await c.merge('main', 'eval/acme-sheets-2026-05-01', 'Accept')).toEqual({ merged: true, sha: 'merge1' });
    await c.deleteBranch('eval/acme-sheets-2026-05-01');
    expect(path(calls[0] as Call)).toBe('/merges');
    expect((calls[0] as Call).body).toEqual({ base: 'main', head: 'eval/acme-sheets-2026-05-01', commit_message: 'Accept' });
    expect((calls[1] as Call).method).toBe('DELETE');
    expect(path(calls[1] as Call)).toBe('/git/refs/heads/eval/acme-sheets-2026-05-01');
  });
});

describe('atomic commit', () => {
  const files = [
    { path: 'data/products/acme-sheets.json', content: '{"a":1}\n' },
    { path: 'data/eval-requests/acme-sheets-20260101T000000Z.json', content: '{"b":2}\n' },
  ];
  const base = { commitSha: 'head1', shas: { 'data/products/acme-sheets.json': 'blobA', 'data/eval-requests/acme-sheets-20260101T000000Z.json': null } };

  it('makes one commit: ref, commit, tree, commit, fast-forward ref', async () => {
    const { fetchImpl, calls } = mockFetch(call => {
      const p = path(call);
      if (call.method === 'GET' && p === '/git/ref/heads/main') return { json: { object: { sha: 'head1' } } };
      if (call.method === 'GET' && p === '/git/commits/head1') return { json: { tree: { sha: 'tree1' } } };
      if (call.method === 'POST' && p === '/git/trees') return { status: 201, json: { sha: 'tree2' } };
      if (call.method === 'POST' && p === '/git/commits') return { status: 201, json: { sha: 'commit2' } };
      if (call.method === 'PATCH' && p === '/git/refs/heads/main') return { json: { object: { sha: 'commit2' } } };
      return undefined;
    });
    const result = await client(fetchImpl).commitFiles({ message: 'two files', files, base });
    expect(result).toEqual({ commitSha: 'commit2' });
    expect(calls.map(c => `${c.method} ${path(c)}`)).toEqual([
      'GET /git/ref/heads/main',
      'GET /git/commits/head1',
      'POST /git/trees',
      'POST /git/commits',
      'PATCH /git/refs/heads/main',
    ]);
    expect((calls[2] as Call).body).toEqual({
      base_tree: 'tree1',
      tree: files.map(f => ({ path: f.path, mode: '100644', type: 'blob', content: f.content })),
    });
    expect((calls[3] as Call).body).toEqual({ message: 'two files', tree: 'tree2', parents: ['head1'] });
    expect((calls[4] as Call).body).toEqual({ sha: 'commit2', force: false });
  });

  it('retries after a rejected fast-forward when the touched paths are unchanged', async () => {
    let head = 'head1';
    let patches = 0;
    const { fetchImpl, calls } = mockFetch(call => {
      const p = path(call);
      if (call.method === 'GET' && p === '/git/ref/heads/main') return { json: { object: { sha: head } } };
      if (call.method === 'GET' && p.startsWith('/git/commits/')) return { json: { tree: { sha: `tree-of-${head}` } } };
      if (call.method === 'GET' && p.startsWith('/contents/data/products/acme-sheets.json')) return { json: { type: 'file', sha: 'blobA', encoding: 'base64', content: b64('{}') } };
      if (call.method === 'GET' && p.startsWith('/contents/')) return { status: 404, json: { message: 'Not Found' } };
      if (call.method === 'POST' && p === '/git/trees') return { status: 201, json: { sha: 'tree-new' } };
      if (call.method === 'POST' && p === '/git/commits') return { status: 201, json: { sha: `commit-on-${head}` } };
      if (call.method === 'PATCH') {
        patches += 1;
        if (patches === 1) { head = 'head2'; return { status: 422, json: { message: 'Update is not a fast forward' } }; }
        return { json: {} };
      }
      return undefined;
    });
    const result = await client(fetchImpl).commitFiles({ message: 'm', files, base });
    expect(result.commitSha).toBe('commit-on-head2');
    expect(patches).toBe(2);
    // The second attempt re-read both touched paths at the new head before committing on it.
    const rechecks = calls.filter(c => path(c).startsWith('/contents/') && path(c).endsWith('?ref=head2'));
    expect(rechecks).toHaveLength(2);
    const commits = calls.filter(c => c.method === 'POST' && path(c) === '/git/commits');
    expect((commits[1] as Call).body).toMatchObject({ parents: ['head2'] });
  });

  it('reports a conflict when a touched path changed on the server', async () => {
    const { fetchImpl, calls } = mockFetch(call => {
      const p = path(call);
      if (p === '/git/ref/heads/main') return { json: { object: { sha: 'head9' } } };
      if (p.startsWith('/git/commits/')) return { json: { tree: { sha: 'tree9' } } };
      if (p.startsWith('/contents/data/products/acme-sheets.json')) return { json: { type: 'file', sha: 'blobCHANGED', encoding: 'base64', content: b64('{}') } };
      return undefined;
    });
    const attempt = client(fetchImpl).commitFiles({ message: 'm', files, base });
    await expect(attempt).rejects.toBeInstanceOf(ConflictError);
    await attempt.catch((err: ConflictError) => {
      expect(err.paths).toEqual(['data/products/acme-sheets.json']);
      expect(describeError(err)).toContain('changed in the repository');
    });
    expect(calls.some(c => c.method !== 'GET')).toBe(false);
  });

  it('gives up with a conflict after the initial attempt and 3 retries', async () => {
    let patches = 0;
    const { fetchImpl } = mockFetch(call => {
      const p = path(call);
      if (call.method === 'GET' && p === '/git/ref/heads/main') return { json: { object: { sha: 'head1' } } };
      if (call.method === 'GET' && p.startsWith('/git/commits/')) return { json: { tree: { sha: 'tree1' } } };
      if (call.method === 'POST' && p === '/git/trees') return { status: 201, json: { sha: 'tree2' } };
      if (call.method === 'POST' && p === '/git/commits') return { status: 201, json: { sha: 'commit2' } };
      if (call.method === 'PATCH') { patches += 1; return { status: 422, json: { message: 'Update is not a fast forward' } }; }
      return undefined;
    });
    const attempt = client(fetchImpl).commitFiles({ message: 'm', files, base });
    await expect(attempt).rejects.toBeInstanceOf(ConflictError);
    expect(patches).toBe(4);
    await attempt.catch(err => expect(describeError(err)).toMatch(/Nothing was written/));
  });

  it('refuses to write outside data/', async () => {
    const { fetchImpl, calls } = mockFetch(() => ({ json: {} }));
    const attempt = client(fetchImpl).commitFiles({ message: 'm', files: [{ path: '.github/workflows/x.yml', content: 'x' }], base: { commitSha: 'h', shas: {} } });
    await expect(attempt).rejects.toThrow(/outside data/);
    expect(calls).toHaveLength(0);
  });

  it('refuses a path under data/updates or data/captures that is not a timeline or capture file', async () => {
    const { fetchImpl, calls } = mockFetch(() => ({ json: {} }));
    for (const bad of ['data/updates/../x', 'data/updates/sub/acme-sheets.json', 'data/captures/x.md', 'data/captures/2025/2026-04-20-acme-sheets-4-2-a1b2.md']) {
      const attempt = client(fetchImpl).commitFiles({ message: 'm', files: [{ path: bad, content: 'x' }], base: { commitSha: 'h', shas: {} } });
      await expect(attempt).rejects.toThrow(/refusing to write/);
    }
    expect(calls).toHaveLength(0);
  });

  it('commits a timeline file and a capture file', async () => {
    const paths = ['data/updates/acme-sheets.json', 'data/captures/2026/2026-04-20-acme-sheets-4-2-a1b2.md'];
    const { fetchImpl, calls } = mockFetch(call => {
      const p = path(call);
      if (call.method === 'GET' && p === '/git/ref/heads/main') return { json: { object: { sha: 'head1' } } };
      if (call.method === 'GET' && p === '/git/commits/head1') return { json: { tree: { sha: 'tree1' } } };
      if (call.method === 'POST' && p === '/git/trees') return { status: 201, json: { sha: 'tree2' } };
      if (call.method === 'POST' && p === '/git/commits') return { status: 201, json: { sha: 'commit2' } };
      if (call.method === 'PATCH' && p === '/git/refs/heads/main') return { json: { object: { sha: 'commit2' } } };
      return undefined;
    });
    const result = await client(fetchImpl).commitFiles({
      message: 'update: retract acme-sheets u-002',
      files: paths.map(p => ({ path: p, content: 'x\n' })),
      base: { commitSha: 'head1', shas: {} },
    });
    expect(result.commitSha).toBe('commit2');
    const tree = calls.find(call => call.method === 'POST' && path(call) === '/git/trees')?.body as { tree: { path: string }[] };
    expect(tree.tree.map(item => item.path)).toEqual(paths);
  });
});

describe('errors', () => {
  it('maps status codes to messages a person can act on, without the token', async () => {
    const cases: [number, Record<string, string>, RegExp][] = [
      [401, {}, /token was rejected/],
      [403, {}, /not allowed/],
      [403, { 'x-ratelimit-remaining': '0' }, /rate limit/i],
      [404, {}, /Not found/],
    ];
    for (const [status, headers, expected] of cases) {
      const { fetchImpl } = mockFetch(() => ({ status, json: { message: 'Bad credentials' }, headers }));
      const err = await client(fetchImpl).readRaw('index.json', 'index').catch(e => e as RepoError);
      expect(err).toBeInstanceOf(RepoError);
      expect(describeError(err)).toMatch(expected);
      expect(describeError(err)).not.toContain(TOKEN);
      expect(String((err as RepoError).message)).not.toContain(TOKEN);
    }
  });

  it('reports a network failure', async () => {
    const fetchImpl = (async () => { throw new TypeError('Failed to fetch'); }) as typeof fetch;
    const err = await client(fetchImpl).readRaw('index.json', 'index').catch(e => e as RepoError);
    expect(describeError(err)).toMatch(/No connection/);
  });

  it('tells a missing index branch from a missing repository', async () => {
    const missingBranch = mockFetch(call => (path(call) === '' ? { json: { id: 1 } } : undefined));
    await expect(loadIndex(client(missingBranch.fetchImpl))).rejects.toThrow(/no index yet/);
    const missingRepo = mockFetch(() => undefined);
    const err: unknown = await loadIndex(client(missingRepo.fetchImpl)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LoadError);
    expect((err as Error).message).toMatch(/Repository not found/);
    const emptyRepo = mockFetch(() => ({ status: 409, json: { message: 'Git Repository is empty.' } }));
    await expect(loadIndex(client(emptyRepo.fetchImpl))).rejects.toThrow(/repository is empty/i);
  });

  it('rejects an index with an unknown shape', async () => {
    const { fetchImpl } = mockFetch(() => ({ text: '{"hello":1}' }));
    await expect(loadIndex(client(fetchImpl))).rejects.toThrow(/does not look like an index/);
  });
});

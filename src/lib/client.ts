// The operations the app needs from a data repository. Two implementations:
// GitHubClient (api.github.com) and DemoClient (in-memory synthetic data).

export interface Head { commitSha: string; treeSha: string }
export interface FileAt { text: string; sha: string }
/** A file to write, or to delete when `content` is null. */
export interface CommitFile { path: string; content: string | null }

/** The state the caller read before preparing a change. */
export interface CommitBase {
  /** Head commit of the main branch when the touched paths were read. */
  commitSha: string;
  /** Blob sha of every touched path at that commit; null when the path did not exist. */
  shas: Record<string, string | null>;
}

export interface CommitInput { message: string; files: CommitFile[]; base: CommitBase }
export interface BranchRef { name: string; sha: string }
export interface MergeResult { merged: boolean; sha: string | null }

export interface RepoClient {
  readonly demo: boolean;
  /** Raw text of a file at a ref. Rejects with a 404 RepoError when missing. */
  readRaw(path: string, ref: string): Promise<string>;
  /** Text and blob sha of a file at a ref, or null when it does not exist. */
  readFile(path: string, ref: string): Promise<FileAt | null>;
  getHead(branch?: string): Promise<Head>;
  /** One atomic commit on the main branch. Rejects with ConflictError when the touched paths changed. */
  commitFiles(input: CommitInput): Promise<{ commitSha: string }>;
  listBranches(prefix: string): Promise<BranchRef[]>;
  /** Paths that differ between two refs (base...head). */
  changedFiles(base: string, head: string): Promise<string[]>;
  /** True when `ref` contains commit `commitSha`. */
  contains(commitSha: string, ref: string): Promise<boolean>;
  merge(base: string, head: string, message: string): Promise<MergeResult>;
  deleteBranch(name: string): Promise<void>;
  repoExists(): Promise<boolean>;
  /** Core REST quota of the token, or null when it cannot be read. */
  rateLimit(): Promise<RateLimit | null>;
}

export interface RateLimit { limit: number; remaining: number; resetAt: string }

export class RepoError extends Error {
  readonly status: number;
  readonly rateLimited: boolean;
  constructor(status: number, message: string, rateLimited = false) {
    super(message);
    this.name = 'RepoError';
    this.status = status;
    this.rateLimited = rateLimited;
  }
}

export class ConflictError extends Error {
  readonly paths: string[];
  constructor(message: string, paths: string[] = []) {
    super(message);
    this.name = 'ConflictError';
    this.paths = paths;
  }
}

export class ValidationError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(problems.join('; '));
    this.name = 'ValidationError';
    this.problems = problems;
  }
}

/** A sentence a person can act on, for any error thrown by a client or an action. */
export function describeError(err: unknown): string {
  if (err instanceof ConflictError) {
    return err.paths.length > 0
      ? `Not saved: ${err.paths.join(', ')} changed in the repository while you were editing. Reload and try again.`
      : `Not saved: ${err.message}`;
  }
  if (err instanceof ValidationError) return `Not saved: ${err.problems.join('; ')}`;
  if (err instanceof RepoError) {
    if (err.status === 401) return 'The token was rejected (401). It may have expired or been revoked. Paste a new one on the Connect screen.';
    if (err.rateLimited) return 'GitHub rate limit reached (403). Wait until the limit resets, then try again.';
    if (err.status === 403) return 'The token is not allowed to do this (403). It needs Contents read and write access to the data repository.';
    if (err.status === 404) return 'Not found (404). Check the owner and repository names, and that the token was granted access to that repository.';
    if (err.status === 409) return `The repository refused the request (409): ${err.message}`;
    if (err.status === 0) return 'No connection to api.github.com. Check the network and try again.';
    return `GitHub returned an error (${err.status}): ${err.message}`;
  }
  return err instanceof Error ? err.message : String(err);
}

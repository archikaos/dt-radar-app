// In-memory repository for the demo mode (?demo=1 or VITE_DEMO=1). It makes no
// network request and keeps every change in this tab only.

import {
  demoCaptureBodies, demoCaptures, demoDossiers, demoIndex, demoMergePlan, demoNoteBodies, demoNotes, demoMigrationMap, demoPendingBranch, demoPendingDossier, demoProductRecord, demoProducts, demoUpdates, demoVendors,
} from '../../fixtures/demo.ts';
import { config, paths } from '../config.ts';
import { ConflictError, RepoError } from './client.ts';
import type { BranchRef, CommitInput, FileAt, Head, MergeResult, RepoClient } from './client.ts';
import { serializeFrontMatter, serializeJson } from './frontmatter.ts';

function hash(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) >>> 0;
  return `${h.toString(16).padStart(8, '0')}-${text.length}`;
}

export class DemoClient implements RepoClient {
  readonly demo = true;
  readonly #branches = new Map<string, Map<string, string>>();
  #revision = 0;

  constructor() {
    const main = new Map<string, string>();
    for (const vendor of demoVendors) main.set(paths.vendor(vendor.id), serializeJson(vendor));
    for (const product of demoProducts) main.set(paths.product(product.id), serializeJson(demoProductRecord(product.id)));
    for (const note of demoNotes) {
      const { path, excerpt: _excerpt, ...front } = note;
      main.set(path, serializeFrontMatter(front, demoNoteBodies[note.id] ?? ''));
    }
    for (const capture of demoCaptures) {
      const { path, excerpt: _excerpt, ...front } = capture;
      main.set(path, serializeFrontMatter(front, demoCaptureBodies[capture.id] ?? ''));
    }
    for (const file of demoUpdates) main.set(paths.update(file.id), serializeJson(file));
    for (const [id, dossier] of Object.entries(demoDossiers)) main.set(paths.dossier(id), serializeJson(dossier));
    for (const comparison of demoIndex.comparisons) main.set(paths.comparison(comparison.id), serializeJson(comparison));
    main.set(paths.mergePlan, serializeJson(demoMergePlan));
    main.set(paths.migrationMap, serializeJson(demoMigrationMap));

    const index = new Map<string, string>();
    index.set(paths.index, JSON.stringify(demoIndex));
    for (const [id, dossier] of Object.entries(demoDossiers)) index.set(paths.indexDossier(id), JSON.stringify(dossier));

    const pending = new Map(main);
    pending.set(paths.dossier(demoPendingDossier.id), serializeJson(demoPendingDossier));

    this.#branches.set(config.mainBranch, main);
    this.#branches.set(config.indexBranch, index);
    this.#branches.set(demoPendingBranch, pending);
  }

  /** A ref that is not a branch name is a commit id of main. */
  #files(ref: string): Map<string, string> {
    return this.#branches.get(ref) ?? (this.#branches.get(config.mainBranch) as Map<string, string>);
  }

  async readRaw(path: string, ref: string): Promise<string> {
    const text = this.#files(ref).get(path);
    if (text === undefined) throw new RepoError(404, 'Not Found');
    return text;
  }

  async readFile(path: string, ref: string): Promise<FileAt | null> {
    const text = this.#files(ref).get(path);
    return text === undefined ? null : { text, sha: hash(text) };
  }

  async getHead(): Promise<Head> {
    return { commitSha: `demo-${this.#revision}`, treeSha: `demo-tree-${this.#revision}` };
  }

  async commitFiles(input: CommitInput): Promise<{ commitSha: string }> {
    const main = this.#files(config.mainBranch);
    const changed = input.files
      .filter(file => {
        const current = main.get(file.path);
        return (current === undefined ? null : hash(current)) !== (input.base.shas[file.path] ?? null);
      })
      .map(file => file.path);
    if (changed.length > 0) throw new ConflictError('the files changed in the repository', changed);
    for (const file of input.files) {
      if (file.content === null) main.delete(file.path);
      else main.set(file.path, file.content);
    }
    this.#revision += 1;
    return { commitSha: `demo-${this.#revision}` };
  }

  async listBranches(prefix: string): Promise<BranchRef[]> {
    return [...this.#branches.keys()].filter(name => name.startsWith(prefix)).map(name => ({ name, sha: `demo-${name}` }));
  }

  async changedFiles(base: string, head: string): Promise<string[]> {
    const from = this.#files(base);
    const to = this.#branches.get(head);
    if (!to) throw new RepoError(404, 'Not Found');
    return [...to.entries()].filter(([path, text]) => from.get(path) !== text).map(([path]) => path);
  }

  async contains(): Promise<boolean> {
    return false;
  }

  async merge(_base: string, head: string): Promise<MergeResult> {
    const source = this.#branches.get(head);
    if (!source) throw new RepoError(404, 'Not Found');
    const changed = await this.changedFiles(config.mainBranch, head);
    const main = this.#files(config.mainBranch);
    for (const path of changed) main.set(path, source.get(path) as string);
    this.#revision += 1;
    return { merged: true, sha: `demo-${this.#revision}` };
  }

  async deleteBranch(name: string): Promise<void> {
    if (!name.startsWith(config.evalBranchPrefix) || !this.#branches.delete(name)) throw new RepoError(422, 'Reference does not exist');
  }

  async repoExists(): Promise<boolean> {
    return true;
  }

  async rateLimit(): Promise<null> {
    return null;
  }
}

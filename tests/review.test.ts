// Cases added by the review pass: hostile Markdown, and the accept flow when
// GitHub answers with something other than the happy path.
import { describe, expect, it } from 'vitest';
import { demoIndex, demoPendingBranch, demoPendingDossier, demoTaxonomy } from '../fixtures/demo.ts';
import { ConflictError, RepoError } from '../src/lib/client.ts';
import { DemoClient } from '../src/lib/demo.ts';
import { GitHubClient } from '../src/lib/github.ts';
import { normalizeIndex } from '../src/lib/load.ts';
import { renderMarkdown, safeHttpUrl } from '../src/lib/markdown.ts';
import { acceptEvaluation } from '../src/lib/records.ts';
import type { WriteContext } from '../src/lib/records.ts';

const context: WriteContext = {
  taxonomy: demoTaxonomy,
  productIds: new Set(demoIndex.products.map(p => p.id)),
  vendorIds: new Set(demoIndex.vendors.map(v => v.id)),
};
const input = {
  branch: demoPendingBranch, productId: 'acme-pixel-queue', proposed: demoPendingDossier.proposed,
  selection: { status: true, subtype: true, related: [0] }, date: '2026-05-04',
};

function respond(handler: (method: string, url: string) => { status: number; json?: unknown }) {
  return (async (url: RequestInfo | URL, init: RequestInit = {}) => {
    const reply = handler(init.method ?? 'GET', String(url));
    return new Response(reply.status === 204 ? null : JSON.stringify(reply.json ?? {}), { status: reply.status });
  }) as typeof fetch;
}
const github = (fetchImpl: typeof fetch) => new GitHubClient({ owner: 'someone', repo: 'data-repo', token: 'not-a-real-token', fetchImpl });

describe('hostile Markdown', () => {
  const payloads = [
    '<img src=x onerror=alert(1)>',
    '<svg onload=alert(1)><script>alert(1)</script></svg>',
    '<svg><a xlink:href="javascript:alert(1)"><text>x</text></a></svg>',
    '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
    '<a href="javascript:alert(1)" onclick="alert(1)">x</a>',
    '[x](javascript:alert(1)) [y](JaVaScRiPt:alert(1)) [z](\tjavascript:alert(1))',
    '[x](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)',
    '[x](vbscript:msgbox(1)) [f](file:///etc/passwd) [r](//evil.example/x) [p](/relative)',
    '![t](https://tracker.example/p.gif "t") ![x](javascript:alert(1))',
    '<math><mi xlink:href="javascript:alert(1)">x</mi></math>',
    '<style>*{background:url(https://tracker.example/x)}</style>',
    '<form action="https://evil.example"><input name=a><button>go</button></form>',
    '<base href="https://evil.example/"><meta http-equiv="refresh" content="0;url=https://evil.example">',
    '<a href="https://ok.example" style="position:fixed;inset:0" target="_top" id="root" class="shell">x</a>',
    '<details open ontoggle=alert(1)>x</details>',
    '[a](https://ok.example "x\\" onmouseover=\\"alert(1)")',
    '<<script>script>alert(1)<</script>/script>',
    '`<script>alert(1)</script>`\n\n```html\n<img src=x onerror=alert(1)>\n```',
  ];

  it('leaves no element or attribute outside the allow-list, for every payload', () => {
    const allowedTags = new Set(['A', 'P', 'BR', 'HR', 'STRONG', 'EM', 'DEL', 'CODE', 'PRE', 'BLOCKQUOTE', 'UL', 'OL', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD', 'INPUT']);
    const allowedAttrs = new Set(['href', 'title', 'align', 'type', 'checked', 'disabled', 'start', 'target', 'rel']);
    for (const payload of payloads) {
      const host = document.createElement('div');
      host.innerHTML = renderMarkdown(payload);
      for (const el of host.querySelectorAll('*')) {
        expect(allowedTags.has(el.tagName), `${el.tagName} from ${payload}`).toBe(true);
        for (const attr of el.attributes) {
          expect(allowedAttrs.has(attr.name), `${attr.name} from ${payload}`).toBe(true);
        }
        const href = el.getAttribute('href');
        if (href !== null) {
          expect(/^(https?:|mailto:)/.test(href), `${href} from ${payload}`).toBe(true);
          expect(el.getAttribute('target')).toBe('_blank');
          expect(el.getAttribute('rel')).toBe('noopener noreferrer');
        }
      }
    }
  });

  it('accepts only http and https for links outside Markdown', () => {
    for (const bad of ['javascript:alert(1)', ' javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'java\nscript:alert(1)', 'data:text/html,x', 'blob:https://x/1', '//evil.example', '/x', 'mailto:a@b.example', 42, null]) {
      expect(safeHttpUrl(bad)).toBeNull();
    }
    expect(safeHttpUrl('https://ok.example/a?b=c')).toBe('https://ok.example/a?b=c');
  });
});

describe('index', () => {
  it('keeps the taxonomy version', () => {
    expect(normalizeIndex(JSON.parse(JSON.stringify(demoIndex))).taxonomy?.version).toBe(demoIndex.taxonomy?.version);
  });
});

describe('GitHub answers on the accept path', () => {
  it('reports "nothing to merge" (204) as not merged', async () => {
    expect(await github(respond(() => ({ status: 204 }))).merge('main', 'eval/x-2026-05-01', 'm')).toEqual({ merged: false, sha: null });
  });

  it('treats a branch that is already gone as deleted', async () => {
    await github(respond(() => ({ status: 422, json: { message: 'Reference does not exist' } }))).deleteBranch('eval/x-2026-05-01');
    await github(respond(() => ({ status: 404, json: { message: 'Not Found' } }))).deleteBranch('eval/x-2026-05-01');
    await expect(github(respond(() => ({ status: 403, json: { message: 'Resource not accessible' } }))).deleteBranch('eval/x-2026-05-01')).rejects.toBeInstanceOf(RepoError);
  });

  it('explains a merge conflict (409) and writes nothing', async () => {
    const client = new DemoClient();
    client.merge = async () => { throw new RepoError(409, 'Merge conflict'); };
    await expect(acceptEvaluation(client, context, input)).rejects.toThrow(/conflicts with main/);
    await expect(acceptEvaluation(client, context, input)).rejects.toBeInstanceOf(ConflictError);
    expect(await client.listBranches('eval/')).toHaveLength(1);
  });

  it('refuses a branch outside eval/', async () => {
    await expect(acceptEvaluation(new DemoClient(), context, { ...input, branch: 'main' })).rejects.toThrow(/only evaluation branches/);
  });

  it('returns a warning, not an error, when a step after the merge fails', async () => {
    const client = new DemoClient();
    client.commitFiles = async () => { throw new ConflictError('the files changed in the repository', ['data/products/acme-pixel-queue.json']); };
    const result = await acceptEvaluation(client, context, input);
    expect(result.warning).toMatch(/was merged, but a later step failed/);
    expect(result.write?.commitSha).toBeTruthy();
    expect(await client.readFile('data/dossiers/acme-pixel-queue.json', 'main')).not.toBeNull();
    expect(await client.listBranches('eval/')).toHaveLength(1);
  });

  it('keeps the applied proposals in the result when only the branch deletion fails', async () => {
    const client = new DemoClient();
    client.deleteBranch = async () => { throw new RepoError(403, 'Resource not accessible'); };
    const result = await acceptEvaluation(client, context, input);
    expect(result.warning).toMatch(/could not be deleted/);
    expect(result.write?.products).toHaveLength(1);
  });
});

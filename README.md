# dt-radar-app

A static web app ("Radar") for browsing and editing a product-evaluation database that is kept as files
in a separate, private GitHub repository. The app runs entirely in the browser. It has no backend.

**This repository contains no data.** It holds the app code and synthetic fixtures (invented products
such as "Acme Sheets" and "Globex Render"). Product records, vendors, notes, the taxonomy and the
evaluation form are read from the private data repository at runtime, with a token that the user pastes
into the app on their own device.

## What it does

- Lists products with search, filters (type, subtype, status, vendor, host platform, needs review, has
  dossier), sorting and grouping. The filter state is in the URL.
- Shows a product: record fields, the evaluation dossier (each field with its evidence state, date and
  sources with quotes), notes, related products, status history, legacy fields.
- Compares products of one subtype, or of a saved comparison set, side by side.
- Adds a note, changes a status, edits a product's basic fields, adds a new product with an evaluation
  request. Each of these is one commit in the data repository.
- Shows evaluation requests and evaluation branches awaiting review, and accepts (merges) or rejects
  (deletes) an evaluation branch.
- Board view: products by status group.
- Shows a product's timeline: dated updates (releases, pricing, roadmap items and so on) extracted from
  captured text, newest first, each with its quote and the original text. An entry can be retracted with
  a reason; it stays in the repository and is no longer shown.
- Inbox: captured text in which no product was recognised. Assign it to products (it is then read again
  on the next workstation run) or dismiss it.

## How it talks to the data repository

All requests go to `https://api.github.com`. No other host is contacted.

| Purpose | Request |
|---|---|
| Read the index and dossiers | `GET /repos/{owner}/{repo}/contents/{path}?ref=index` with the raw media type, `cache: 'no-store'` |
| Read a note body, the text of a capture, or a record | the same endpoint at `ref=main` |
| Write | one Git Data commit per action: read `git/ref/heads/main`, read the commit, `POST git/trees` (with `base_tree`), `POST git/commits`, `PATCH git/refs/heads/main` with `force: false` |
| Review queue | `GET git/matching-refs/heads/eval/`, `GET compare/main...{branch}`, `POST merges`, `DELETE git/refs/heads/{branch}` |

Writes are checked in the browser before they are sent (hand-written validators that mirror the data
repository's schemas; enum values come from the taxonomy inside the index). A write is built on the files
as they are at the head of `main` at that moment. If `main` moves before the commit lands, the app
re-reads the head; if the files it touches are unchanged it retries (up to 3 times), otherwise it stops
and reports a conflict. It never force-pushes.

The index is rebuilt by a workflow in the data repository after each push. Until the rebuilt index
contains a commit the app made, the app shows its own change on top of the loaded index and displays an
"index rebuilding" banner.

Writes need a connection. The note being written is kept as a draft on the device until it is saved.

## Create the token

The app needs a fine-grained personal access token limited to the data repository.

1. On github.com open **Settings**, then **Developer settings**, **Personal access tokens**,
   **Fine-grained tokens**, **Generate new token**.
2. **Token name**: any name, for example "radar phone". Use one token per device so one can be revoked alone.
3. **Expiration**: choose a date. Note it; the app asks for it so it can remind you (GitHub does not let a
   browser read the expiry).
4. **Resource owner**: the account that owns the data repository.
5. **Repository access**: **Only select repositories**, then select the data repository and nothing else.
6. **Permissions**, **Repository permissions**: set **Contents** to **Read and write**. Leave every other
   permission at "No access". GitHub adds "Metadata: Read-only" by itself. Do not grant Workflows.
7. **Generate token**, copy it, and paste it into the app's Connect screen together with the owner and
   repository names. "Test connection and save" reads the index; on success the token is stored on that
   device.

To revoke a token, delete it on the same GitHub settings page. To remove it from a device, use
**Settings, Forget this device** in the app.

## Privacy and security model

- The page is public; the data is not. Without a token the app shows only the Connect screen.
- The token is stored in `localStorage` under one key (`radar.connection`) on the device where it was
  pasted. It is sent only in the `Authorization` header of requests to `api.github.com`. It is never put
  in a URL, never logged, and never sent anywhere else.
- `localStorage` is shared by every page on the same origin. Do not host other sites with scripts on the
  same origin as this app.
- Content-Security-Policy (meta tag in `index.html`):
  `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self'; connect-src https://api.github.com; base-uri 'none'; form-action 'none'`.
  Also `referrer: no-referrer` and `robots: noindex,nofollow`; `robots.txt` disallows everything.
- No analytics, no third-party scripts, fonts or images. The font is the system font.
- Every string read from the data repository is treated as untrusted, because dossiers contain text taken
  from web pages. Record values are rendered as text. Markdown is rendered with `marked` and then
  sanitized with `DOMPurify`: raw HTML is shown as text, images are not loaded (a link is shown instead),
  links are limited to `http`, `https` and `mailto` and open with `rel="noopener noreferrer"`.
- The app writes only under `data/` in the data repository (and the two migration files a merge updates).
  Under `data/updates/` and `data/captures/` it writes only `data/updates/<product-id>.json` and
  `data/captures/<yyyy>/<capture-id>.md`.
- "Forget this device" removes the app's `localStorage` and `sessionStorage` entries (keys starting with
  `radar.`) and deletes the origin's Cache Storage.

What is stored on a device:

| Where | Key | Content |
|---|---|---|
| `localStorage` | `radar.connection` | owner, repository, token, the expiry date you typed |
| `localStorage` | `radar.noteDraft` | the unsent note |
| `sessionStorage` | `radar.pending` | your own changes that the index does not contain yet |

## Local development

Requires Node 24 or later.

```
npm install
npm run dev          # dev server at http://localhost:5173/dt-radar-app/
npm run typecheck    # tsc --noEmit
npm test             # vitest
npm run build        # typecheck, then build into dist/
npm run preview      # serve dist/ at http://localhost:4173/dt-radar-app/
```

### Demo mode

Open the app with `?demo=1` before the hash, for example
`http://localhost:5173/dt-radar-app/?demo=1#/products`, or build with `VITE_DEMO=1`. The app then uses the
synthetic data in `fixtures/demo.ts` through an in-memory repository: no token, no network request,
and changes last until the tab is reloaded.

The fixture is bundled as a script rather than fetched as a JSON file, because the page's
Content-Security-Policy allows connections to `api.github.com` only.

The dev server serves a wider policy than the built app (an inline script and a websocket are needed for
hot reload); see `vite.config.ts`. `npm run build` and `npm run preview` use the policy from `index.html`
unchanged.

## Layout

```
index.html               page shell with the CSP, referrer and robots meta tags
src/config.ts            default owner and repository, branch names, defaults for new records
src/lib/github.ts        GitHub REST client (fetch; no SDK)
src/lib/client.ts        the repository interface, error types and error messages
src/lib/demo.ts          in-memory repository for demo mode and tests
src/lib/records.ts       record builders and the write actions (one commit each)
src/lib/validators.ts    checks for product, vendor, note front matter and eval request
src/lib/slug.ts          id rules: slugs, note ids, eval-request ids
src/lib/frontmatter.ts   note file format: '---', one JSON object, '---', Markdown
src/lib/markdown.ts      Markdown rendering and sanitizing, URL checks
src/lib/filters.ts       product search, filters, sorting, grouping, near-duplicate check
src/lib/compare.ts       rows of the comparison table
src/lib/overlay.ts       own writes laid over the index until it is rebuilt
src/lib/timeline.ts      product timelines and captures: ordering, labels, retract, assign, dismiss
src/lib/load.ts          reading and normalizing the index and dossiers
src/lib/storage.ts       what is kept on the device
src/state/store.tsx      application state
src/components/          layout, dossier view, product picker, small shared parts
src/screens/             one file per screen
src/styles/app.css       styles (custom properties; light and dark from the system setting)
fixtures/demo.ts         synthetic data
tests/                   vitest tests
public/robots.txt        disallow all
.github/workflows/pages.yml   typecheck, test, build and deploy to GitHub Pages on push to main
```

## Data contract

The app expects, on the branch `index` of the data repository, an `index.json` with `index_schema: 1`
(taxonomy, form, vendors, products, notes, comparisons, eval requests, and optionally captures, with
`updates` and `capture_ids` on each product; an index without these three is read as having none) and
`dossiers/<id>.json`; and on
`main` the files `data/products/<id>.json`, `data/vendors/<id>.json`,
`data/notes/<yyyy>/<yyyy-mm-dd>-<slug>-<rand4>.md`, `data/eval-requests/<product-id>-<yyyymmddThhmmssZ>.json`
`data/dossiers/<id>.json`, `data/updates/<product-id>.json` and
`data/captures/<yyyy>/<yyyy-mm-dd>-<slug>-<rand4>.md`. Evaluation results awaiting review are branches named `eval/...`.

## Deployment

`.github/workflows/pages.yml` runs on every push to `main`: `npm ci`, typecheck, tests, build, then
publishes `dist/` to GitHub Pages. In the repository settings, Pages must use **GitHub Actions** as its
source. The Vite `base` is `/dt-radar-app/`; change it in `vite.config.ts` if the site is served from
another path or from a custom domain.

## License

MIT. See `LICENSE`.

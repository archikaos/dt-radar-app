// Note files: a line '---', ONE JSON object, a line '---', then Markdown.
// These rules replicate the data repository's parser so files written here
// are read back identically there.

export interface ParsedNote<T = Record<string, unknown>> { front: T; body: string }

export class FrontMatterError extends Error {}

const FENCE = '---';

export function parseFrontMatter<T = Record<string, unknown>>(text: string): ParsedNote<T> {
  const clean = text.replace(/^\uFEFF/, '');
  const lines = clean.split(/\r?\n/);
  if ((lines[0] ?? '').trimEnd() !== FENCE) {
    throw new FrontMatterError("front matter: first line must be '---'");
  }
  // A pretty-printed JSON object cannot contain a line that is exactly '---'
  // (newlines inside strings are escaped), so the first such line closes it.
  let end = -1;
  for (let i = 1; i < lines.length; i++) {
    if ((lines[i] ?? '').trimEnd() === FENCE) { end = i; break; }
  }
  if (end === -1) throw new FrontMatterError("front matter: closing '---' line not found");
  const jsonText = lines.slice(1, end).join('\n');
  let front: unknown;
  try {
    front = JSON.parse(jsonText);
  } catch (err) {
    throw new FrontMatterError(`front matter: not valid JSON (${(err as Error).message})`);
  }
  if (front === null || typeof front !== 'object' || Array.isArray(front)) {
    throw new FrontMatterError('front matter: must be one JSON object');
  }
  const body = lines.slice(end + 1).join('\n').replace(/^\n+/, '');
  return { front: front as T, body };
}

export function serializeFrontMatter(front: object, body: string): string {
  const text = body.replace(/\r\n/g, '\n').replace(/^\n+/, '').replace(/\s+$/, '');
  return `${FENCE}\n${JSON.stringify(front, null, 2)}\n${FENCE}\n\n${text}\n`;
}

/**
 * The same file with another front matter object. Everything after the closing '---' line is kept
 * byte for byte (line endings, blank lines, trailing whitespace), unlike serializeFrontMatter, which
 * normalizes the body. Used for captures, whose text must stay exactly as received.
 */
export function replaceFrontMatter(text: string, front: object): string {
  const clean = text.replace(/^\uFEFF/, '');
  const fence = /^---[ \t]*\r?$/;
  let start = 0;
  let line = 0;
  for (;;) {
    const next = clean.indexOf('\n', start);
    const end = next === -1 ? clean.length : next;
    const content = clean.slice(start, end);
    if (line === 0 && !fence.test(content)) throw new FrontMatterError("front matter: first line must be '---'");
    if (line > 0 && fence.test(content)) return `${FENCE}\n${JSON.stringify(front, null, 2)}\n${FENCE}${clean.slice(end)}`;
    if (next === -1) break;
    start = next + 1;
    line += 1;
  }
  throw new FrontMatterError("front matter: closing '---' line not found");
}

/** Plain-text excerpt of a Markdown body: whitespace collapsed, cut at `max` characters. */
export function excerpt(body: string, max = 280): string {
  const flat = body.replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : flat.slice(0, max);
}

/** JSON records are written pretty-printed with a trailing newline. */
export function serializeJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

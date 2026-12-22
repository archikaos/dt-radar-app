// Id rules of the data repository, replicated: an id is a kebab-case ASCII slug.

export const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function isSlug(value: unknown): value is string {
  return typeof value === 'string' && SLUG_PATTERN.test(value);
}

/**
 * Turn a display name into an id: ASCII, lower case, runs of anything else
 * become a single hyphen. Returns '' when nothing usable is left.
 */
export function slugify(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/\+/g, ' plus ')
    .replace(/['\u2019]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Case- and punctuation-insensitive key used to detect colliding names and aliases. */
export function nameKey(name: string): string {
  return slugify(name).replace(/-/g, '');
}

/** Cut a slug to `max` characters without leaving a trailing hyphen. */
export function truncateSlug(slug: string, max: number): string {
  return slug.length <= max ? slug : slug.slice(0, max).replace(/-+$/, '');
}

/** First id in `base`, `base-2`, `base-3`... that is not taken. */
export function uniqueId(base: string, taken: ReadonlySet<string> | ((id: string) => boolean)): string {
  const has = typeof taken === 'function' ? taken : (id: string) => taken.has(id);
  if (!has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base}-${n}`;
    if (!has(candidate)) return candidate;
  }
}

const RAND_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** `length` characters of [a-z0-9] from the platform's cryptographic random source. */
export function randomSuffix(length = 4, source: Pick<Crypto, 'getRandomValues'> = crypto): string {
  let out = '';
  // Rejection sampling keeps the distribution uniform (256 is not a multiple of 36).
  while (out.length < length) {
    const bytes = source.getRandomValues(new Uint8Array(length * 2));
    for (const byte of bytes) {
      if (byte < 252 && out.length < length) out += RAND_ALPHABET[byte % 36];
    }
  }
  return out;
}

/** Note id and filename stem: <yyyy-mm-dd>-<slug of the title>-<rand4>. */
export function noteId(date: string, title: string, rand: string = randomSuffix(4)): string {
  const slug = truncateSlug(slugify(title), 60) || 'note';
  return `${date}-${slug}-${rand}`;
}

/** UTC stamp used in eval-request ids: yyyymmddThhmmssZ. */
export function utcStamp(when: Date): string {
  return when.toISOString().replace(/\.\d{3}Z$/, 'Z').replace(/[-:]/g, '');
}

/** Eval-request id and filename stem: <product id>-<utc yyyymmddThhmmssZ>. */
export function evalRequestId(productId: string, when: Date): string {
  return `${productId}-${utcStamp(when)}`;
}

/** Local calendar date as yyyy-mm-dd. */
export function today(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

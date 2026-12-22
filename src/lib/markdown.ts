// Markdown -> safe HTML. Everything rendered here comes from the data repository,
// which holds text scraped from the web, so it is treated as hostile:
//   - raw HTML in the Markdown is shown as text, never interpreted;
//   - images are not loaded (a remote image is a tracking request); a link is shown instead;
//   - links keep only http, https and mailto targets and open in a new tab without referrer;
//   - the result is passed through DOMPurify with a short allow-list.

import DOMPurify from 'dompurify';
import { Marked } from 'marked';

const SAFE_SCHEMES = new Set(['http:', 'https:', 'mailto:']);

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** The URL when it is absolute and uses http, https or mailto; otherwise null. */
export function safeUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed === '' || /[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  return SAFE_SCHEMES.has(url.protocol) ? url.href : null;
}

/** As safeUrl, limited to http and https. */
export function safeHttpUrl(raw: unknown): string | null {
  const url = safeUrl(raw);
  return url !== null && /^https?:/i.test(url) ? url : null;
}

const marked = new Marked({ gfm: true, breaks: false, async: false });

marked.use({
  renderer: {
    html(token) {
      return escapeHtml(token.text);
    },
    image(token) {
      const label = token.text || token.title || 'image';
      const href = safeHttpUrl(token.href);
      return href === null
        ? `[image: ${escapeHtml(label)}]`
        : `<a href="${escapeHtml(href)}">[image: ${escapeHtml(label)}]</a>`;
    },
    link(token) {
      const inner = this.parser.parseInline(token.tokens);
      const href = safeUrl(token.href);
      if (href === null) return inner;
      const title = token.title ? ` title="${escapeHtml(token.title)}"` : '';
      return `<a href="${escapeHtml(href)}"${title}>${inner}</a>`;
    },
  },
});

const ALLOWED_TAGS = [
  'a', 'p', 'br', 'hr', 'strong', 'em', 'del', 'code', 'pre', 'blockquote',
  'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'table', 'thead', 'tbody', 'tr', 'th', 'td', 'input',
];
const ALLOWED_ATTR = ['href', 'title', 'align', 'type', 'checked', 'disabled', 'start'];

let hooked = false;
function installHooks(): void {
  if (hooked) return;
  hooked = true;
  DOMPurify.addHook('afterSanitizeAttributes', node => {
    if (node.tagName === 'A') {
      const href = safeUrl(node.getAttribute('href'));
      if (href === null) node.removeAttribute('href');
      else {
        node.setAttribute('href', href);
        node.setAttribute('target', '_blank');
        node.setAttribute('rel', 'noopener noreferrer');
      }
    }
    if (node.tagName === 'INPUT') {
      // Only the read-only checkboxes of task lists survive.
      if (node.getAttribute('type') !== 'checkbox') node.remove();
      else node.setAttribute('disabled', '');
    }
  });
}

export function renderMarkdown(source: string): string {
  installHooks();
  const html = marked.parse(source, { async: false });
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    // http, https, mailto, or a value with no scheme at all (attribute values such as type="checkbox").
    ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i,
    FORBID_TAGS: ['img', 'style', 'script', 'iframe', 'form', 'svg', 'math', 'object', 'embed', 'video', 'audio', 'picture', 'source', 'link', 'meta', 'base'],
    RETURN_TRUSTED_TYPE: false,
  });
}

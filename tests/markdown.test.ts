import { describe, expect, it } from 'vitest';
import { renderMarkdown, safeHttpUrl, safeUrl } from '../src/lib/markdown.ts';

function dom(source: string): HTMLElement {
  const host = document.createElement('div');
  host.innerHTML = renderMarkdown(source);
  return host;
}

describe('markdown sanitization', () => {
  it('renders ordinary Markdown', () => {
    const el = dom('# Title\n\nSome **bold** and `code`.\n\n- one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n');
    expect(el.querySelector('h1')?.textContent).toBe('Title');
    expect(el.querySelector('strong')?.textContent).toBe('bold');
    expect(el.querySelectorAll('li')).toHaveLength(2);
    expect(el.querySelector('table td')?.textContent).toBe('1');
  });

  it('never produces a script element', () => {
    const el = dom('Hello\n\n<script>window.hacked = true</script>\n\ninline <script src="https://evil.example/x.js"></script> end');
    expect(el.querySelector('script')).toBeNull();
    expect(renderMarkdown('<script>alert(1)</script>')).not.toMatch(/<script/i);
    expect(el.textContent).toContain('window.hacked = true');
  });

  it('shows raw HTML as text instead of interpreting it', () => {
    const el = dom('before <b onclick="steal()">bold</b> <iframe src="https://evil.example"></iframe> after\n\n<div style="position:fixed">overlay</div>\n\n<form action="https://evil.example"><input name="t"></form>');
    for (const tag of ['b', 'iframe', 'div', 'form', 'input', 'style']) expect(el.querySelector(tag), tag).toBeNull();
    expect(el.querySelector('[onclick], [style], [action], [src]')).toBeNull();
    expect(el.textContent).toContain('<b onclick="steal()">bold</b>');
  });

  it('removes javascript:, data: and vbscript: links but keeps their text', () => {
    const el = dom('[a](javascript:alert(1)) [b](JAVASCRIPT:alert(1)) [c](data:text/html,<script>1</script>) [d](vbscript:x) [e](&#106;avascript:alert(1)) <javascript:alert(1)>');
    expect(el.querySelectorAll('a')).toHaveLength(0);
    expect(el.textContent).toContain('a b c d e');
    expect(el.innerHTML).not.toMatch(/href/);
  });

  it('keeps http, https and mailto links and opens them safely', () => {
    const el = dom('[site](https://acme.example/a?b=1 "Acme") <http://globex.example> [mail](mailto:pat@acme.example) [rel](/local/path) [hash](#top)');
    const links = [...el.querySelectorAll('a')];
    expect(links.map(a => a.getAttribute('href'))).toEqual(['https://acme.example/a?b=1', 'http://globex.example/', 'mailto:pat@acme.example']);
    for (const a of links) {
      expect(a.getAttribute('target')).toBe('_blank');
      expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    }
    expect(links[0]?.getAttribute('title')).toBe('Acme');
    expect(el.textContent).toContain('rel');
  });

  it('replaces images with a link and never loads them', () => {
    const el = dom('![chart](https://tracker.example/pixel.png) ![local](data:image/png;base64,AAAA) <img src="https://tracker.example/2.png" onerror="alert(1)">');
    expect(el.querySelector('img')).toBeNull();
    const links = [...el.querySelectorAll('a')];
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute('href')).toBe('https://tracker.example/pixel.png');
    expect(links[0]?.textContent).toBe('[image: chart]');
    expect(el.textContent).toContain('[image: local]');
    expect(el.querySelector('[onerror], [src]')).toBeNull();
  });

  it('escapes attribute-breaking characters in link targets and titles', () => {
    const el = dom('[x](https://acme.example/"onmouseover="alert(1) "t\\" onfocus=\\"alert(2)")');
    for (const a of el.querySelectorAll('a')) {
      expect(a.getAttributeNames().sort()).toEqual(expect.arrayContaining(['href']));
      expect(a.getAttributeNames().some(name => name.startsWith('on'))).toBe(false);
    }
  });

  it('keeps task-list checkboxes read-only and drops other inputs', () => {
    const el = dom('- [x] done\n- [ ] open\n');
    const boxes = [...el.querySelectorAll('input')];
    expect(boxes).toHaveLength(2);
    for (const box of boxes) {
      expect(box.getAttribute('type')).toBe('checkbox');
      expect(box.hasAttribute('disabled')).toBe(true);
    }
  });
});

describe('url checks', () => {
  it('accepts only absolute http, https and mailto URLs', () => {
    expect(safeUrl('https://acme.example/x')).toBe('https://acme.example/x');
    expect(safeUrl(' mailto:pat@acme.example ')).toBe('mailto:pat@acme.example');
    for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'java\nscript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', '/relative', '//acme.example', '', null, 5]) {
      expect(safeUrl(bad), String(bad)).toBeNull();
    }
    expect(safeHttpUrl('mailto:pat@acme.example')).toBeNull();
    expect(safeHttpUrl('note:data/notes/2026/x.md')).toBeNull();
    expect(safeHttpUrl('http://acme.example')).toBe('http://acme.example/');
  });
});

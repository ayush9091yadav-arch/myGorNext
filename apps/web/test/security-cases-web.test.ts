import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/*
 * Security review 02-12-2026: attack cases for the web app's own code and the web server's
 * headers. Each test is named after the attack it tries. A PASS proves the control holds.
 * These are checks of the shipped source and the nginx template (no browser needed).
 */
const web = join(import.meta.dirname, '..');
const repo = join(web, '../..');
const read = (p: string) => readFileSync(p, 'utf8');

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && /\.(ts|tsx|js|html)$/.test(e.name))
    .map((e) => join(e.parentPath, e.name));
}

describe('web: script injection (XSS)', () => {
  it('no page builds HTML from data: no dangerouslySetInnerHTML, innerHTML, document.write, eval or new Function in the web source', () => {
    const hits: string[] = [];
    for (const f of [...sources(join(web, 'src')), ...sources(join(web, 'public'))]) {
      const text = read(f);
      for (const sink of [
        /dangerouslySetInnerHTML/,
        /\.innerHTML\s*=/,
        /\.outerHTML\s*=/,
        /insertAdjacentHTML/,
        /document\.write/,
        /\beval\s*\(/,
        /new Function\s*\(/,
        /srcDoc=/,
      ])
        if (sink.test(text)) hits.push(`${f.slice(web.length + 1)}: ${String(sink)}`);
    }
    expect(hits).toEqual([]);
  });

  it('the web server forbids inline and foreign scripts, framing and plugins on every page (CSP)', () => {
    const conf = read(join(repo, 'infra/nginx/portal.conf.template'));
    const csp = /Content-Security-Policy\s+"([^"]+)"/.exec(conf)?.[1] ?? '';
    const directive = (name: string) =>
      csp
        .split(';')
        .map((d) => d.trim())
        .find((d) => d.startsWith(`${name} `)) ?? '';
    expect(directive('default-src')).toBe("default-src 'self'");
    expect(directive('script-src')).not.toMatch(/unsafe-inline|unsafe-eval|\*|data:|http:/);
    expect(directive('object-src')).toBe("object-src 'none'");
    expect(directive('base-uri')).toBe("base-uri 'none'");
    expect(directive('frame-ancestors')).toBe("frame-ancestors 'none'");
    expect(conf).toMatch(/Strict-Transport-Security\s+"max-age=\d{8,}/);
    expect(conf).toMatch(/X-Content-Type-Options\s+"?nosniff/);
    expect(conf).toMatch(/server_tokens\s+off/);
  });
});

describe('web: the public /delete-account page', () => {
  const page = read(join(web, 'src/delete-account/PublicDeleteAccountPage.tsx'));
  const main = read(join(web, 'src/delete-account/main.tsx'));
  const html = read(join(web, 'delete-account.html'));

  it('cannot be used to probe whether a number is registered: it takes no input and calls no API', () => {
    for (const src of [page, main]) {
      expect(src).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|apiGet|apiPost|from '\.\.\/api/);
      expect(src).not.toMatch(/<input|<form|<textarea/);
    }
    expect(html).not.toMatch(/<input|<form/);
  });

  it('shows nothing taken from the link: no query, hash or referrer is read, so a crafted link cannot inject text or redirect', () => {
    for (const src of [page, main]) {
      expect(src).not.toMatch(
        /location\.(search|hash|href)\s*[^=]|URLSearchParams|document\.referrer|window\.name/,
      );
      expect(src).not.toMatch(/location\.(assign|replace)\(|window\.open\(/);
    }
    // the only links are fixed, same-site ones
    const hrefs = [...page.matchAll(/href=\{?["'`]([^"'`]+)["'`]/g)].map((m) => m[1] ?? '');
    for (const h of hrefs) expect(h.startsWith('/') || h.startsWith('#'), h).toBe(true);
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)/);
  });
});

describe('web: nothing sensitive is kept in the browser', () => {
  it('no session id, price or credit figure is written to localStorage, sessionStorage or IndexedDB, and the service worker caches no API answer', () => {
    const offenders: string[] = [];
    for (const f of sources(join(web, 'src'))) {
      const text = read(f);
      if (/sessionStorage|indexedDB|document\.cookie\s*=/.test(text))
        offenders.push(f.slice(web.length + 1));
      if (/localStorage\.setItem/.test(text) && !/viewPref/.test(f))
        offenders.push(f.slice(web.length + 1));
    }
    expect(offenders).toEqual([]);
    const sw = read(join(web, 'public/sw.js'));
    expect(sw).not.toMatch(/caches\.open|cache\.put|cache\.add|\bfetch\s*\(/);
  });
});

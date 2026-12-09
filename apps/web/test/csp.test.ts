import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ORDER_ISSUE_BODY_LIMIT } from '@mygronext/shared';
import { describe, expect, it } from 'vitest';

/**
 * The web CSP lives in the nginx template (Task 12c): `img-src` must allow the configured
 * SLIDES_CDN_ORIGIN, filled in by the nginx image's envsubst step at start-up. This renders the
 * template the way that step does (only the variables NGINX_ENVSUBST_FILTER lets through).
 */
const root = new URL('../../../', import.meta.url);
const template = readFileSync(new URL('infra/nginx/portal.conf.template', root), 'utf8');
const dmz = readFileSync(new URL('infra/compose/dmz.yml', root), 'utf8');
// Ruling 161: the template and the check are baked into the web image, not bind-mounted.
const webImage = readFileSync(new URL('apps/web/Dockerfile', root), 'utf8');

function render(env: Record<string, string>): string {
  return template.replace(/\$\{([A-Z0-9_]+)\}/g, (m, name: string) =>
    /^SLIDES_CDN_ORIGIN$/.test(name) && name in env ? (env[name] ?? '') : m,
  );
}
/** HP's picture hosts (product pictures on a product page); the document host is a plain link. */
const HP_IMG =
  'https://product-images.www8-hp.com https://ssl-product-images.www8-hp.com https://hp.widen.net';
const csp = (conf: string) =>
  /add_header Content-Security-Policy "([^"]+)"/
    .exec(conf)?.[1]
    ?.split(';')
    .map((d) => d.trim());

describe('review 09-12 (web L2): Permissions-Policy', () => {
  it('the site sends one: the microphone for this site only, no camera, location, payment or USB', () => {
    const server = template.slice(0, template.indexOf('root /usr/share/nginx/html'));
    expect(server).toContain(
      'add_header Permissions-Policy "microphone=(self), camera=(), geolocation=(), payment=(), usb=()" always;',
    );
  });
});

describe('web CSP (nginx template, Task 12c)', () => {
  it('img-src allows the slides CDN origin from config', () => {
    const d = csp(render({ SLIDES_CDN_ORIGIN: 'https://cdn.gronext.in' }));
    expect(d).toContain(`img-src 'self' blob: data: ${HP_IMG} https://cdn.gronext.in`);
    // The rest of the policy is unchanged.
    expect(d).toContain("default-src 'self'");
    expect(d).toContain("script-src 'self' https://challenges.cloudflare.com");
    expect(d).toContain("object-src 'none'");
    expect(d).toContain("frame-ancestors 'none'");
    // Security M6 (final review): forms post to the portal only.
    expect(d).toContain("form-action 'self'");
  });

  it('img-src allows the HP picture hosts only, matching the worker default', () => {
    const img = csp(render({ SLIDES_CDN_ORIGIN: '' }))?.find((x) => x.startsWith('img-src')) ?? '';
    expect(img).toContain('https://product-images.www8-hp.com');
    expect(img).toContain('https://ssl-product-images.www8-hp.com');
    expect(img).toContain('https://hp.widen.net');
    expect(img).not.toContain('h20195.www2.hp.com');
    expect(img).not.toMatch(/\*/);
  });

  it('upgrades insecure requests, and the access log never holds a query string', () => {
    expect(csp(render({ SLIDES_CDN_ORIGIN: '' }))).toContain('upgrade-insecure-requests');
    const fmt = /log_format mgn_main ([^;]+);/.exec(template)?.[1] ?? '';
    expect(fmt).toContain('$uri');
    expect(fmt).not.toMatch(/\$request(?![_a-z])|\$args|\$query_string|\$request_uri/);
    expect(fmt).toContain('$request_id');
    expect(template).toMatch(/access_log \S+ mgn_main;/);
  });

  it('img-src allows blob: (the Share card is shown from a blob: URL) and data: (inline CSS icons)', () => {
    // 03-12-2026: without blob: the card in "Share with your customer" was a broken image on live.
    for (const origin of ['', 'https://cdn.gronext.in']) {
      const img = csp(render({ SLIDES_CDN_ORIGIN: origin }))?.find((x) => x.startsWith('img-src'));
      expect(img?.split(/\s+/)).toEqual(expect.arrayContaining(["'self'", 'blob:', 'data:']));
    }
  });

  it('without a CDN origin, pictures load from the portal only, and nothing is left unfilled', () => {
    const conf = render({ SLIDES_CDN_ORIGIN: '' });
    expect(csp(conf)).toContain(`img-src 'self' blob: data: ${HP_IMG}`);
    expect(conf).not.toContain('${');
  });

  it('nginx variables are never substituted, and compose passes the origin with a filter', () => {
    expect(template).toContain('$http_cf_connecting_ip');
    expect(template).toContain('$request_id');
    expect(webImage).toContain(
      'infra/nginx/portal.conf.template /etc/nginx/templates/default.conf.template',
    );
    expect(dmz).toMatch(/NGINX_ENVSUBST_FILTER: '\^SLIDES_CDN_ORIGIN\$'/);
    expect(dmz).toMatch(/SLIDES_CDN_ORIGIN: \$\{SLIDES_CDN_ORIGIN:-\}/);
  });
});

describe('file viewer (Ruling 401)', () => {
  it('the portal may frame its own files; nothing else changes', () => {
    const d = csp(render({ SLIDES_CDN_ORIGIN: '' }));
    expect(d).toContain("frame-src 'self' https://challenges.cloudflare.com");
    expect(d).toContain("frame-ancestors 'none'");
    expect(d).toContain("object-src 'none'");
  });

  it('only the letter-file and document-PDF routes skip the portal CSP, and keep the other headers', () => {
    const m = /location ~ \^\/v1\/\(([^)]+)\)\$ \{([\s\S]*?)\n {4}\}/.exec(template);
    expect(m?.[1]).toBe('letters/[0-9a-f-]+/files/[0-9a-f-]+|documents/[0-9a-f-]+/pdf');
    const block = m?.[2] ?? '';
    expect(block).not.toContain('Content-Security-Policy');
    expect(block).toContain('Strict-Transport-Security');
    expect(block).toContain('X-Content-Type-Options "nosniff"');
    expect(block).toContain('Referrer-Policy "no-referrer"');
    expect(block).toContain('proxy_set_header cf-connecting-ip $http_cf_connecting_ip;');
    // The other regex location (order-issue body size) adds no header of its own.
    // (The sign-in, public-page and app-update-download regex locations, per-IP limits, add none either.)
    expect(template.match(/location ~/g)).toHaveLength(5);
  });
});

/** Security review 30-11: the 1m server limit answered 413 to a help request with photos. */
describe('order-issue body size (nginx template)', () => {
  const block = (re: RegExp) => re.exec(template)?.[1] ?? '';
  const v1 = block(/\n {4}location \/v1\/ \{([\s\S]*?)\n {4}\}/);
  const issues = block(
    /\n {4}location ~ \^\/v1\/orders\/\[0-9a-f-\]\+\/issues\$ \{([\s\S]*?)\n {4}\}/,
  );
  const directives = (b: string) =>
    b
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l !== '' && !l.startsWith('#'));

  it('POST /v1/orders/:id/issues may carry ORDER_ISSUE_BODY_LIMIT; 1m stays elsewhere', () => {
    expect(issues).not.toBe('');
    const m = /client_max_body_size (\d+)m;/.exec(issues);
    expect(Number(m?.[1]) * 1024 * 1024).toBeGreaterThanOrEqual(ORDER_ISSUE_BODY_LIMIT);
    expect(Number(m?.[1])).toBeLessThanOrEqual(Math.ceil(ORDER_ISSUE_BODY_LIMIT / 1024 / 1024));
    expect(template.match(/client_max_body_size/g)).toHaveLength(2);
    expect(template).toMatch(/\n {4}client_max_body_size 1m;/);
  });

  it('proxies exactly as /v1/ does and adds no header, so the server headers (CSP etc.) apply', () => {
    expect(v1).not.toBe('');
    // Their own limit_req lines (per-IP limits, docs/deploy/nginx-ip-limits.md) are the other difference.
    const bare = (b: string) =>
      directives(b).filter(
        (d) => !d.startsWith('client_max_body_size') && !d.startsWith('limit_req'),
      );
    expect(bare(issues)).toEqual(bare(v1));
    expect(issues).not.toContain('add_header');
    expect(v1).not.toContain('add_header');
  });
});

/** 12c review M3: the origin is checked before nginx substitutes it into the CSP. */
describe('SLIDES_CDN_ORIGIN check before substitution (nginx entrypoint step 15)', () => {
  const script = fileURLToPath(new URL('infra/nginx/15-check-slides-origin.sh', root));
  const check = (origin: string | undefined) => {
    const env: Record<string, string> = { PATH: process.env.PATH ?? '/usr/bin:/bin' };
    if (origin !== undefined) env.SLIDES_CDN_ORIGIN = origin;
    return spawnSync('sh', [script], { env, encoding: 'utf8' });
  };

  it('accepts an exact https origin, or none', () => {
    for (const ok of [undefined, '', 'https://cdn.gronext.in', 'https://cdn-1.example.test:8443'])
      expect(check(ok).status, String(ok)).toBe(0);
  });

  it('refuses anything that could change the policy, and says why', () => {
    for (const bad of [
      'http://cdn.gronext.in',
      'https://cdn.gronext.in/',
      'https://cdn.gronext.in/s',
      "https://cdn.gronext.in; script-src 'unsafe-inline'",
      'https://cdn.gronext.in https://evil.example',
      'https://cdn.gronext.in"',
      "https://cdn.gronext.in'",
      'https://user@cdn.gronext.in',
      'https://CDN.gronext.in',
      'https://',
      '*',
      // Security M5 (final review): a second line could break out of the quoted header.
      `https://cdn.gronext.in\n'unsafe-inline' *";`,
      'https://cdn.gronext.in\n',
      '\nhttps://cdn.gronext.in',
      'https://cdn.gronext.in\rx',
    ]) {
      const r = check(bad);
      expect(r.status, bad).not.toBe(0);
      expect(r.stderr, bad).toMatch(/SLIDES_CDN_ORIGIN/);
    }
  });

  it('the web image installs the check as an executable entrypoint step before envsubst (20)', () => {
    expect(webImage).toContain(
      '--chmod=0755 infra/nginx/15-check-slides-origin.sh /docker-entrypoint.d/15-check-slides-origin.sh',
    );
    const mode = spawnSync('git', ['ls-files', '-s', script], { encoding: 'utf8' }).stdout;
    expect(mode.startsWith('100755')).toBe(true);
  });
});

describe('sign-in security check warm-up (07-12-2026)', () => {
  const page = (f: string) => readFileSync(new URL(`apps/web/${f}`, root), 'utf8');
  it('both pages open the Cloudflare connection early; the CSP already allows the script', () => {
    for (const f of ['index.html', 'turnstile.html'])
      expect(page(f)).toContain(
        '<link rel="preconnect" href="https://challenges.cloudflare.com" />',
      );
    // The token page also fetches the script at once, the same URL the code loads.
    const src = readFileSync(new URL('apps/web/src/login/turnstile.ts', root), 'utf8');
    const url = /const SCRIPT = '([^']+)'/.exec(src)?.[1];
    expect(url).toBe('https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit');
    expect(page('turnstile.html')).toContain(`href="${url}"`);
    const d = csp(render({ SLIDES_CDN_ORIGIN: '' }));
    expect(d).toContain("script-src 'self' https://challenges.cloudflare.com");
    // The portal itself never loads it in index.html (signed-in pages do not need it).
    expect(page('index.html')).not.toContain('api.js');
  });
});

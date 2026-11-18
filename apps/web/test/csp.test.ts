import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * The web CSP lives in the nginx template (Task 12c): `img-src` must allow the configured
 * SLIDES_CDN_ORIGIN, filled in by the nginx image's envsubst step at start-up. This renders the
 * template the way that step does (only the variables NGINX_ENVSUBST_FILTER lets through).
 */
const root = new URL('../../../', import.meta.url);
const template = readFileSync(new URL('infra/nginx/portal.conf.template', root), 'utf8');
const dmz = readFileSync(new URL('infra/compose/dmz.yml', root), 'utf8');

function render(env: Record<string, string>): string {
  return template.replace(/\$\{([A-Z0-9_]+)\}/g, (m, name: string) =>
    /^SLIDES_CDN_ORIGIN$/.test(name) && name in env ? (env[name] ?? '') : m,
  );
}
const csp = (conf: string) =>
  /add_header Content-Security-Policy "([^"]+)"/
    .exec(conf)?.[1]
    ?.split(';')
    .map((d) => d.trim());

describe('web CSP (nginx template, Task 12c)', () => {
  it('img-src allows the slides CDN origin from config', () => {
    const d = csp(render({ SLIDES_CDN_ORIGIN: 'https://cdn.gronext.in' }));
    expect(d).toContain("img-src 'self' https://cdn.gronext.in");
    // The rest of the policy is unchanged.
    expect(d).toContain("default-src 'self'");
    expect(d).toContain("script-src 'self' https://challenges.cloudflare.com");
    expect(d).toContain("object-src 'none'");
    expect(d).toContain("frame-ancestors 'none'");
  });

  it('without a CDN origin, pictures load from the portal only, and nothing is left unfilled', () => {
    const conf = render({ SLIDES_CDN_ORIGIN: '' });
    expect(csp(conf)).toContain("img-src 'self'");
    expect(conf).not.toContain('${');
  });

  it('nginx variables are never substituted, and compose passes the origin with a filter', () => {
    expect(template).toContain('$http_cf_connecting_ip');
    expect(template).toContain('$request_id');
    expect(dmz).toContain(
      '../nginx/portal.conf.template:/etc/nginx/templates/default.conf.template:ro',
    );
    expect(dmz).toMatch(/NGINX_ENVSUBST_FILTER: '\^SLIDES_CDN_ORIGIN\$'/);
    expect(dmz).toMatch(/SLIDES_CDN_ORIGIN: \$\{SLIDES_CDN_ORIGIN:-\}/);
  });
});

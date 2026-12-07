// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { LoginPage } from '../src/login/LoginPage';
import { TERMS } from '../src/terms/content';
import { TermsPage, isTermsPath } from '../src/terms/TermsPage';
import { fakeApi } from './helpers/fake-api';

/** The public terms of use at my.gronext.in/terms (owner 03-12-2026). */
const read = (p: string) => readFileSync(resolve(process.cwd(), '../..', p), 'utf8');

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('terms of use page', () => {
  it('renders without a session at /terms: no API call, no app tabs', async () => {
    fakeApi();
    window.history.replaceState(null, '', '/terms');
    render(<App />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'myGroNext Terms of Use' }),
    ).toBeVisible();
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
    expect(screen.queryByLabelText(/mobile number/i)).toBeNull();
    expect(document.title).toBe('Terms of Use | myGroNext');
  });

  it('has the 17 numbered sections with a table of contents', () => {
    render(<TermsPage />);
    expect(TERMS.sections).toHaveLength(17);
    const toc = screen.getByRole('navigation', { name: 'On this page' });
    expect(within(toc).getAllByRole('link')).toHaveLength(TERMS.sections.length);
    const h2 = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent ?? '');
    expect(h2[0]).toBe('In short');
    expect(h2).toContain('14. Contact and grievances');
  });

  it('uses the corporate address, the Grievance Officer and no draft text', () => {
    const { container } = render(<TermsPage />);
    const text = container.textContent ?? '';
    expect(text).toContain(
      'GroNext Corporate House, 31, Navjivan Industrial Society, Vesu Canal Road, near Unique Hospital, Udhana, Surat, Gujarat 395002, India',
    );
    expect(text).toContain('Kashinath Tiwari');
    expect(text).toContain('kashinath.t@gronext.in');
    expect(text).not.toMatch(/Khatodara|Notes for reviewers|Draft for legal review|OWNER:/);
    expect(text).not.toMatch(/cloudflare|turnstile|amazon|\baws\b|\bexpo\b/i);
    expect(text).not.toMatch(/\bfirm\b/i);
    expect(container.querySelector('mark.pp-fill')).toBeNull();
    expect(container.querySelector('a[href="/privacy"]')).not.toBeNull();
  });

  it('matches /terms, /terms/ and /terms.html only', () => {
    expect(isTermsPath('/terms')).toBe(true);
    expect(isTermsPath('/terms/')).toBe(true);
    expect(isTermsPath('/terms.html')).toBe(true);
    expect(isTermsPath('/terms-x')).toBe(false);
    expect(isTermsPath('/')).toBe(false);
  });
});

describe('terms of use wiring', () => {
  it('the sign-in line links "Terms of use" to /terms', () => {
    fakeApi();
    render(<LoginPage onDone={() => undefined} />);
    expect(screen.getByRole('link', { name: 'Terms of use', hidden: true })).toHaveAttribute(
      'href',
      '/terms',
    );
  });

  it('terms.html has an SEO title and canonical URL, and is a build input', () => {
    const html = read('apps/web/terms.html');
    expect(html).toContain('<title>Terms of Use | myGroNext</title>');
    expect(html).toContain('<link rel="canonical" href="https://my.gronext.in/terms" />');
    expect(html).toContain('src="/src/terms/main.tsx"');
    expect(read('apps/web/vite.config.ts')).toMatch(
      /terms: resolve\(import\.meta\.dirname, 'terms\.html'\)/,
    );
  });

  it('nginx serves terms.html at /terms', () => {
    expect(read('infra/nginx/portal.conf.template')).toMatch(
      /location = \/terms \{\s*try_files \/terms\.html =404;\s*\}/,
    );
  });
});

describe('public legal pages carry no drafting notes', () => {
  it('terms and privacy hold no [[...]] placeholder or lawyer/owner note, and no Language section', async () => {
    const { POLICY } = await import('../src/privacy/content');
    for (const doc of [TERMS, POLICY]) {
      const text = JSON.stringify(doc);
      expect(text).not.toMatch(/\[\[[^\]"]*\]\]/);
      expect(text).not.toMatch(/LAWYER|OWNER:/);
      expect(text).not.toMatch(/Gujarati|Hindi/);
    }
  });
});

// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { LoginPage } from '../src/login/LoginPage';
import { POLICY } from '../src/privacy/content';
import { PrivacyPolicyPage, inline, isPrivacyPath } from '../src/privacy/PrivacyPolicyPage';
import { fakeApi } from './helpers/fake-api';

/** The public privacy policy at my.gronext.in/privacy (owner 26-11-2026, Ruling 442). */
// jsdom tests: import.meta.url is not a file URL, so paths start at the web app (the test cwd).
const read = (p: string) => readFileSync(resolve(process.cwd(), '../..', p), 'utf8');

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const HEADINGS = [
  'Who we are',
  'What we collect',
  'Why we use it',
  'Your consent and the legal basis',
  'Who we share it with',
  'Where it is stored and how we protect it',
  'How long we keep it',
  'Your rights',
  'Deleting your account and data',
  'Children',
  'Cookies and storage on your device',
  'Analytics: what we record about use',
  'Changes to this policy',
  'Grievance Officer and contact',
];

describe('privacy policy page', () => {
  it('renders without a session: no API call, no app tabs', () => {
    const f = fakeApi();
    window.history.replaceState(null, '', '/privacy');
    render(<App />);
    expect(
      screen.getByRole('heading', { level: 1, name: 'myGroNext Privacy Policy' }),
    ).toBeVisible();
    // No /me (or any) request: the page never asks who is signed in.
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
    expect(f.sent('GET', '/me')).toHaveLength(0);
    // Not the app shell and not the sign-in.
    expect(screen.queryByRole('navigation', { name: /tabs|main/i })).toBeNull();
    expect(screen.queryByLabelText(/mobile number/i)).toBeNull();
    expect(document.title).toBe('Privacy Policy | myGroNext');
  });

  it('has every key section, in order, and the effective date', () => {
    render(<PrivacyPolicyPage />);
    const h2 = screen
      .getAllByRole('heading', { level: 2 })
      .map((h) => h.textContent?.replace(/^\d+\.\s*/, ''));
    expect(h2[0]).toBe('On this page');
    expect(h2.slice(1)).toEqual(HEADINGS);
    expect(screen.getByText('26 November 2026')).toBeVisible();
    // The contents list links to each section.
    const toc = screen.getByRole('navigation', { name: 'On this page' });
    expect(within(toc).getAllByRole('link')).toHaveLength(HEADINGS.length);
    for (const s of POLICY.sections) expect(document.getElementById(s.id)).not.toBeNull();
  });

  it('carries the myGroNext logo and no dark-mode styles', () => {
    render(<PrivacyPolicyPage />);
    expect(screen.getByRole('img', { name: 'myGroNext' })).toBeVisible();
    expect(read('apps/web/src/privacy/privacy.css')).not.toMatch(/prefers-color-scheme/);
  });

  it('never says "partner portal"', () => {
    expect(JSON.stringify(POLICY).toLowerCase()).not.toContain('partner portal');
    expect(read('apps/web/privacy.html').toLowerCase()).not.toContain('partner portal');
  });

  it('shows the owner placeholders highlighted', () => {
    const { container } = render(<p>{inline('Name: [[Grievance Officer name]] and **bold**')}</p>);
    expect(container.querySelector('mark.pp-fill')).toHaveTextContent('[Grievance Officer name]');
    expect(container.querySelector('strong')).toHaveTextContent('bold');
  });

  it('matches /privacy, /privacy/ and /privacy.html only', () => {
    expect(isPrivacyPath('/privacy')).toBe(true);
    expect(isPrivacyPath('/privacy/')).toBe(true);
    expect(isPrivacyPath('/privacy.html')).toBe(true);
    expect(isPrivacyPath('/')).toBe(false);
    expect(isPrivacyPath('/privacy-x')).toBe(false);
  });
});

describe('privacy policy wiring', () => {
  it('the sign-in footer links to /privacy', () => {
    fakeApi();
    render(<LoginPage onDone={() => undefined} />);
    const footer = screen.getByRole('navigation', { name: 'Footer', hidden: true });
    expect(
      within(footer).getByRole('link', { name: 'Privacy policy', hidden: true }),
    ).toHaveAttribute('href', '/privacy');
  });

  it('privacy.html has an SEO title, description and canonical URL, and is a build input', () => {
    const html = read('apps/web/privacy.html');
    expect(html).toContain('<title>Privacy Policy | myGroNext</title>');
    expect(html).toMatch(/<meta\s+name="description"\s+content="[^"]{60,}"/);
    expect(html).toContain('<link rel="canonical" href="https://my.gronext.in/privacy" />');
    expect(html).toContain('src="/src/privacy/main.tsx"');
    expect(read('apps/web/vite.config.ts')).toMatch(
      /privacy: resolve\(import\.meta\.dirname, 'privacy\.html'\)/,
    );
  });

  it('nginx serves privacy.html at /privacy', () => {
    expect(read('infra/nginx/portal.conf.template')).toMatch(
      /location = \/privacy \{\s*try_files \/privacy\.html =404;\s*\}/,
    );
  });
});

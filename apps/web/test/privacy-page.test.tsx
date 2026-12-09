// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { LoginPage } from '../src/login/LoginPage';
import { BUSINESS_PARTNER_DEFINITION, POLICY } from '../src/privacy/content';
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
  'Introduction and scope',
  'Your consent',
  'Information we collect',
  'How we use your information',
  'Cookies and local storage',
  'Messages and your choices',
  'Sharing and disclosure',
  'Where we store your data',
  'Security',
  'Data retention',
  'Your rights',
  'Account deletion',
  'Children',
  'Third-party links and services',
  'Changes to this policy',
  'Grievance Officer and contact',
  'Governing law',
];

const ANCHORS = [
  'introduction',
  'consent',
  'information-we-collect',
  'how-we-use',
  'cookies',
  'messages',
  'sharing',
  'storage',
  'security',
  'retention',
  'your-rights',
  'account-deletion',
  'children',
  'third-party',
  'changes',
  'grievance-officer',
  'governing-law',
];

describe('privacy policy page', () => {
  it('renders without a session: no API call, no app tabs', async () => {
    const f = fakeApi();
    window.history.replaceState(null, '', '/privacy');
    render(<App />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'myGroNext Privacy Policy' }),
    ).toBeVisible();
    // No /me (or any) request: the page never asks who is signed in.
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
    expect(f.sent('GET', '/me')).toHaveLength(0);
    // Not the app shell and not the sign-in.
    expect(screen.queryByRole('navigation', { name: /tabs|main/i })).toBeNull();
    expect(screen.queryByLabelText(/mobile number/i)).toBeNull();
    expect(document.title).toBe('Privacy Policy | myGroNext');
  });

  it('has every numbered section, in order, with the effective and last-updated dates', () => {
    render(<PrivacyPolicyPage />);
    const h2 = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent ?? '');
    expect(h2[0]).toBe('Summary');
    expect(h2[1]).toBe('On this page');
    expect(h2.slice(2)).toEqual(HEADINGS.map((t, i) => `${i + 1}. ${t}`));
    const date = screen.getByText(/Effective date:/).closest('p');
    expect(date).toHaveTextContent('Effective date: 26 November 2026');
    expect(date).toHaveTextContent('Last updated: 3 December 2026');
    // Sub-headings inside "Information we collect".
    const h3 = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(h3).toEqual([
      '3.1 Information you give us',
      '3.2 Information from GroNext’s business records',
      '3.3 Information collected automatically',
      '3.4 Information we do not collect',
    ]);
  });

  it('has a table of contents whose links jump to each section', () => {
    render(<PrivacyPolicyPage />);
    expect(POLICY.sections.map((s) => s.id)).toEqual(ANCHORS);
    const toc = screen.getByRole('navigation', { name: 'On this page' });
    const links = within(toc).getAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual(ANCHORS.map((id) => `#${id}`));
    expect(links.map((a) => a.textContent)).toEqual(HEADINGS);
    for (const id of ANCHORS) {
      const section = document.getElementById(id);
      expect(section?.tagName).toBe('SECTION');
      expect(section).toHaveAccessibleName(expect.stringContaining(HEADINGS[ANCHORS.indexOf(id)]!));
    }
  });

  it('names the company with its CIN and registered office', () => {
    const { container } = render(<PrivacyPolicyPage />);
    const text = container.textContent ?? '';
    expect(text).toContain('GroNext Future Private Limited');
    expect(text).toContain('CIN: U72200GJ2004PTC043759');
    const address =
      'GroNext Corporate House, 31, Navjivan Industrial Society, Vesu Canal Road, near Unique Hospital, Udhana, Surat, Gujarat 395002, India';
    expect(document.getElementById('introduction')).toHaveTextContent(address);
    expect(document.getElementById('grievance-officer')).toHaveTextContent(address);
    expect(text).not.toMatch(/registered office address\]|\[CIN\]/);
  });

  it('cites the Indian laws and the rights a proper policy carries', () => {
    const text = JSON.stringify(POLICY);
    expect(text).toContain('Information Technology Act, 2000');
    expect(text).toContain('Sensitive Personal Data or Information) Rules, 2011');
    expect(text).toContain('Digital Personal Data Protection Act, 2023');
    expect(text).toContain('Data Protection Board of India');
    const rights = document.createElement('div');
    render(<PrivacyPolicyPage />, { container: document.body.appendChild(rights) });
    const section = rights.querySelector('#your-rights');
    for (const r of [
      'Access:',
      'Correction and updating:',
      'Erasure:',
      'Withdraw consent:',
      'Grievance redressal:',
      'Nomination:',
    ])
      expect(section).toHaveTextContent(r);
    expect(text).toMatch(/within 30 days/);
    expect(text).toMatch(/do not sell or rent your personal data/);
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

  it('opens with a five-line "Summary" box', () => {
    render(<PrivacyPolicyPage />);
    const box = screen.getByRole('complementary', { name: 'Summary' });
    expect(within(box).getAllByRole('listitem')).toHaveLength(5);
    expect(POLICY.summary).toHaveLength(5);
  });

  it('owner 26-11: says "Business Partner"; "firm" only in its one definition', () => {
    const { container } = render(<PrivacyPolicyPage />);
    const text = container.textContent ?? '';
    expect(text.match(/\bfirms?\b/gi)).toEqual(['firm']);
    const def = BUSINESS_PARTNER_DEFINITION.replace(/\*\*/g, '');
    expect(def).toBe(
      'Business Partner: the dealer business (company, firm or proprietorship) that GroNext supplies and that holds a myGroNext account.',
    );
    expect(text).toContain(def);
    expect(text.replace(def, '')).not.toMatch(/\bfirm|company, |proprietorship/i);
    expect(text).toMatch(/Business Partners?\b/);
  });

  it('says the approximate city is noted (owner kept it, 26-11), and no India-only rule', () => {
    const text = JSON.stringify(POLICY);
    expect(text).toMatch(/note the \*\*approximate city of your connection\*\*/);
    expect(text).toMatch(/shown in your login alerts/);
    expect(text).toMatch(/kept with a trusted device for up to 90 days/);
    expect(text).toMatch(/we do not use GPS/i);
    // Owner 26-11: the policy does not describe an India-only sign-in rule.
    expect(text).not.toMatch(/India only|from India|only from India|outside India.{0,40}sign/i);
    expect(text).not.toMatch(/no city|never to find your city/i);
    // Analytics as built (Ruling 398): first-party, 24 months, no outside analytics.
    expect(text).toMatch(/Usage records", "24 months"|\["Usage records","24 months"\]/);
    expect(text).toMatch(
      /do not use any outside analytics, advertising or crash-reporting service/,
    );
    // Security internals stay out of a public page.
    for (const jargon of [
      /keyed hash/i,
      /\/24/,
      /tunnel/i,
      /user agent/i,
      /network block/i,
      /consent version/i,
      /cf-ip/i,
      /hmac/i,
    ])
      expect(text, String(jargon)).not.toMatch(jargon);
    expect(POLICY.effective).toBe('26 November 2026');
  });

  it('makes no promise the code does not keep', () => {
    const text = JSON.stringify(POLICY);
    // Deletion is a request GroNext handles, not a self-service button.
    expect(text).toMatch(/Our team handles every request/);
    expect(text).not.toMatch(/we never store|we do not store any|SMS|push notification|ledger/i);
  });

  it('has every period filled in (no owner placeholder left) and highlights a placeholder when one is used', () => {
    const page = render(<PrivacyPolicyPage />);
    expect(page.container.querySelectorAll('mark.pp-fill')).toHaveLength(0);
    for (const period of [
      '1 year',
      '3 years',
      'at most 90 days',
      'up to 1 year in secure storage elsewhere',
    ])
      expect(page.container.textContent).toContain(period);
    page.unmount();
    const { container } = render(<p>{inline('Name: [[a name]] and **bold**')}</p>);
    expect(container.querySelector('mark.pp-fill')).toHaveTextContent('[a name]');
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

describe('privacy policy: owner decisions of 03-12-2026', () => {
  it('names the Grievance Officer and no service provider', () => {
    const { container } = render(<PrivacyPolicyPage />);
    const g = container.querySelector('#grievance-officer');
    expect(g).toHaveTextContent('Name: Kashinath Tiwari');
    expect(g).toHaveTextContent('kashinath.t@gronext.in');
    expect(g).toHaveTextContent('93277 89151 (Monday to Friday, 11 am to 5 pm)');
    const text = container.textContent ?? '';
    expect(text).not.toMatch(/cloudflare|turnstile|amazon|\baws\b|\bexpo\b|\bmeta\b|\bses\b/i);
    expect(container.querySelector('#retention')).toHaveTextContent(
      'While you have a login, then up to 1 year',
    );
    expect(container.querySelector('#retention')).toHaveTextContent(
      'As long as Indian tax and company law requires',
    );
  });

  it('links to the Terms of use', () => {
    const { container } = render(<PrivacyPolicyPage />);
    expect(container.querySelector('#introduction a[href="/terms"]')).toHaveTextContent(
      'Terms of use',
    );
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

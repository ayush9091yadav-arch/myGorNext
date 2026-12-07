// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Me } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { App } from '../src/App';
import {
  PublicDeleteAccountPage,
  SIGN_IN_TO_REQUEST_HREF,
  isDeleteAccountPath,
} from '../src/delete-account/PublicDeleteAccountPage';
import { apiError, fakeApi, me, ok, noContent } from './helpers/fake-api';

// "Delete my account" (Rulings 501-510): the signed-in page and the public page. Synthetic data only.
const read = (p: string) => readFileSync(resolve(process.cwd(), '../..', p), 'utf8');
const AS_OF = '2026-12-01T06:00:00.000Z';
const RID = '5c2a0a2c-2a6d-4c76-9f2a-3c4d5e6f7081';

let f: ReturnType<typeof fakeApi>;
beforeEach(() => {
  f = fakeApi();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const request = (over: Record<string, unknown> = {}) => ({
  id: RID,
  ref: 'AD-5C2A0A2C',
  status: 'requested',
  cancelling: false,
  handover: 'received',
  reason: null,
  unseen: false,
  createdAt: '2026-12-01T06:00:00.000Z',
  statusAt: '2026-12-01T06:00:00.000Z',
  ...over,
});
const state = (r: ReturnType<typeof request> | null, canAsk = r === null) =>
  ok({ data: { request: r, canAsk }, asOf: AS_OF });
const visible = () => document.body.textContent ?? '';

async function open(m: Me = me(), routes: Parameters<ReturnType<typeof fakeApi>['api']>[0] = {}) {
  window.history.replaceState(null, '', '/#delete-account');
  f.api({ 'GET /me': [ok(m)], ...routes });
  render(<App />);
  await screen.findByRole('banner');
  return userEvent.setup();
}
const bodies = (method: string, path: string): unknown[] =>
  (globalThis.fetch as unknown as Mock).mock.calls
    .filter(
      ([u, i]) =>
        ((i as RequestInit | undefined)?.method ?? 'GET') === method && u === `/v1${path}`,
    )
    .map(([, i]) => JSON.parse(String((i as RequestInit).body ?? '{}')));

describe('the public page /delete-account (Ruling 507)', () => {
  it('works signed out: the process, what is deleted and kept, how long, and Sign in to request', () => {
    render(<PublicDeleteAccountPage />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'Delete your myGroNext account',
    );
    for (const w of [
      'GroNext Future Private Limited',
      'What is deleted',
      'login, mobile number and name',
      'devices and settings',
      'cart, wish list and saved searches',
      'What is kept',
      "Your store's orders, invoices, payments and documents",
      'Usually done within 30 days.',
      'Sales Manager reviews',
      'Credit Head approves',
      'fresh code',
    ])
      expect(visible(), w).toContain(w);
    const link = screen.getByRole('link', { name: 'Sign in to request' });
    expect(link.getAttribute('href')).toBe(SIGN_IN_TO_REQUEST_HREF);
    expect(SIGN_IN_TO_REQUEST_HREF).toBe('/#delete-account');
    expect(document.title).toBe('Delete your myGroNext account | myGroNext');
    // no session and no API call
    expect((globalThis.fetch as unknown as Mock).mock.calls).toHaveLength(0);
  });

  it('the portal shows it on /delete-account, signed out, without asking for a session', async () => {
    expect(isDeleteAccountPath('/delete-account')).toBe(true);
    expect(isDeleteAccountPath('/delete-account/')).toBe(true);
    expect(isDeleteAccountPath('/delete-account.html')).toBe(true);
    expect(isDeleteAccountPath('/delete-accounts')).toBe(false);
    expect(isDeleteAccountPath('/')).toBe(false);
    window.history.replaceState(null, '', '/delete-account/');
    render(<App />);
    expect(await screen.findByRole('link', { name: 'Sign in to request' })).toBeTruthy();
    expect((globalThis.fetch as unknown as Mock).mock.calls).toHaveLength(0);
  });

  it('the sign-in link lands on the request form after the normal sign-in (the hash is the route)', async () => {
    // signed out at "/" with the hash: the sign-in page; once signed in, the Shell opens the form
    window.history.replaceState(null, '', SIGN_IN_TO_REQUEST_HREF);
    f.api({ 'GET /me': [apiError(401, 'unauthenticated'), ok(me())] });
    render(<App />);
    await screen.findByRole('heading', { name: 'Sign in' });
    // the normal sign-in page: nothing of the portal, and the address still names the request form
    expect(screen.queryByRole('banner')).toBeNull();
    expect(window.location.hash).toBe('#delete-account');
  });

  it('is served by the web server: nginx maps the path, the build and dev server have the page', () => {
    expect(read('infra/nginx/portal.conf.template')).toMatch(
      /location = \/delete-account \{\s*try_files \/delete-account\.html =404;\s*\}/,
    );
    const vite = read('apps/web/vite.config.ts');
    expect(vite).toContain("deleteAccount: resolve(import.meta.dirname, 'delete-account.html')");
    expect(vite).toContain('deleteAccountPath()');
    const html = read('apps/web/delete-account.html');
    expect(html).toContain('/src/delete-account/main.tsx');
    expect(html).toContain('https://my.gronext.in/delete-account');
    expect(read('apps/web/src/privacy/content.ts')).toContain('/delete-account');
  });
});

describe('#delete-account inside the signed-in area', () => {
  it('shows the explanation and the note; Continue sends a code, then the code confirms', async () => {
    const user = await open(me(), {
      'GET /me/account-deletion': [state(null)],
      'POST /me/account-deletion/code': [ok({ resendAfterSeconds: 60, codeLength: 6 }, 202)],
      'POST /me/account-deletion': [ok({ data: request({ handover: 'sending' }) }, 201)],
    });
    await screen.findByRole('heading', { name: 'Delete my account', level: 1 });
    await screen.findByText('What is deleted');
    expect(visible()).toContain('Usually done within 30 days.');
    await user.type(screen.getByLabelText('Why are you leaving? (optional)'), 'Closing the shop');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByLabelText('Code');
    expect(f.sent('POST', '/me/account-deletion/code')).toHaveLength(1);
    // digits only, 6 at most
    await user.type(screen.getByLabelText('Code'), '12ab3456789');
    expect((screen.getByLabelText('Code') as HTMLInputElement).value).toBe('123456');
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));
    await screen.findByText('Requested');
    expect(bodies('POST', '/me/account-deletion')).toEqual([
      { code: '123456', note: 'Closing the shop' },
    ]);
    expect(visible()).toContain('AD-5C2A0A2C');
    expect(screen.getByRole('button', { name: 'Cancel this request' })).toBeTruthy();
  });

  it('a wrong code says so and keeps the code step', async () => {
    const user = await open(me(), {
      'GET /me/account-deletion': [state(null)],
      'POST /me/account-deletion/code': [ok({ resendAfterSeconds: 60, codeLength: 6 }, 202)],
      'POST /me/account-deletion': [apiError(422, 'deletion_code_wrong')],
    });
    await screen.findByRole('button', { name: 'Continue' });
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.type(await screen.findByLabelText('Code'), '123456');
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));
    expect((await screen.findByRole('alert')).textContent).toContain('That code is not right');
    expect(screen.getByLabelText('Code')).toBeTruthy();
  });

  it('Requested can be cancelled; the answer reads Cancelling', async () => {
    const user = await open(me(), {
      'GET /me/account-deletion': [state(request())],
      'POST /me/account-deletion/cancel': [ok({ data: request({ cancelling: true }) })],
    });
    await screen.findByText('Requested');
    await user.click(screen.getByRole('button', { name: 'Cancel this request' }));
    await screen.findByText('Cancelling');
    expect(screen.queryByRole('button', { name: 'Cancel this request' })).toBeNull();
  });

  it('Being reviewed shows Cancel; Rejected shows the reason as text and Ask again, and marks the notice seen', async () => {
    await open(me(), { 'GET /me/account-deletion': [state(request({ status: 'in_review' }))] });
    await screen.findByText('Being reviewed');
    expect(screen.getByRole('button', { name: 'Cancel this request' })).toBeTruthy();
    cleanup();
    f = fakeApi();
    const user = await open(me(), {
      'GET /me/account-deletion': [
        state(request({ status: 'rejected', reason: '<b>Open</b> invoices', unseen: true }), true),
      ],
      'POST /me/account-deletion/seen': [noContent],
    });
    await screen.findByText('Rejected');
    // plain text: the markup is shown, not rendered
    expect(screen.getByText('<b>Open</b> invoices')).toBeTruthy();
    expect(document.querySelector('.del-reason b')).toBeNull();
    await waitFor(() => expect(f.sent('POST', '/me/account-deletion/seen')).toHaveLength(1));
    await user.click(screen.getByRole('button', { name: 'Ask again' }));
    await screen.findByRole('button', { name: 'Continue' });
  });

  it('Approved offers nothing to press; "not received" says to call', async () => {
    await open(me(), {
      'GET /me/account-deletion': [state(request({ status: 'approved' }), false)],
    });
    await screen.findByText('Approved');
    expect(screen.queryByRole('button', { name: 'Ask again' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cancel this request' })).toBeNull();
    cleanup();
    f = fakeApi();
    await open(me(), {
      'GET /me/account-deletion': [state(request({ handover: 'not_received' }), true)],
    });
    await screen.findByText('Not received');
    expect(visible()).toContain('Not received by GroNext. Please contact GroNext team.');
    expect(screen.getByRole('button', { name: 'Ask again' })).toBeTruthy();
  });

  it('every role reaches it: the page is not role-gated', async () => {
    for (const role of ['owner', 'accounts', 'purchaser', 'viewer'] as const) {
      f = fakeApi();
      await open(me({ role, firms: [{ id: me().firm.id, name: me().firm.name, role }] }), {
        'GET /me/account-deletion': [state(null)],
      });
      expect(await screen.findByRole('button', { name: 'Continue' }), role).toBeTruthy();
      cleanup();
    }
  });

  it('You has the row above Log out, with the request note', async () => {
    window.history.replaceState(null, '', '/#account');
    f.api({
      'GET /me': [ok(me())],
      'GET /me/devices': [ok({ devices: [] })],
      'GET /me/account-deletion': [state(request({ status: 'in_review' }))],
    });
    render(<App />);
    const row = await screen.findByRole('link', { name: /Delete my account/ });
    expect(row.getAttribute('href')).toBe('#delete-account');
    await waitFor(() => expect(row.textContent).toContain('Being reviewed'));
    const logout = screen.getAllByRole('button', { name: 'Log out' }).at(-1)!;
    expect(row.compareDocumentPosition(logout) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

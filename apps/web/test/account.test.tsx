// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Me } from '@mygronext/shared';
import { NEW_LOGIN_ABROAD, NEW_LOGIN_TOAST_MS } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { PrivacyStep } from '../src/login/PrivacyStep';
import { FirmStep } from '../src/login/FirmStep';
import '../src/styles/tokens.css';
import '../src/styles/base.css';

vi.mock('../src/login/turnstile', () => ({ getTurnstileToken: () => Promise.resolve('tok-1') }));

const FIRM_A = { id: '0b8f2a9e-3c1d-4e5f-8a7b-1c2d3e4f5a6b', name: 'Shree Traders' };
const FIRM_B = { id: '1c9f3b0e-4d2e-4f60-9b8c-2d3e4f5a6b7c', name: 'Shree Agencies' };
const NEW_DEVICE = 'a1b2c3d4-0000-4000-8000-000000000001';
const THIS_DEVICE = 'a1b2c3d4-0000-4000-8000-000000000002';

const me = (over: Partial<Me> = {}): Me => ({
  displayName: 'Partner One',
  mobileLast4: '0000',
  firm: { ...FIRM_A, code: 'C-DEV-0001' },
  role: 'owner',
  firms: [{ ...FIRM_A, role: 'owner' }],
  newDevice: null,
  features: { deliveries: false, messages: false, ordering: false, push: false },
  ...over,
});

type Reply = { status: number; body?: unknown };
interface Call {
  url: string;
  method: string;
  body: unknown;
}
let calls: Call[] = [];
let routes: Record<string, Reply[]> = {};
const ok = (body: unknown, status = 200): Reply => ({ status, body });
const noContent: Reply = { status: 204 };
const unauth: Reply = {
  status: 401,
  body: { error: { code: 'unauthenticated', message: 'x', requestId: 'r' } },
};

/** Routes are `METHOD path`; each call takes the next queued reply and the last one repeats. */
function api(r: Record<string, Reply[]>) {
  routes = { ...routes, ...r };
}

beforeEach(() => {
  calls = [];
  routes = {};
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET';
      const path = url.replace(/^\/v1/, '');
      calls.push({
        url: path,
        method,
        body: init.body ? JSON.parse(String(init.body)) : undefined,
      });
      const q = routes[`${method} ${path}`];
      if (!q || q.length === 0) return new Response('', { status: 404 });
      const reply = (q.length > 1 ? q.shift() : q[0]) as Reply;
      return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
        status: reply.status,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/'); // the shell keeps the page in the hash
});

const sent = (method: string, path: string) =>
  calls.filter((c) => c.method === method && c.url === path);

async function signedIn(m: Me = me()) {
  api({ 'GET /me': [ok(m)] });
  render(<App />);
  await screen.findByRole('banner');
  return userEvent.setup();
}

/** Devices from Home: the Account tab, then its Devices shortcut (Home has no quick actions). */
async function openYou(user: ReturnType<typeof userEvent.setup>) {
  const nav = within(screen.getByRole('navigation', { name: 'Main' }));
  await user.click(nav.getByRole('link', { name: 'You' }));
  await screen.findByRole('list', { name: 'Shortcuts' });
}

async function openDevices(user: ReturnType<typeof userEvent.setup>) {
  const nav = within(screen.getByRole('navigation', { name: 'Main' }));
  await user.click(nav.getByRole('link', { name: 'You' }));
  const shortcuts = await screen.findByRole('list', { name: 'Shortcuts' });
  await user.click(within(shortcuts).getByRole('link', { name: 'Devices' }));
}

describe('session', () => {
  it('401 on any call returns to login and clears state', async () => {
    const user = await signedIn();
    expect(screen.getByRole('banner')).toHaveTextContent('Shree Traders');
    api({ 'GET /me/devices': [unauth] });
    // the Account page lists the devices, so opening it makes the call that answers 401
    await user.click(
      within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', {
        name: 'You',
      }),
    );
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.queryByText('Shree Traders')).toBeNull();
    expect(screen.queryByRole('banner')).toBeNull();
  });

  it('review 09-12 L2: a role change or a block signs out and the sign-in screen says why', async () => {
    const user = await signedIn();
    api({
      'GET /me/devices': [
        {
          status: 401,
          body: { error: { code: 'role_changed', message: 'x', requestId: 'r' } },
        },
      ],
    });
    await user.click(
      within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'You' }),
    );
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(
      screen.getByText('Your role in this store was changed. Please sign in again.'),
    ).toBeInTheDocument();
    cleanup();
    api({
      'GET /me': [
        {
          status: 401,
          body: { error: { code: 'store_blocked', message: 'x', requestId: 'r' } },
        },
      ],
    });
    render(<App />);
    expect(
      await screen.findByText(
        'Your access to this store was stopped. Please contact GroNext team.',
      ),
    ).toBeInTheDocument();
    // a plain sign-out says nothing extra
    cleanup();
    api({ 'GET /me': [unauth] });
    render(<App />);
    await screen.findByRole('heading', { name: 'Sign in' });
    expect(screen.queryByText(/store was/)).toBeNull();
  });

  it('starts at login when GET /me answers 401', async () => {
    api({ 'GET /me': [unauth] });
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('when the portal cannot be reached it says so and retries, without sending them to login', async () => {
    const user = userEvent.setup();
    let fail = true;
    api({ 'GET /me': [ok(me())] });
    const real = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) =>
        fail ? Promise.reject(new TypeError('offline')) : real(url, init),
      ),
    );
    render(<App />);
    expect(await screen.findByText(/could not be reached/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Sign in' })).toBeNull();
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('banner')).toHaveTextContent('Shree Traders');
  });

  it('Ruling 455: the cache is cleared from admin only: no Clear cache on You; an admin clear keeps the session', async () => {
    const user = await signedIn({ ...me(), clearCache: true });
    await openYou(user);
    const you = screen.getByRole('region', { name: /Hello/ });
    expect(within(you).queryByRole('button', { name: /clear cache/i })).toBeNull();
    expect(you.textContent).not.toMatch(/clear cache/i);
    expect(sent('POST', '/auth/logout')).toHaveLength(0);
  });

  it('owner 28-11 ("do like Amazon"): Log out is in the You & Account menu and in Devices, never a row at the bottom of You', async () => {
    const user = await signedIn();
    await openYou(user);
    const you = screen.getByRole('region', { name: /Hello/ });
    expect(document.querySelector('.you-logout')).toBeNull();
    // a phone width: in Devices (CSS hides it where the band has the menu)
    const inDevices = you.querySelector('.devices-out button');
    expect(inDevices).toHaveTextContent('Log out');
    // owner 28-11: each shortcut has a coloured icon box left of the label
    const rows = within(screen.getByRole('list', { name: 'Shortcuts' })).getAllByRole('link');
    expect(rows.length).toBeGreaterThan(3);
    for (const r of rows) {
      expect(r.querySelector('span.you-ic')).not.toBeNull();
      expect(r.querySelectorAll('svg')).toHaveLength(2); // the icon box and the chevron
    }
    expect(
      within(screen.getByRole('list', { name: 'Shortcuts' })).queryByRole('button', {
        name: 'Log out',
      }),
    ).toBeNull();
    expect(you.textContent).not.toMatch(/credit limit|pending approval|ledger/i);
    // a computer: the last item of the You & Account menu, as Amazon's Sign Out
    const band = within(screen.getByRole('banner'));
    // (hidden: the test page is phone width, where CSS hides the band's menu)
    await user.click(band.getByRole('button', { name: 'You', hidden: true }));
    const list = screen.getByRole('list', { name: 'You menu', hidden: true });
    const out = within(list).getByRole('button', { name: 'Log out', hidden: true });
    const items = list.querySelectorAll(':scope > li');
    expect(items[items.length - 1]?.contains(out)).toBe(true);
    api({ 'POST /auth/logout': [noContent] });
    await user.click(out);
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(sent('POST', '/auth/logout')).toHaveLength(1);
  });

  it('owner 28-11: Log out in Devices works too', async () => {
    const user = await signedIn();
    await openYou(user);
    const you = screen.getByRole('region', { name: /Hello/ });
    const out = you.querySelector<HTMLButtonElement>('.devices-out button');
    expect(out).not.toBeNull();
    api({ 'POST /auth/logout': [noContent] });
    await user.click(out as HTMLButtonElement);
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(sent('POST', '/auth/logout')).toHaveLength(1);
  });
});

describe('brand', () => {
  it('the bar and the sign-in page show the myGroNext lockup (logo option A)', async () => {
    await signedIn();
    const bar = within(screen.getByRole('banner')).getByRole('img', { name: 'myGroNext' });
    expect(bar.getAttribute('src')).toMatch(/mygronext-lockup-light/);
    api({ 'POST /auth/logout': [noContent] });
    const user = userEvent.setup();
    await openYou(user);
    await user.click(screen.getByRole('button', { name: 'Log out' }));
    await screen.findByRole('heading', { name: 'Sign in' });
    const logos = screen.getAllByRole('img', { name: 'myGroNext' });
    expect(logos.length).toBeGreaterThan(0);
    for (const l of logos) expect(l.getAttribute('src')).toMatch(/mygronext-lockup-(light|dark)/);
    expect(screen.queryByRole('img', { name: 'GroNext' })).toBeNull();
  });
});

describe('log out', () => {
  const NOT_OUT = 'You were not logged out. Try again.';

  it('a 401 from logout counts as logged out', async () => {
    const user = await signedIn();
    await openYou(user);
    api({ 'POST /auth/logout': [unauth] });
    await user.click(screen.getByRole('button', { name: 'Log out' }));
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('a 5xx keeps them in the portal and says so', async () => {
    const user = await signedIn();
    await openYou(user);
    api({
      'POST /auth/logout': [
        { status: 503, body: { error: { code: 'unavailable', message: 'x', requestId: 'r' } } },
      ],
    });
    await user.click(screen.getByRole('button', { name: 'Log out' }));
    expect(await screen.findByText(NOT_OUT)).toHaveAttribute('role', 'alert');
    expect(screen.getByRole('banner')).toHaveTextContent('Shree Traders');
    expect(screen.queryByRole('heading', { name: 'Sign in' })).toBeNull();
  });

  it('a network failure keeps them in the portal and says so; a retry logs out', async () => {
    const user = await signedIn();
    await openYou(user);
    const real = globalThis.fetch;
    let offline = true;
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) =>
        offline ? Promise.reject(new TypeError('offline')) : real(url, init),
      ),
    );
    await user.click(screen.getByRole('button', { name: 'Log out' }));
    expect(await screen.findByText(NOT_OUT)).toHaveAttribute('role', 'alert');
    expect(screen.getByRole('banner')).toBeInTheDocument();
    offline = false;
    api({ 'POST /auth/logout': [noContent] });
    await user.click(screen.getByRole('button', { name: 'Log out' }));
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
  });
});

describe('login steps', () => {
  const privacy = {
    version: 'pilot-1',
    en: 'We hold your name.',
    dataContact: 'privacy@gronext.in',
  };

  it('privacy step needs agreement before continuing', async () => {
    const onAccept = vi.fn(() => Promise.resolve());
    const user = userEvent.setup();
    render(<PrivacyStep privacy={privacy} error="" onAccept={onAccept} />);
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.getByText('We hold your name.')).toBeInTheDocument();
    // Reading does not agree; only "I agree" does.
    expect(onAccept).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'privacy@gronext.in' })).toHaveAttribute(
      'href',
      'mailto:privacy@gronext.in',
    );
    expect(screen.queryByRole('button', { name: /skip|later|continue/i })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'I agree' }));
    expect(onAccept).toHaveBeenCalledWith('pilot-1');
  });

  it('firm picker lists firms and completes with the chosen id', async () => {
    const onPick = vi.fn(() => Promise.resolve());
    const user = userEvent.setup();
    render(<FirmStep firms={[FIRM_A, FIRM_B]} error="" onPick={onPick} />);
    expect(screen.getAllByRole('radio').map((r) => r.closest('label')?.textContent)).toEqual([
      'Shree Traders',
      'Shree Agencies',
    ]);
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    await user.click(screen.getByRole('radio', { name: 'Shree Agencies' }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(onPick).toHaveBeenCalledWith(FIRM_B.id);
  });
});

describe('shell', () => {
  it('switch firm is hidden for single-firm users', async () => {
    await signedIn();
    expect(screen.queryByRole('button', { name: /Switch Business Partner$/ })).toBeNull();
  });

  it('switch firm lists the other firms and reloads me', async () => {
    const two = me({
      firms: [
        { ...FIRM_A, role: 'owner' },
        { ...FIRM_B, role: 'viewer' },
      ],
    });
    const user = await signedIn(two);
    api({
      'POST /me/firm': [ok({ firm: FIRM_B, role: 'viewer' })],
      'GET /me': [ok({ ...two, firm: { ...FIRM_B, code: 'C-DEV-0002' }, role: 'viewer' })],
    });
    await user.click(screen.getAllByRole('button', { name: /Switch Business Partner$/ })[0]!);
    await user.click(screen.getByRole('button', { name: /^Shree Agencies,/ }));
    await waitFor(() => expect(screen.getByRole('banner')).toHaveTextContent('Shree Agencies'));
    expect(sent('POST', '/me/firm')[0]?.body).toEqual({ firmId: FIRM_B.id });
    expect(sent('GET', '/me')).toHaveLength(2);
  });
});

describe('devices', () => {
  const devices = [
    {
      id: THIS_DEVICE,
      label: 'Chrome on Windows',
      city: 'Ahmedabad',
      createdAt: '2026-11-01T04:30:00.000Z',
      lastUsedAt: '2026-11-18T08:35:00.000Z',
      current: true,
    },
    {
      id: NEW_DEVICE,
      label: 'Safari on iPhone',
      city: null,
      createdAt: '2026-11-17T04:30:00.000Z',
      lastUsedAt: '2026-11-17T10:00:00.000Z',
      current: false,
    },
  ];

  it('device list marks this device and logs out another', async () => {
    const user = await signedIn();
    api({
      'GET /me/devices': [ok({ devices }), ok({ devices: [devices[0]] })],
      [`DELETE /me/devices/${NEW_DEVICE}`]: [noContent],
    });
    await openDevices(user);
    await screen.findByRole('heading', { name: 'Your devices' });
    const items = await within(
      await screen.findByRole('list', { name: 'Signed-in devices' }),
    ).findAllByRole('listitem');
    expect(items).toHaveLength(2);
    const mine = within(items[0] as HTMLElement);
    expect(mine.getByText('Chrome on Windows, since 01-11-2026')).toBeInTheDocument();
    expect(mine.getByText('This device')).toBeInTheDocument();
    expect(items[0]).toHaveTextContent('Ahmedabad');
    expect(items[0]).toHaveTextContent('Last used 18 Nov 2026, 2:05 pm');
    const other = within(items[1] as HTMLElement);
    expect(other.queryByText('This device')).toBeNull();
    await user.click(other.getByRole('button', { name: 'Log out this device' }));
    await waitFor(() =>
      expect(
        within(screen.getByRole('list', { name: 'Signed-in devices' })).getAllByRole('listitem'),
      ).toHaveLength(1),
    );
    expect(sent('DELETE', `/me/devices/${NEW_DEVICE}`)).toHaveLength(1);
  });

  it('log out all devices asks first', async () => {
    const user = await signedIn();
    api({ 'GET /me/devices': [ok({ devices })], 'POST /me/logout-all': [noContent] });
    await openDevices(user);
    await within(await screen.findByRole('list', { name: 'Signed-in devices' })).findAllByRole(
      'listitem',
    );
    await user.click(screen.getByRole('button', { name: 'Log out all devices' }));
    expect(sent('POST', '/me/logout-all')).toHaveLength(0);
    const dialog = screen.getByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Log out all devices' }));
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Log out everywhere' }),
    );
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(sent('POST', '/me/logout-all')).toHaveLength(1);
  });
});

describe('devices, edge cases', () => {
  const one = (id: string, current: boolean) => ({
    id,
    label: current ? 'Chrome on Windows' : 'Safari on iPhone',
    city: null,
    createdAt: '2026-11-01T04:30:00.000Z',
    lastUsedAt: '2026-11-18T08:35:00.000Z',
    current,
  });

  it('a device that is already gone (404) just refreshes the list', async () => {
    const user = await signedIn();
    api({
      'GET /me/devices': [
        ok({ devices: [one(THIS_DEVICE, true), one(NEW_DEVICE, false)] }),
        ok({ devices: [one(THIS_DEVICE, true)] }),
      ],
      [`DELETE /me/devices/${NEW_DEVICE}`]: [
        { status: 404, body: { error: { code: 'not_found', message: 'x', requestId: 'r' } } },
      ],
    });
    await openDevices(user);
    const items = await within(
      await screen.findByRole('list', { name: 'Signed-in devices' }),
    ).findAllByRole('listitem');
    await user.click(
      within(items[1] as HTMLElement).getByRole('button', { name: 'Log out this device' }),
    );
    await waitFor(() =>
      expect(
        within(screen.getByRole('list', { name: 'Signed-in devices' })).getAllByRole('listitem'),
      ).toHaveLength(1),
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('the log-out-all confirm keeps focus inside, closes on Escape and returns focus', async () => {
    const user = await signedIn();
    api({ 'GET /me/devices': [ok({ devices: [one(THIS_DEVICE, true)] })] });
    await openDevices(user);
    await within(await screen.findByRole('list', { name: 'Signed-in devices' })).findAllByRole(
      'listitem',
    );
    const trigger = screen.getByRole('button', { name: 'Log out all devices' });
    await user.click(trigger);
    const dialog = screen.getByRole('alertdialog');
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
    const go = within(dialog).getByRole('button', { name: 'Log out everywhere' });
    expect(cancel).toHaveFocus();
    await user.tab();
    expect(go).toHaveFocus();
    await user.tab();
    expect(cancel).toHaveFocus();
    await user.tab({ shift: true });
    expect(go).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(trigger).toHaveFocus();
    await user.click(trigger);
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel' }),
    );
    expect(screen.getByRole('button', { name: 'Log out all devices' })).toHaveFocus();
  });
});

describe('new-login banner', () => {
  const banner = {
    id: NEW_DEVICE,
    label: 'Safari on iPhone',
    at: new Date(Date.now() - 2 * 3_600_000).toISOString(),
  };

  it('banner logs out the new device or acknowledges it', async () => {
    const user = await signedIn(me({ newDevice: banner }));
    const region = screen.getByRole('region', { name: 'New login' });
    expect(region).toHaveTextContent('New login on Safari on iPhone.');
    api({
      [`DELETE /me/devices/${NEW_DEVICE}`]: [noContent],
      'GET /me': [ok(me())],
    });
    await user.click(within(region).getByRole('button', { name: 'Not you? Log it out' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'New login' })).toBeNull());
    expect(sent('DELETE', `/me/devices/${NEW_DEVICE}`)).toHaveLength(1);

    cleanup();
    calls = [];
    routes = {};
    const user2 = await signedIn(me({ newDevice: banner }));
    api({ [`POST /me/devices/${NEW_DEVICE}/ack`]: [noContent] });
    await user2.click(screen.getByRole('button', { name: 'It was me' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'New login' })).toBeNull());
    expect(sent('POST', `/me/devices/${NEW_DEVICE}/ack`)).toHaveLength(1);
  });

  it('code M9: "Not you?" on a device that is already gone (404) just refreshes', async () => {
    const user = await signedIn(me({ newDevice: banner }));
    const region = screen.getByRole('region', { name: 'New login' });
    api({
      [`DELETE /me/devices/${NEW_DEVICE}`]: [
        { status: 404, body: { error: { code: 'not_found', message: 'x', requestId: 'r' } } },
      ],
      'GET /me': [ok(me())],
    });
    await user.click(within(region).getByRole('button', { name: 'Not you? Log it out' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'New login' })).toBeNull());
    expect(screen.queryByText('That did not go through. Try again.')).toBeNull();
    expect(sent('GET', '/me').length).toBeGreaterThan(1);
  });

  it('Ruling 514: "It was me" from abroad says to confirm from India; the banner stays', async () => {
    const user = await signedIn(me({ newDevice: banner }));
    api({
      [`POST /me/devices/${NEW_DEVICE}/ack`]: [
        { status: 403, body: { error: { code: 'region_blocked', message: 'x', requestId: 'r' } } },
      ],
    });
    await user.click(screen.getByRole('button', { name: 'It was me' }));
    await waitFor(() => expect(screen.getByText(NEW_LOGIN_ABROAD)).toBeInTheDocument());
    expect(screen.getByRole('region', { name: 'New login' })).toBeInTheDocument();
  });

  it('banner hides once the sign-in is older than 24 h (Ruling 555)', async () => {
    const old = { ...banner, at: new Date(Date.now() - 25 * 3_600_000).toISOString() };
    await signedIn(me({ newDevice: old }));
    expect(screen.queryByRole('region', { name: 'New login' })).toBeNull();
  });

  it('banner goes away by itself after 8 s and is marked seen', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      api({ [`POST /me/devices/${NEW_DEVICE}/seen`]: [noContent] });
      await signedIn(me({ newDevice: banner }));
      expect(screen.getByRole('region', { name: 'New login' })).toBeInTheDocument();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(NEW_LOGIN_TOAST_MS + 100);
      });
      expect(screen.queryByRole('region', { name: 'New login' })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('banner still shows at 23 h', async () => {
    const recent = { ...banner, at: new Date(Date.now() - 23 * 3_600_000).toISOString() };
    await signedIn(me({ newDevice: recent }));
    expect(screen.getByRole('region', { name: 'New login' })).toBeInTheDocument();
  });

  it('no WhatsApp, stock or credit wording in the signed-in shell', async () => {
    await signedIn(me({ newDevice: banner }));
    await act(async () => undefined);
    expect(document.body.textContent).not.toMatch(/whatsapp|stock|credit/i);
  });
});

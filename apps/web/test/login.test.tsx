// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  ANTI_ENUM_COPY,
  formatResendTimer,
  NEVER_ASK_COPY,
  wrongCodeMessage,
} from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LoginPage } from '../src/login/LoginPage';
import '../src/styles/tokens.css';
import '../src/styles/base.css';
import '../src/login/login.css';

vi.mock('../src/login/turnstile', () => ({ getTurnstileToken: () => Promise.resolve('tok-1') }));

const FIRM = { id: '0b8f2a9e-3c1d-4e5f-8a7b-1c2d3e4f5a6b', name: 'Shree Traders' };

type Reply = { status: number; body?: unknown } | (() => Promise<never>);
interface Call {
  url: string;
  method: string;
  body: unknown;
}
let calls: Call[] = [];
let routes: Record<string, Reply[]> = {};

const ok = (body: unknown, status = 200): Reply => ({ status, body });
const err = (status: number, code: string, details?: Record<string, number>): Reply => ({
  status,
  body: { error: { code, message: code, requestId: 'r-1', ...(details && { details }) } },
});
const ACCEPTED = ok({ resendAfterSeconds: 60, codeLength: 8 }, 202);

/** Each call to a path takes the next queued reply; the last one repeats. */
function api(r: Record<string, Reply[]>) {
  routes = r;
}

function installFetch() {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const path = url.replace(/^\/v1/, '');
      calls.push({
        url: path,
        method: init.method ?? 'GET',
        body: init.body ? JSON.parse(String(init.body)) : undefined,
      });
      const q = routes[path];
      if (!q || q.length === 0) return new Response('', { status: 404 });
      const reply = q.length > 1 ? (q.shift() as Reply) : (q[0] as Reply);
      if (typeof reply === 'function') return reply();
      return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
        status: reply.status,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
}

function stubMatchMedia(reduce: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((q: string) => ({
      matches: reduce && q.includes('prefers-reduced-motion: reduce'),
      media: q,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      onchange: null,
      dispatchEvent: () => false,
    })),
  );
}

const posts = (path: string) => calls.filter((c) => c.method === 'POST' && c.url === path);

beforeEach(() => {
  installFetch();
  stubMatchMedia(false);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const mobileInput = () => screen.getByLabelText('Mobile number');
const getCode = () => screen.getByRole('button', { name: 'Get code' });
const codeInput = () => screen.getByRole('textbox', { name: 'Enter the 8-digit code' });
const cells = () =>
  Array.from(document.querySelectorAll('.otp .c')).map((c) => c.textContent ?? '');

async function toCodeStep(user = userEvent.setup()) {
  api({ '/auth/otp/request': [ACCEPTED] });
  render(<LoginPage onDone={() => undefined} />);
  await user.type(mobileInput(), '9825000000');
  await user.click(getCode());
  await screen.findByRole('heading', { name: 'Enter the 8-digit code' });
  return user;
}

describe('phone step', () => {
  it('continue works at exactly 10 digits and shows a spinner while waiting', async () => {
    const user = userEvent.setup();
    let release: () => void = () => undefined;
    api({
      '/auth/otp/request': [
        () =>
          new Promise<never>((resolve) => {
            release = () =>
              resolve(
                new Response(JSON.stringify({ resendAfterSeconds: 60, codeLength: 8 }), {
                  status: 202,
                }) as never,
              );
          }),
      ],
    });
    render(<LoginPage onDone={() => undefined} />);
    // Design change 1: the button is always enabled and the number is checked on tap.
    await user.type(mobileInput(), '982500000');
    expect(getCode()).toBeEnabled();
    await user.click(getCode());
    expect(posts('/auth/otp/request')).toHaveLength(0);
    expect(screen.getByText('Enter all 10 digits of your mobile number.')).toBeInTheDocument();
    expect(mobileInput()).toHaveAttribute('aria-invalid', 'true');
    // The 10th digit: Enter submits, the button shows the spinner and ignores repeat taps.
    await user.type(mobileInput(), '0{Enter}');
    await waitFor(() => expect(posts('/auth/otp/request')).toHaveLength(1));
    expect(getCode()).toHaveAttribute('aria-busy', 'true');
    expect(getCode().querySelector('.spin')).not.toBeNull();
    await user.click(getCode());
    await user.click(getCode());
    expect(posts('/auth/otp/request')).toHaveLength(1);
    expect(posts('/auth/otp/request')[0]?.body).toEqual({
      mobile: '9825000000',
      turnstileToken: 'tok-1',
      client: 'web',
    });
    await act(async () => release());
    await screen.findByRole('heading', { name: 'Enter the 8-digit code' });
  });

  it('pasting a formatted mobile normalises it', async () => {
    const user = userEvent.setup();
    render(<LoginPage onDone={() => undefined} />);
    mobileInput().focus();
    await user.paste('+91 98250-00000');
    expect(mobileInput()).toHaveValue('98250 00000');
    await user.clear(mobileInput());
    await user.paste('098250 00000');
    expect(mobileInput()).toHaveValue('98250 00000');
  });

  it('rate limited and paused show a message and keep the user on the step', async () => {
    const user = userEvent.setup();
    api({
      '/auth/otp/request': [
        err(429, 'rate_limited', { retryAfterSeconds: 120 }),
        err(503, 'login_paused', { retryAfterSeconds: 900 }),
        err(429, 'login_locked', { retryAfterSeconds: 60 }),
        err(403, 'region_blocked'),
      ],
    });
    render(<LoginPage onDone={() => undefined} />);
    await user.type(mobileInput(), '9825000000');
    const expectHint = async (text: string) => {
      await user.click(getCode());
      expect(await screen.findByText(text)).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Welcome, partner' })).toBeInTheDocument();
      expect(getCode()).not.toHaveAttribute('aria-busy', 'true');
    };
    await expectHint('Too many requests from this connection. Try again in 2 minutes.');
    await expectHint('Sign-in is paused for now. Try again in 15 minutes.');
    await expectHint(
      'Too many tries, so sign-in is paused for this number. Try again in 1 minute.',
    );
    await expectHint('Sign-in to the partner portal works only from India.');
  });

  it('no stock wording in the login page', async () => {
    await toCodeStep();
    expect(document.body.textContent).not.toMatch(/stock/i);
    cleanup();
    render(<LoginPage onDone={() => undefined} />);
    expect(document.body.textContent).not.toMatch(/stock/i);
  });
});

describe('code step', () => {
  it('shows the anti-enumeration copy with the masked number, and the never-ask copy', async () => {
    await toCodeStep();
    expect(document.querySelector('.step-code .lede')?.textContent).toContain(
      `${ANTI_ENUM_COPY} to +91 98250 ••••0.`,
    );
    expect(screen.getByText(NEVER_ASK_COPY, { exact: false })).toBeInTheDocument();
    expect(codeInput()).toHaveAttribute('autocomplete', 'one-time-code');
    expect(codeInput()).toHaveAttribute('inputmode', 'numeric');
    expect(cells()).toHaveLength(8);
  });

  it('pasting a code fills all 8 boxes and submits once', async () => {
    const user = await toCodeStep();
    api({ '/auth/otp/verify': [ok({ next: 'done', firm: FIRM })] });
    // Paste anywhere on the page, not only into the field.
    fireEvent.paste(document.body, {
      clipboardData: { getData: () => 'Your GroNext code is 1234-5678' },
    });
    expect(cells()).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
    await waitFor(() => expect(posts('/auth/otp/verify')).toHaveLength(1));
    expect(posts('/auth/otp/verify')[0]?.body).toEqual({
      mobile: '9825000000',
      code: '12345678',
      client: 'web',
    });
    await screen.findByRole('heading', { name: 'You are signed in' });
    await user.click(document.body);
    expect(posts('/auth/otp/verify')).toHaveLength(1);
  });

  it('typing the 8th digit submits', async () => {
    const user = await toCodeStep();
    api({ '/auth/otp/verify': [ok({ next: 'done', firm: FIRM })] });
    await user.type(codeInput(), '1234567');
    expect(posts('/auth/otp/verify')).toHaveLength(0);
    await user.type(codeInput(), '8');
    await waitFor(() => expect(posts('/auth/otp/verify')).toHaveLength(1));
  });

  it('wrong code shakes, shows tries left and clears', async () => {
    const user = await toCodeStep();
    api({ '/auth/otp/verify': [err(401, 'otp_wrong', { triesLeft: 2 })] });
    await user.type(codeInput(), '11112222');
    const msg = await screen.findByText(wrongCodeMessage(2));
    expect(msg.closest('[aria-live="polite"]')).not.toBeNull();
    expect(msg).toHaveClass('bad');
    expect(document.querySelector('.otp')).toHaveClass('shake');
    expect(codeInput()).toHaveValue('');
    expect(cells().join('')).toBe('');
    expect(codeInput()).toHaveFocus();
  });

  it('0 tries shows the resend message', async () => {
    const user = await toCodeStep();
    api({ '/auth/otp/verify': [err(401, 'otp_wrong', { triesLeft: 0 })] });
    await user.type(codeInput(), '11112222');
    expect(await screen.findByText(wrongCodeMessage(0))).toBeInTheDocument();
    expect(codeInput()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Send a new code' })).toBeEnabled();
  });

  it('resend timer starts at 1:00', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await toCodeStep(userEvent.setup({ advanceTimers: vi.advanceTimersByTime }));
    expect(screen.getByRole('button', { name: formatResendTimer(60) })).toBeDisabled();
    expect(formatResendTimer(60)).toBe('Resend in 1:00');
    await act(async () => vi.advanceTimersByTime(1000));
    expect(screen.getByRole('button', { name: formatResendTimer(59) })).toBeDisabled();
    await act(async () => vi.advanceTimersByTime(59_000));
    expect(screen.getByRole('button', { name: 'Resend code' })).toBeEnabled();
    // The code did not come: help for a number that may not be registered (anti-enumeration:
    // the portal never says whether a number is registered).
    expect(screen.getByText(/may not be registered with GroNext/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Call sales team' })).toHaveAttribute(
      'href',
      'tel:+910000000000',
    );
  });

  it('401 from verify never stores anything client-side', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const cookie = vi.spyOn(document, 'cookie', 'set');
    const user = await toCodeStep();
    api({ '/auth/otp/verify': [err(401, 'otp_wrong', { triesLeft: 2 })] });
    await user.type(codeInput(), '11112222');
    await screen.findByText(wrongCodeMessage(2));
    expect(setItem).not.toHaveBeenCalled();
    expect(cookie).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });
});

describe('after the code', () => {
  it('privacy then firm choice, then done opens the app', async () => {
    const onDone = vi.fn();
    const user = userEvent.setup();
    api({ '/auth/otp/request': [ACCEPTED] });
    render(<LoginPage onDone={onDone} />);
    await user.type(mobileInput(), '9825000000');
    await user.click(getCode());
    await screen.findByRole('heading', { name: 'Enter the 8-digit code' });
    const firms = [FIRM, { id: '1c9f3b0e-4d2e-4f60-9b8c-2d3e4f5a6b7c', name: 'Shree Agencies' }];
    api({
      '/auth/otp/verify': [
        ok({
          next: 'privacy',
          privacy: {
            version: 'pilot-1',
            en: 'We hold your name.',
            gu: '',
            hi: '',
            dataContact: '',
          },
        }),
      ],
      '/auth/complete': [ok({ next: 'pick_firm', firms }), ok({ next: 'done', firm: FIRM })],
    });
    await user.type(codeInput(), '12345678');
    await user.click(await screen.findByRole('button', { name: 'Accept and continue' }));
    expect(posts('/auth/complete')[0]?.body).toEqual({ acceptPrivacyVersion: 'pilot-1' });
    await user.click(await screen.findByRole('radio', { name: 'Shree Traders' }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(posts('/auth/complete')[1]?.body).toEqual({
      acceptPrivacyVersion: 'pilot-1',
      firmId: FIRM.id,
    });
    await screen.findByRole('heading', { name: 'You are signed in' });
    expect(screen.getByText(/Shree Traders/)).toBeInTheDocument();
    expect(document.querySelector('.tick path')).not.toBeNull();
    await waitFor(() => expect(onDone).toHaveBeenCalledWith({ firm: FIRM }), { timeout: 3000 });
  });
});

describe('layout and motion', () => {
  it('reduced motion removes animations', async () => {
    // Without the preference the entrance runs (proves the stylesheet is applied here).
    render(<LoginPage onDone={() => undefined} />);
    expect(document.querySelector('.login')).not.toHaveClass('reduced-motion');
    expect(getComputedStyle(document.querySelector('.step') as Element).animationName).toBe(
      'step-in',
    );
    cleanup();
    stubMatchMedia(true);
    await toCodeStep();
    const root = document.querySelector('.login');
    expect(root).toHaveClass('reduced-motion');
    // A wrong code would shake; with reduced motion it does not.
    api({ '/auth/otp/verify': [err(401, 'otp_wrong', { triesLeft: 2 })] });
    await userEvent.setup().type(codeInput(), '11112222');
    await screen.findByText(wrongCodeMessage(2));
    expect(document.querySelector('.otp')).toHaveClass('shake');
    const otp = document.querySelector('.otp') as Element;
    const banner = document.querySelector('.banner') as Element | null;
    expect(getComputedStyle(otp).animationName).toBe('none');
    if (banner) expect(getComputedStyle(banner).animationName).toBe('none');
    cleanup();
    render(<LoginPage onDone={() => undefined} />);
    const b = document.querySelector('.banner') as Element;
    expect(getComputedStyle(b).animationName).toBe('none');
    expect(getComputedStyle(document.querySelector('.step') as Element).animationName).toBe('none');
  });

  it('the banner uses the server slides, or the bundled set when the fetch fails', async () => {
    api({
      '/public/login-slides': [
        ok({
          slides: [
            { image: '/slides/b.webp', alt: 'Second', order: 2 },
            { image: '/slides/a.webp', alt: 'First', order: 1 },
            { image: 'javascript:alert(1)', alt: 'Bad', order: 3 },
          ],
        }),
      ],
    });
    render(<LoginPage onDone={() => undefined} />);
    await waitFor(() =>
      expect(
        screen.getAllByRole('img', { name: /First|Second/ }).map((i) => i.getAttribute('alt')),
      ).toEqual(['First', 'Second']),
    );
    expect(screen.queryByRole('img', { name: 'Bad' })).toBeNull();
    cleanup();
    api({});
    render(<LoginPage onDone={() => undefined} />);
    expect(
      await screen.findAllByRole('img', { name: /in one cart|offers|launches|order|track/i }),
    ).toHaveLength(5);
  });

  it('no WhatsApp buttons, links or icons; Help is a plain call link', async () => {
    render(<LoginPage onDone={() => undefined} />);
    const check = () => {
      expect(document.querySelector('a[href*="wa.me"], a[href*="whatsapp"], .ic-wa')).toBeNull();
      // Hidden ones too: the phone bar and the desktop footer are switched by media queries.
      for (const el of screen.queryAllByRole('button', { hidden: true }))
        expect(el.textContent).not.toMatch(/whatsapp/i);
      for (const el of screen.queryAllByRole('link', { hidden: true }))
        expect(el.textContent).not.toMatch(/whatsapp/i);
    };
    check();
    const helps = screen.getAllByRole('link', { name: 'Help', hidden: true });
    expect(helps).toHaveLength(2);
    for (const help of helps) expect(help).toHaveAttribute('href', 'tel:+910000000000');
    cleanup();
    await toCodeStep();
    check();
  });
});

// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  formatResendTimer,
  NEVER_ASK_COPY,
  OTP_TTL_SECONDS,
  wrongCodeMessage,
} from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LoginPage } from '../src/login/LoginPage';
import '../src/styles/tokens.css';
import '../src/styles/base.css';
import '../src/login/login.css';

const turnstile = vi.hoisted(() => ({
  token: vi.fn<(slot: HTMLElement) => Promise<string>>(),
}));
vi.mock('../src/login/turnstile', () => ({
  getTurnstileToken: (slot: HTMLElement) => turnstile.token(slot),
}));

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

function stubMatchMedia(reduce: boolean, coarse = false) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((q: string) => ({
      matches:
        (reduce && q.includes('prefers-reduced-motion: reduce')) ||
        (coarse && q.includes('pointer: coarse')),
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
  turnstile.token.mockReset();
  turnstile.token.mockResolvedValue('tok-1');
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

/** The locked wait screen (Ruling 391): copy, live countdown, Call GroNext, no hint line. */
async function expectLocked(countdown?: string) {
  expect(await screen.findByRole('heading', { name: 'Number locked' })).toBeInTheDocument();
  expect(document.querySelector('.step-locked .lede')?.textContent).toBe(
    'Too many wrong tries, so this number is locked for a short while. Wait, or call GroNext to unlock it now.',
  );
  expect(document.body.textContent).not.toMatch(/24\s*hours/);
  if (countdown !== undefined)
    expect(document.querySelector('.step-locked .countdown')?.textContent).toBe(countdown);
  expect(screen.getByRole('link', { name: 'Call GroNext' }).getAttribute('href')).toMatch(
    /^tel:\+91\d{10}$/,
  );
  expect(screen.queryByRole('heading', { name: 'Sign in' })).toBeNull();
}
/** Text a sighted user sees: screen-reader-only text left out. */
function visibleText(el: Element | null): string {
  if (el === null) return '';
  const copy = el.cloneNode(true) as Element;
  copy.querySelectorAll('.sr-only').forEach((n) => n.remove());
  return copy.textContent ?? '';
}
const EXPIRED = 'This code has expired. Send a new code to continue.';
const NO_CODE_YET = 'No code yet? You can resend the code or call our sales team.';
/** The one polite region that speaks when the resend timer ends (design I5). */
const timerNews = () => document.querySelector('.step-code .timer-news');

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

  it('design M4: a server hint marks the field invalid, not only red', async () => {
    const user = userEvent.setup();
    api({ '/auth/otp/request': [err(403, 'region_blocked')] });
    render(<LoginPage onDone={() => undefined} />);
    await user.type(mobileInput(), '9825000000');
    expect(mobileInput()).toHaveAttribute('aria-invalid', 'false');
    await user.click(getCode());
    await screen.findByText('Sign-in to the partner portal works only from India.');
    expect(mobileInput()).toHaveAttribute('aria-invalid', 'true');
  });

  it('a short rate limit is a hint; region blocked too; both keep the user on the step', async () => {
    const user = userEvent.setup();
    api({
      '/auth/otp/request': [
        err(429, 'rate_limited', { retryAfterSeconds: 45 }),
        err(403, 'region_blocked'),
      ],
    });
    render(<LoginPage onDone={() => undefined} />);
    await user.type(mobileInput(), '9825000000');
    const expectHint = async (text: string) => {
      await user.click(getCode());
      expect(await screen.findByText(text)).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
      expect(getCode()).not.toHaveAttribute('aria-busy', 'true');
    };
    await expectHint('Too many code requests for now. Try again in 45 seconds.');
    await expectHint('Sign-in to the partner portal works only from India.');
  });

  it('Ruling 391: a longer limit and a pause open a wait screen with a live countdown', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    api({
      '/auth/otp/request': [
        err(429, 'rate_limited', { retryAfterSeconds: 12 * 60 }),
        err(503, 'login_paused', { retryAfterSeconds: 61 }),
      ],
    });
    render(<LoginPage onDone={() => undefined} />);
    await user.type(mobileInput(), '9825000000');
    await user.click(getCode());
    expect(await screen.findByRole('heading', { name: 'Too many codes' })).toBeInTheDocument();
    const line = () => document.querySelector('.step-locked .countdown')?.textContent;
    expect(line()).toBe('Try again in 12 min');
    expect(document.querySelector('.step-locked .countdown')).toHaveAttribute(
      'aria-live',
      'polite',
    );
    expect(screen.getByRole('link', { name: 'Call GroNext' })).toHaveAttribute(
      'href',
      'tel:+910000000000',
    );
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(line()).toBe('Try again in 11 min');
    await act(async () => vi.advanceTimersByTime(11 * 60_000));
    expect(line()).toBe('You can try again now.');
    // Over: "Try again" goes back to the number, kept.
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Welcome, partner' })).toBeInTheDocument();
    expect(mobileInput()).toHaveValue('98250 00000');

    await user.click(getCode());
    expect(await screen.findByRole('heading', { name: 'Sign-in paused' })).toBeInTheDocument();
    expect(line()).toBe('Try again in 2 min');
    await act(async () => vi.advanceTimersByTime(2_000));
    expect(line()).toBe('Try again in 59 sec');
    expect(document.body.textContent).not.toMatch(/24\s*hours/);
  });

  it('the security check renders in the form, and a check that never finishes stops the spinner', async () => {
    const user = userEvent.setup();
    turnstile.token.mockRejectedValue(new Error('turnstile timeout'));
    render(<LoginPage onDone={() => undefined} />);
    await user.type(mobileInput(), '9825000000');
    await user.click(getCode());
    expect(
      await screen.findByText('The security check did not finish. Try again.'),
    ).toBeInTheDocument();
    expect(getCode()).not.toHaveAttribute('aria-busy', 'true');
    const slot = turnstile.token.mock.calls[0]?.[0];
    expect(slot).toHaveClass('ts-slot');
    expect(slot?.closest('form')).toContainElement(getCode());
    expect(posts('/auth/otp/request')).toHaveLength(0);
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
  it('says where the code went (masked number) and shows the never-ask line', async () => {
    await toCodeStep();
    expect(visibleText(document.querySelector('.step-code .sent'))).toBe(
      'Sent on WhatsApp to +91 98250 ••••0.',
    );
    // Design M3: the dots are hidden from screen readers, which hear "ending in 0".
    const sent = document.querySelector('.step-code .sent');
    expect(sent?.querySelector('[aria-hidden="true"]')?.textContent).toBe('+91 98250 ••••0');
    expect(sent?.querySelector('.sr-only')?.textContent).toBe('+91 98250, ending in 0');
    expect(screen.getByText(NEVER_ASK_COPY)).toBeInTheDocument();
    expect(NEVER_ASK_COPY).toBe('GroNext will never ask for this code on a call.');
    expect(codeInput()).toHaveAttribute('autocomplete', 'one-time-code');
    expect(codeInput()).toHaveAttribute('inputmode', 'numeric');
    expect(cells()).toHaveLength(8);
  });

  it('Ruling 57: a locked number gets the "Number locked" screen from Get code', async () => {
    const user = userEvent.setup();
    api({ '/auth/otp/request': [err(429, 'login_locked', { retryAfterSeconds: 900 })] });
    render(<LoginPage onDone={() => undefined} />);
    await user.type(mobileInput(), '9825000000');
    await user.click(getCode());
    await expectLocked('Try again in 15 min');
    // "Use another number": back to an empty number step.
    await user.click(screen.getByRole('button', { name: 'Use another number' }));
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(mobileInput()).toHaveValue('');
  });

  it('a locked answer to a code also shows "Number locked"', async () => {
    const user = await toCodeStep();
    api({ '/auth/otp/verify': [err(429, 'login_locked', { retryAfterSeconds: 3600 })] });
    await user.type(codeInput(), '12345678');
    await expectLocked('Try again in 1 h');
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
    const done = await screen.findByRole('heading', { name: 'You are signed in' });
    await waitFor(() => expect(done).toHaveFocus()); // design I1
    await user.click(document.body);
    expect(posts('/auth/otp/verify')).toHaveLength(1);
  });

  it('the back chevron and the Change number link both go back with the number kept', async () => {
    const user = await toCodeStep();
    // The bar shows on phones only (jsdom lays out at 1024px), so count hidden ones too.
    const both = screen.getAllByRole('button', { name: 'Change number', hidden: true });
    expect(both).toHaveLength(2);
    expect(both[0]?.closest('.bar')).not.toBeNull();
    await user.click(both[0] as HTMLElement);
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(mobileInput()).toHaveValue('98250 00000');
    expect(document.querySelector('.bar')).toBeNull();
    await user.click(getCode());
    await screen.findByRole('heading', { name: 'Enter the 8-digit code' });
    await user.click(screen.getByText('Change number', { selector: '.card button' }));
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('back from the chat app: "Paste 1234 5678" takes the Sign in button\'s place', async () => {
    stubMatchMedia(false, true);
    // jsdom reports the page as hidden; the browser does not once they are back.
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    const user = await toCodeStep();
    // After setup: user-event installs its own clipboard on navigator.
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { readText: () => Promise.resolve('Code: 1234 5678') },
    });
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeDisabled();
    api({ '/auth/otp/verify': [ok({ next: 'done', firm: FIRM })] });
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    const paste = await screen.findByRole('button', { name: 'Paste code 1 2 3 4 5 6 7 8' });
    expect(paste).toHaveTextContent('Paste 1234 5678');
    expect(paste).toHaveClass('primary');
    expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();
    await user.click(paste);
    await waitFor(() => expect(posts('/auth/otp/verify')).toHaveLength(1));
    expect(posts('/auth/otp/verify')[0]?.body).toMatchObject({ code: '12345678' });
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

  it('code I1: codes used up inside the minute: "Send a new code" waits for the timer', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = await toCodeStep(userEvent.setup({ advanceTimers: vi.advanceTimersByTime }));
    api({
      '/auth/otp/verify': [err(401, 'otp_wrong', { triesLeft: 0 })],
      '/auth/otp/request': [ACCEPTED],
    });
    await user.type(codeInput(), '11112222');
    expect(await screen.findByText(wrongCodeMessage(0))).toBeInTheDocument();
    expect(codeInput()).toBeDisabled();
    // The server holds one code a minute per number: the button says how long, and waits.
    const waiting = screen.getByRole('button', { name: /^Send a new code in [01]:\d\d$/ });
    expect(waiting).toBeDisabled();
    await act(async () => vi.advanceTimersByTime(60_000));
    const now = screen.getByRole('button', { name: 'Send a new code' });
    expect(now).toBeEnabled();
    await user.click(now);
    expect(await screen.findByText('New code sent.')).toBeInTheDocument();
    expect(codeInput()).toBeEnabled();
    expect(posts('/auth/otp/request')).toHaveLength(2);
  });

  it('code I2: a resend that works brings back the boxes, restarts the timer and says so', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = await toCodeStep(userEvent.setup({ advanceTimers: vi.advanceTimersByTime }));
    await user.type(codeInput(), '1234');
    await act(async () => vi.advanceTimersByTime(60_000));
    api({ '/auth/otp/request': [ACCEPTED] });
    await user.click(screen.getByRole('button', { name: 'Resend code' }));
    expect(await screen.findByText('New code sent.')).toBeInTheDocument();
    expect(posts('/auth/otp/request')).toHaveLength(2);
    expect(codeInput()).toHaveValue('');
    expect(codeInput()).toHaveFocus();
    expect(screen.getByRole('button', { name: formatResendTimer(60) })).toBeDisabled();
    expect(screen.queryByText(/may not be registered with GroNext/)).toBeNull();
    // The expiry restarted too: 4 more minutes do not expire the new code.
    await act(async () => vi.advanceTimersByTime(4 * 60_000));
    expect(screen.queryByText(EXPIRED)).toBeNull();
  });

  it('code I2: the code expires after 5 minutes; the boxes close and a new code is offered', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await toCodeStep(userEvent.setup({ advanceTimers: vi.advanceTimersByTime }));
    await act(async () => vi.advanceTimersByTime(OTP_TTL_SECONDS * 1000 - 1000));
    expect(screen.queryByText(EXPIRED)).toBeNull();
    await act(async () => vi.advanceTimersByTime(1000));
    expect(screen.getByText(EXPIRED)).toBeInTheDocument();
    expect(codeInput()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Send a new code' })).toBeEnabled();
  });

  it('code I2: otp_expired from the server closes the boxes the same way', async () => {
    const user = await toCodeStep();
    api({ '/auth/otp/verify': [err(401, 'otp_expired')] });
    await user.type(codeInput(), '11112222');
    expect(await screen.findByText(EXPIRED)).toBeInTheDocument();
    expect(codeInput()).toBeDisabled();
  });

  it('code I2: a rate-limited resend says when to try again and keeps the step', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = await toCodeStep(userEvent.setup({ advanceTimers: vi.advanceTimersByTime }));
    await act(async () => vi.advanceTimersByTime(60_000));
    api({ '/auth/otp/request': [err(429, 'rate_limited', { retryAfterSeconds: 7200 })] });
    await user.click(screen.getByRole('button', { name: 'Resend code' }));
    expect(
      await screen.findByText('Too many code requests for now. Try again in 2 hours.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Enter the 8-digit code' })).toBeInTheDocument();
    expect(codeInput()).toBeEnabled();
  });

  it('code M1: the timers follow the clock, not the ticks (a phone pauses timers)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await toCodeStep(userEvent.setup({ advanceTimers: vi.advanceTimersByTime }));
    // 30 s in WhatsApp with this tab's timers paused, then one tick.
    vi.setSystemTime(Date.now() + 30_000);
    await act(async () => vi.advanceTimersByTime(1000));
    expect(screen.getByRole('button', { name: formatResendTimer(29) })).toBeDisabled();
    vi.setSystemTime(Date.now() + OTP_TTL_SECONDS * 1000);
    await act(async () => vi.advanceTimersByTime(1000));
    expect(screen.getByText(EXPIRED)).toBeInTheDocument();
  });

  it('design M3: a screen reader hears how many digits are in', async () => {
    const user = await toCodeStep();
    await user.type(codeInput(), '1234');
    const ids = (codeInput().getAttribute('aria-describedby') ?? '').split(' ');
    const said = ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
    expect(said).toContain('4 of 8 digits');
  });

  it('design M4: the same message twice is spoken twice (a new node each time)', async () => {
    const user = await toCodeStep();
    api({ '/auth/otp/verify': [err(500, 'internal_error')] });
    await user.type(codeInput(), '11112222');
    const first = await screen.findByText('Something went wrong on our side. Try again.');
    await user.type(codeInput(), '11112222');
    await waitFor(() => expect(posts('/auth/otp/verify')).toHaveLength(2));
    const second = await screen.findByText('Something went wrong on our side. Try again.');
    expect(second).not.toBe(first);
  });

  it('resend timer starts at 1:00', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await toCodeStep(userEvent.setup({ advanceTimers: vi.advanceTimersByTime }));
    expect(screen.getByRole('button', { name: formatResendTimer(60) })).toBeDisabled();
    expect(formatResendTimer(60)).toBe('Resend code in 1:00');
    await act(async () => vi.advanceTimersByTime(1000));
    expect(screen.getByRole('button', { name: formatResendTimer(59) })).toBeDisabled();
    expect(timerNews()?.textContent).toBe('');
    await act(async () => vi.advanceTimersByTime(59_000));
    expect(screen.getByRole('button', { name: 'Resend code' })).toBeEnabled();
    // Design I5: the end of the timer is spoken once.
    expect(timerNews()).toHaveAttribute('aria-live', 'polite');
    expect(timerNews()?.textContent).toBe(NO_CODE_YET);
    // The code did not come: help for a number that may not be registered (anti-enumeration:
    // the portal never says whether a number is registered).
    expect(screen.getByText(/may not be registered with GroNext/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Call sales team' })).toHaveAttribute(
      'href',
      'tel:+910000000000',
    );
  });

  it('resend runs the security check in the code form too', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await toCodeStep(userEvent.setup({ advanceTimers: vi.advanceTimersByTime }));
    await act(async () => vi.advanceTimersByTime(60_000));
    turnstile.token.mockRejectedValueOnce(new Error('turnstile timeout'));
    fireEvent.click(screen.getByRole('button', { name: 'Resend code' }));
    expect(
      await screen.findByText('The security check did not finish. Try again.'),
    ).toBeInTheDocument();
    const slot = turnstile.token.mock.calls.at(-1)?.[0];
    expect(slot).toHaveClass('ts-slot');
    expect(slot?.closest('.step-code')).not.toBeNull();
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
  it('code I2: login_ticket_missing on complete goes back to the number, with the reason', async () => {
    const user = await toCodeStep();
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
      '/auth/complete': [err(401, 'login_ticket_missing')],
    });
    await user.type(codeInput(), '12345678');
    // Design I1: the new step's title takes focus.
    const title = await screen.findByRole('heading', { name: 'Before you start' });
    await waitFor(() => expect(title).toHaveFocus());
    await user.click(screen.getByRole('button', { name: 'I agree' }));
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(
      screen.getByText('This sign-in has timed out. Enter your number again.'),
    ).toBeInTheDocument();
    expect(mobileInput()).toHaveValue('98250 00000');
    // A fine pointer (a computer): back on the number, the field takes focus.
    await waitFor(() => expect(mobileInput()).toHaveFocus());
  });

  it('design I1: the locked screen takes focus at its title', async () => {
    const user = userEvent.setup();
    api({ '/auth/otp/request': [err(429, 'login_locked', { retryAfterSeconds: 14_400 })] });
    render(<LoginPage onDone={() => undefined} />);
    await user.type(mobileInput(), '9825000000');
    await user.click(getCode());
    await expectLocked('Try again in 4 h');
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Number locked' })).toHaveFocus(),
    );
  });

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
    await user.click(await screen.findByRole('button', { name: 'I agree' }));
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
    expect(getComputedStyle(otp).animationName).toBe('none');
    cleanup();
    render(<LoginPage onDone={() => undefined} />);
    const slide = document.querySelector('.hero .slide.on') as Element;
    expect(getComputedStyle(slide).animationName).toBe('none');
    expect(getComputedStyle(document.querySelector('.sheet') as Element).animationName).toBe(
      'none',
    );
    expect(getComputedStyle(document.querySelector('.step') as Element).animationName).toBe('none');
  });

  it('hero slides (Ruling 392): every 4 s, paused on hover; swipe, dots, keys; logo-row Help', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<LoginPage onDone={() => undefined} />);
    const hero = screen.getByRole('region', { name: 'What you can do on myGroNext', hidden: true });
    expect(hero).toHaveAttribute('aria-roledescription', 'carousel');
    const current = () =>
      screen
        .getAllByRole('button', { name: /^Slide \d of 5$/, hidden: true })
        .findIndex((b) => b.getAttribute('aria-current') === 'true');
    expect(current()).toBe(0);
    // Every dot has a 44 x 44 px hit area; the drawn dot stays small.
    for (const dot of screen.getAllByRole('button', { name: /^Slide \d of 5$/, hidden: true })) {
      expect(getComputedStyle(dot).width).toBe('44px');
      expect(getComputedStyle(dot).height).toBe('44px');
    }
    // It moves on by itself every 4 s, and wraps round after the last.
    expect(hero).toHaveAttribute('data-auto', 'on');
    await act(async () => vi.advanceTimersByTime(4_100));
    expect(current()).toBe(1);
    await act(async () => vi.advanceTimersByTime(4_100));
    expect(current()).toBe(2);
    // The mouse over it pauses it; leaving lets it go on.
    fireEvent.pointerEnter(hero, { pointerType: 'mouse' });
    expect(hero).toHaveAttribute('data-auto', 'off');
    await act(async () => vi.advanceTimersByTime(12_000));
    expect(current()).toBe(2);
    fireEvent.pointerLeave(hero, { pointerType: 'mouse' });
    await act(async () => vi.advanceTimersByTime(4_100));
    expect(current()).toBe(3);
    // Swipe left: the next slide; a short drag does nothing.
    fireEvent.pointerEnter(hero, { pointerType: 'mouse' });
    fireEvent.pointerDown(hero, { clientX: 300, clientY: 100, pointerType: 'touch' });
    fireEvent.pointerMove(hero, { clientX: 180, clientY: 104, pointerType: 'touch' });
    fireEvent.pointerUp(hero, { clientX: 180, clientY: 104, pointerType: 'touch' });
    expect(current()).toBe(4);
    fireEvent.pointerDown(hero, { clientX: 300, clientY: 100, pointerType: 'touch' });
    fireEvent.pointerMove(hero, { clientX: 290, clientY: 100, pointerType: 'touch' });
    fireEvent.pointerUp(hero, { clientX: 290, clientY: 100, pointerType: 'touch' });
    expect(current()).toBe(4);
    fireEvent.click(screen.getByRole('button', { name: 'Slide 2 of 5', hidden: true }));
    expect(current()).toBe(1);
    fireEvent.keyDown(hero, { key: 'ArrowRight' });
    expect(current()).toBe(2);
    // The headline is real text under the picture, not read twice (the picture's alt says it).
    const head = document.querySelector('.hero .slide.on .slide-head');
    expect(head).toHaveTextContent('Find any product in a few taps');
    expect(head).toHaveAttribute('aria-hidden', 'true');
    // A box of the pictures' ratio, so nothing jumps while one loads.
    const img = document.querySelector('.hero .slide.on img');
    expect(img).toHaveAttribute('width', '1080');
    expect(img).toHaveAttribute('height', '900');
    expect(document.querySelector('.hero .slide.on source')).toHaveAttribute('type', 'image/avif');
    // The logo row: the myGroNext lockup and Help, a call link.
    expect(document.querySelector('.top .top-logo')).toHaveAttribute('alt', 'myGroNext');
    expect(document.querySelector('.top .help-link')).toHaveAttribute('href', 'tel:+910000000000');
  });

  it('hero slides: no auto-advance with Reduce Motion (dots still work)', async () => {
    stubMatchMedia(true);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<LoginPage onDone={() => undefined} />);
    const hero = screen.getByRole('region', { name: 'What you can do on myGroNext', hidden: true });
    const current = () =>
      screen
        .getAllByRole('button', { name: /^Slide \d of 5$/, hidden: true })
        .findIndex((b) => b.getAttribute('aria-current') === 'true');
    expect(hero).toHaveAttribute('data-auto', 'off');
    await act(async () => vi.advanceTimersByTime(30_000));
    expect(current()).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Slide 3 of 5', hidden: true }));
    expect(current()).toBe(2);
  });

  it('the hero uses the server slides, or the bundled set when the fetch fails', async () => {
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
    // Slides off screen are visibility:hidden, so read the alts from the markup.
    const alts = () =>
      Array.from(document.querySelectorAll('.hero .slide img')).map((i) => i.getAttribute('alt'));
    await waitFor(() => expect(alts()).toEqual(['First', 'Second']));
    expect(screen.getByRole('img', { name: 'First' })).toBeInTheDocument();
    cleanup();
    api({});
    render(<LoginPage onDone={() => undefined} />);
    await waitFor(() => expect(calls.some((c) => c.url === '/public/login-slides')).toBe(true));
    expect(alts()).toEqual([
      'All your brands in one place',
      'Customer offers, clear and simple',
      'Find any product in a few taps',
      'Your ledger and invoices, anytime',
      'Your GroNext team, one call away',
    ]);
  });

  it('12c M2: a server picture that fails to load shows the bundled slide in its place', async () => {
    api({
      '/public/login-slides': [
        ok({
          slides: [
            { image: 'https://cdn.example.test/s/1.webp', alt: 'First', order: 1 },
            { image: 'https://cdn.example.test/s/2.webp', alt: 'Second', order: 2 },
          ],
        }),
      ],
    });
    render(<LoginPage onDone={() => undefined} />);
    const imgs = () => Array.from(document.querySelectorAll<HTMLImageElement>('.hero .slide img'));
    await waitFor(() => expect(imgs().map((i) => i.alt)).toEqual(['First', 'Second']));
    fireEvent.error(imgs()[1] as HTMLImageElement);
    // Picture and alt come from the bundled slide 2 together, so the alt still matches.
    await waitFor(() =>
      expect(imgs().map((i) => i.alt)).toEqual(['First', 'Customer offers, clear and simple']),
    );
    expect(imgs()[1]?.getAttribute('src')).not.toContain('cdn.example.test');
    expect(imgs()[0]?.getAttribute('src')).toBe('https://cdn.example.test/s/1.webp');
    // Still two slides and two dots.
    expect(document.querySelectorAll('.hero .dots button')).toHaveLength(2);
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
    // Later steps: the white bar has its own Help, and no hero.
    expect(document.querySelector('.bar a[href="tel:+910000000000"]')).toHaveTextContent('Help');
    expect(document.querySelector('.hero')).toBeNull();
  });
});

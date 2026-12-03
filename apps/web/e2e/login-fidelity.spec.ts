/**
 * Task 15: the built sign-in pages against the chosen design (docs/design/login.html,
 * direction F). Both pages are driven to the same states; still shots use reduced motion and
 * wait for fonts; one normal-motion video per width per page. Artefacts go to
 * docs/design/fidelity/<date>/ and are reviewed by hand into verdict.md.
 *
 * The built app runs on `vite preview` with /v1 and Cloudflare mocked here: GET /me is 401
 * (signed out), the slide list fails (bundled slides), the code 11111111 is wrong, any other
 * code signs in to the fixed firm "Shree Traders".
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test, type Browser, type Page, type Route } from '@playwright/test';

const ROOT = resolve(import.meta.dirname, '../../..');
const DATE = process.env['FIDELITY_DATE'] || new Date().toISOString().slice(0, 10);
const OUT = resolve(ROOT, 'docs/design/fidelity', DATE);
const DESIGN = pathToFileURL(resolve(ROOT, 'docs/design/login.html')).href;
mkdirSync(OUT, { recursive: true });

const FIRM = { id: '0b8f2a9e-3c1d-4e5f-8a7b-1c2d3e4f5a6b', name: 'Shree Traders' };
const WRONG = '11111111';
const RIGHT = '12345678';
const MOBILE = '9876543210';

type State =
  | 'phone'
  | 'phone-ready'
  | 'code'
  | 'code-wrong'
  | 'not-registered'
  | 'locked'
  | 'done'
  | 'privacy';
/** The design's own state switch (?state=…) for each state; privacy has no design screen. */
const DESIGN_STATE: Record<State, string | null> = {
  phone: 'phone',
  'phone-ready': 'typed',
  code: 'code',
  'code-wrong': 'wrong',
  'not-registered': 'notreg',
  locked: 'locked',
  done: 'success',
  privacy: null,
};
const WIDTHS = [
  { w: 390, h: 844 },
  { w: 360, h: 780 },
  { w: 1440, h: 900 },
];
const STATES: State[] = [
  'phone',
  'phone-ready',
  'code',
  'code-wrong',
  'not-registered',
  'locked',
  'done',
  'privacy',
];
/** The notch simulation (design ?notch=1: 59px top, 34px bottom, island, home bar) at 390. */
const NOTCH_STATES: State[] = ['phone', 'code', 'done'];
const NOTCH_CSS = `.login{--sa-top:59px!important;--sa-bot:34px!important}
body::before{content:"";position:fixed;left:50%;top:11px;width:124px;height:36px;margin-left:-62px;border-radius:18px;background:#000;z-index:100;pointer-events:none;box-shadow:0 0 0 1px rgba(255,255,255,.08)}
body::after{content:"";position:fixed;left:50%;bottom:8px;width:134px;height:5px;margin-left:-67px;border-radius:3px;background:#000;z-index:100;pointer-events:none}`;

/** The app's web export calls the API cross-origin, so the mock answers CORS too. */
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
};
const json = (route: Route, status: number, body?: unknown) =>
  route.fulfill({
    status,
    headers: CORS,
    contentType: 'application/json',
    body: body === undefined ? '' : JSON.stringify(body),
  });
const err = (code: string, details?: object) => ({
  error: { code, message: code, requestId: 'r', ...(details && { details }) },
});

type Mode = 'done' | 'privacy' | 'locked';
/** What the mocked API answers: privacy after the code, or login_locked (Ruling 57) to Get code. */
const modeOf = (state: State): Mode =>
  state === 'privacy' ? 'privacy' : state === 'locked' ? 'locked' : 'done';

async function mockApi(page: Page, afterCode: Mode) {
  await page.route('https://challenges.cloudflare.com/**', (r) =>
    r.fulfill({
      contentType: 'text/javascript',
      body: "window.turnstile={render:function(el,o){setTimeout(function(){o.callback('t')},30);return 'w'},remove:function(){}}",
    }),
  );
  await page.route('**/v1/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const path = new URL(req.url()).pathname.replace(/^\/v1/, '');
    if (path === '/me') return json(route, 401, err('unauthenticated'));
    if (path === '/public/login-slides') return json(route, 404, err('not_found'));
    if (path === '/auth/otp/request')
      return afterCode === 'locked'
        ? json(route, 429, err('login_locked', { retryAfterSeconds: 86_400 }))
        : json(route, 202, { resendAfterSeconds: 60, codeLength: 8 });
    if (path === '/auth/otp/verify') {
      const body = req.postDataJSON() as { code: string };
      if (body.code === WRONG) return json(route, 401, err('otp_wrong', { triesLeft: 2 }));
      if (afterCode === 'privacy')
        return json(route, 200, {
          next: 'privacy',
          privacy: {
            version: 'pilot-1',
            en: 'We hold your name, mobile number, email, role, and device and login records, and your store’s account data.\n\nWe use them to let you sign in to the partner portal and to show your store’s account.',
            gu: 'અમે તમારું નામ, મોબાઇલ નંબર અને લૉગિન રેકોર્ડ રાખીએ છીએ.',
            hi: 'हम आपका नाम, मोबाइल नंबर और लॉगिन रिकॉर्ड रखते हैं।',
            dataContact: 'privacy@example.com',
          },
        });
      return json(route, 200, { next: 'done', firm: FIRM });
    }
    if (path === '/auth/complete') return json(route, 200, { next: 'done', firm: FIRM });
    return json(route, 404, err('not_found'));
  });
}

const fontsReady = (page: Page) => page.evaluate(() => document.fonts.ready.then(() => true));
const settle = async (page: Page) => {
  await fontsReady(page);
  await page.waitForTimeout(400);
};

/** Drive the built page to `state` the way a partner would. */
async function builtTo(page: Page, state: State) {
  await page.goto('/');
  await page.locator('.step-phone').waitFor();
  if (state === 'phone') return;
  await page.locator('#phone').fill(MOBILE);
  if (state === 'phone-ready') {
    await page.locator('#phone').blur();
    return;
  }
  await page.getByRole('button', { name: 'Get code' }).click();
  if (state === 'locked') return page.getByText('Number locked').waitFor();
  await page.locator('.step-code').waitFor();
  // The API's timer starts at 60, the design's at 59: one tick so both read "0:59".
  await page.clock.fastForward(1000);
  if (state === 'code') return;
  if (state === 'not-registered') {
    await page.clock.fastForward(60_000);
    await page.getByText('No code yet?', { exact: true }).waitFor();
    return;
  }
  await page.locator('#code').fill(state === 'code-wrong' ? WRONG : RIGHT);
  if (state === 'code-wrong') await page.getByText('That code is not right').waitFor();
  else if (state === 'done') await page.getByText('You are signed in').waitFor();
  else await page.getByText('Before you start').waitFor();
}

async function designTo(page: Page, state: State, notch: boolean) {
  const s = DESIGN_STATE[state];
  if (!s) return false;
  // The built code step focuses the code field, as the design does when focus is on; the
  // number states are compared unfocused on both sides.
  const focus = state === 'code' || state === 'code-wrong' ? '1' : '0';
  await page.goto(
    `${DESIGN}?ui=0&focus=${focus}&hold=1&shot=1&state=${s}${notch ? '&notch=1' : ''}`,
  );
  // The design's success state runs its own verify (160 + 520 ms) first.
  if (state === 'done') await page.locator('body[data-state="success"]').waitFor();
  return true;
}

/** Built left, design right, labelled, on one canvas (a plain page; no image library). */
async function sideBySide(
  browser: Browser,
  left: Buffer,
  right: Buffer | null,
  file: string,
  leftLabel = 'built',
) {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  const src = (b: Buffer) => `data:image/png;base64,${b.toString('base64')}`;
  await page.setContent(`<!doctype html><body style="margin:0;background:#888;font:600 16px system-ui">
    <div style="display:flex;gap:24px;padding:16px;align-items:flex-start;width:max-content">
      <figure style="margin:0"><figcaption style="color:#fff;margin-bottom:8px">${leftLabel}</figcaption><img src="${src(left)}"></figure>
      <figure style="margin:0"><figcaption style="color:#fff;margin-bottom:8px">design</figcaption>${
        right
          ? `<img src="${src(right)}">`
          : '<div style="color:#fff;width:300px">No design screen for this state.</div>'
      }</figure></div></body>`);
  await page.waitForLoadState('load');
  await page.locator('div').first().screenshot({ path: file });
  await page.close();
}

async function still(
  browser: Browser,
  size: { w: number; h: number },
  state: State,
  notch: boolean,
) {
  const tag = `${state}-${size.w}${notch ? '-notch' : ''}`;
  const ctx = { viewport: { width: size.w, height: size.h }, reducedMotion: 'reduce' as const };

  const b = await browser.newPage(ctx);
  await b.clock.install();
  await mockApi(b, modeOf(state));
  if (notch)
    await b.addInitScript((css) => {
      document.addEventListener('DOMContentLoaded', () => {
        const s = document.createElement('style');
        s.textContent = css;
        document.head.appendChild(s);
      });
    }, NOTCH_CSS);
  await builtTo(b, state);
  await settle(b);
  const built = await b.screenshot({ path: resolve(OUT, `${tag}-built.png`) });
  await b.close();

  const d = await browser.newPage(ctx);
  await d.clock.install();
  let design: Buffer | null = null;
  if (await designTo(d, state, notch)) {
    await settle(d);
    design = await d.screenshot({ path: resolve(OUT, `${tag}-design.png`) });
  }
  await d.close();
  await sideBySide(browser, built, design, resolve(OUT, `${tag}-side-by-side.png`));
}

/** One normal-motion run per page: number, Get code, a wrong code, the right code. */
async function motion(browser: Browser, size: { w: number; h: number }) {
  const dir = resolve(ROOT, 'apps/web/test-results/video');
  const opts = {
    viewport: { width: size.w, height: size.h },
    reducedMotion: 'no-preference' as const,
    recordVideo: { dir, size: { width: size.w, height: size.h } },
  };

  const bc = await browser.newContext(opts);
  const b = await bc.newPage();
  await mockApi(b, 'done');
  await b.goto('/');
  await b.locator('.step-phone').waitFor();
  await b.waitForTimeout(1200);
  await b.locator('#phone').pressSequentially(MOBILE, { delay: 60 });
  await b.getByRole('button', { name: 'Get code' }).click();
  await b.locator('.step-code').waitFor();
  await b.waitForTimeout(900);
  await b.locator('#code').pressSequentially(WRONG, { delay: 60 });
  await b.getByText('That code is not right').waitFor();
  await b.waitForTimeout(900);
  await b.locator('#code').pressSequentially(RIGHT, { delay: 60 });
  await b.getByText('You are signed in').waitFor();
  await b.waitForTimeout(1300);
  await bc.close();
  await b.video()?.saveAs(resolve(OUT, `motion-${size.w}-built.webm`));

  const dc = await browser.newContext(opts);
  const d = await dc.newPage();
  await d.goto(`${DESIGN}?ui=0&hold=1`);
  await d.waitForTimeout(1200);
  await d.locator('#phone').pressSequentially(MOBILE, { delay: 60 });
  await d.locator('#go').click();
  await d.locator('body[data-step="code"]').waitFor();
  await d.waitForTimeout(900);
  await d.locator('#code').pressSequentially(WRONG, { delay: 60 });
  await d.locator('body[data-state="wrong"]').waitFor();
  await d.waitForTimeout(900);
  await d.locator('#code').pressSequentially(RIGHT, { delay: 60 });
  await d.locator('body[data-state="success"]').waitFor();
  await d.waitForTimeout(1300);
  await dc.close();
  await d.video()?.saveAs(resolve(OUT, `motion-${size.w}-design.webm`));
}

for (const size of WIDTHS) {
  test(`stills at ${size.w}`, async ({ browser }) => {
    for (const state of STATES) await still(browser, size, state, false);
    if (size.w === 390) for (const state of NOTCH_STATES) await still(browser, size, state, true);
  });
}

for (const size of [WIDTHS[0], WIDTHS[2]] as const) {
  test(`motion at ${size.w}`, async ({ browser }) => {
    await motion(browser, size);
  });
}

test('the design file is the binding one', () => {
  // A guard so a stale copy is never compared: the design names direction F's controls.
  const html = readFileSync(resolve(ROOT, 'docs/design/login.html'), 'utf8');
  if (!html.includes('mgnDemo') || !html.includes("DEMO_CODE='12345678'"))
    throw new Error('docs/design/login.html is not the direction F mock');
});

/**
 * Step 4 (mobile): the app's web export (`npx expo export --platform web --dev`, so Turnstile
 * is the dev stub, with API_BASE_URL on a local address the mock answers), served at
 * FIDELITY_MOBILE_URL, shot at 390 in the same states. Skipped when the URL is not given.
 */
const MOBILE_URL = process.env['FIDELITY_MOBILE_URL'];
async function appTo(page: Page, state: State) {
  await page.goto(MOBILE_URL ?? '');
  const phone = page.getByLabel('Mobile number');
  await phone.waitFor();
  if (state === 'phone') return;
  await phone.fill(MOBILE);
  if (state === 'phone-ready') return phone.blur();
  await page.getByRole('button', { name: 'Get code' }).click();
  if (state === 'locked') return page.getByText('Number locked').waitFor();
  const code = page.getByLabel('8-digit code');
  await code.waitFor();
  await page.clock.fastForward(1000);
  if (state === 'code') return;
  if (state === 'not-registered') {
    await page.clock.fastForward(60_000);
    return page.getByText('No code yet?').waitFor();
  }
  await code.fill(state === 'code-wrong' ? WRONG : RIGHT);
  if (state === 'code-wrong') await page.getByText('That code is not right').waitFor();
  else if (state === 'done') await page.getByText('You are signed in').waitFor();
  else await page.getByText('Before you start').waitFor();
}

test('mobile (web export) at 390', async ({ browser }) => {
  test.skip(!MOBILE_URL, 'set FIDELITY_MOBILE_URL to the app web export');
  const size = WIDTHS[0];
  for (const state of STATES) {
    const tag = `${state}-${size.w}`;
    const a = await browser.newPage({
      viewport: { width: size.w, height: size.h },
      reducedMotion: 'reduce',
    });
    await a.clock.install();
    await mockApi(a, modeOf(state));
    await appTo(a, state);
    await settle(a);
    const app = await a.screenshot({ path: resolve(OUT, `${tag}-app.png`) });
    await a.close();
    const d = await browser.newPage({
      viewport: { width: size.w, height: size.h },
      reducedMotion: 'reduce',
    });
    await d.clock.install();
    let design: Buffer | null = null;
    if (await designTo(d, state, false)) {
      await settle(d);
      design = await d.screenshot();
    }
    await d.close();
    await sideBySide(browser, app, design, resolve(OUT, `${tag}-app-side-by-side.png`), 'app');
  }
});

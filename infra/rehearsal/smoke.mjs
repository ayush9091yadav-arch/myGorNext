#!/usr/bin/env node
// Rehearsal smoke test, phase B (Ruling 167): through nginx, as the app does (bearer, no cookies):
// sign in with the fake WhatsApp sender, Home, Shop, a product, the ledger and a document PDF,
// Outstanding, and "Report a problem" delivered to the fake receiver. Prints one line per step and
// a JSON summary; exits 1 on the first failure. Never prints a code or a token.
//
// Usage: node infra/rehearsal/smoke.mjs <base-url> <worker-container> <mobile>
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const [base = 'http://127.0.0.1:80', worker = '', mobile = ''] = process.argv.slice(2);
if (!worker || !/^[6-9]\d{9}$/.test(mobile)) {
  console.error('usage: smoke.mjs <base-url> <worker-container> <10-digit mobile>');
  process.exit(2);
}

const results = [];
const step = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!ok) finish(1);
};
function finish(code) {
  console.log(JSON.stringify({ passed: results.filter((r) => r.ok).length, results }, null, 1));
  process.exit(code);
}

// The app's own version, as the app sends it on every request (Ruling 225): a bearer without it
// is answered 426 app_upgrade_required. Read from the app's config, so the rehearsal also proves
// that the build about to ship is not below the stack's MIN_APP_VERSION.
function appVersion() {
  const given = process.env.SMOKE_APP_VERSION;
  if (given) return given;
  const cfg = readFileSync(new URL('../../apps/mobile/app.config.ts', import.meta.url), 'utf8');
  const m = /^\s*version: '(\d+\.\d+\.\d+)',$/m.exec(cfg);
  if (!m) {
    console.error('smoke.mjs: no app version in apps/mobile/app.config.ts (or SMOKE_APP_VERSION)');
    process.exit(2);
  }
  return m[1];
}

// As Cloudflare would set them at the edge; nginx passes them on.
const EDGE = {
  'x-app-version': appVersion(),
  'cf-connecting-ip': '203.0.113.10',
  'cf-ipcountry': 'IN',
  'user-agent': 'myGroNext-rehearsal/1.0 (Android 14)',
};
async function call(method, path, { body, headers = {}, bearer } = {}) {
  const h = { ...EDGE, ...headers };
  if (method !== 'GET') h['x-portal-csrf'] = '1';
  if (body !== undefined) h['content-type'] = 'application/json';
  if (bearer) h.authorization = `Bearer ${bearer}`;
  const res = await fetch(base + path, {
    method,
    headers: h,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const type = res.headers.get('content-type') ?? '';
  let data = type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
  // Some routes answer { data: ..., asOf? } (shared contracts); read through the envelope.
  if (
    type.includes('json') &&
    data !== null &&
    typeof data === 'object' &&
    Object.keys(data).every((k) => k === 'data' || k === 'asOf') &&
    data.data !== null &&
    typeof data.data === 'object'
  )
    data = data.data;
  return { status: res.status, type, data, headers: res.headers };
}
const inWorker = (path) =>
  JSON.parse(
    execFileSync('docker', ['exec', worker, 'wget', '-qO-', `http://127.0.0.1:3001${path}`], {
      encoding: 'utf8',
    }),
  );
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ymd = (d) => d.toISOString().slice(0, 10);

// 1. Public pages through nginx.
const index = await call('GET', '/');
step('web index served by nginx', index.status === 200 && index.type.includes('text/html'));
step(
  'security headers on the web page',
  /default-src 'self'/.test(index.headers.get('content-security-policy') ?? '') &&
    (index.headers.get('strict-transport-security') ?? '').includes('max-age=') &&
    index.headers.get('x-content-type-options') === 'nosniff',
);
step('API health through nginx', (await call('GET', '/v1/health')).status === 200);
step('readiness hidden from the internet', (await call('GET', '/v1/ready')).status === 404);
step('no session is 401', (await call('GET', '/v1/me')).status === 401);

// 2. Sign in as the app, with the fake WhatsApp sender.
const req = await call('POST', '/v1/auth/otp/request', {
  body: { mobile, turnstileToken: 'fake-pass', client: 'app' },
});
step(
  'OTP requested',
  req.status === 202 && typeof req.data.flowToken === 'string',
  `HTTP ${req.status}`,
);
const flow = req.data.flowToken;
let code;
for (let i = 0; i < 30 && code === undefined; i++) {
  const msgs = inWorker('/dev/inbox').messages ?? [];
  code = msgs.filter((m) => m.to === `+91${mobile}` && m.kind === 'auth_code').at(-1)?.code;
  if (code === undefined) await sleep(500);
}
step(
  'code delivered to the fake WhatsApp sender',
  typeof code === 'string' && /^\d{8}$/.test(code),
);
let next = await call('POST', '/v1/auth/otp/verify', {
  body: { mobile, code, client: 'app' },
  headers: { 'x-login-flow': flow },
});
step('code verified', next.status === 200, `HTTP ${next.status} next=${next.data?.next}`);
let token;
for (let i = 0; i < 3 && token === undefined; i++) {
  if (next.data.next === 'done') token = next.data.token;
  else if (next.data.next === 'privacy')
    next = await call('POST', '/v1/auth/complete', {
      body: { acceptPrivacyVersion: next.data.privacy.version },
      headers: { 'x-login-flow': flow },
    });
  else if (next.data.next === 'pick_firm')
    next = await call('POST', '/v1/auth/complete', {
      body: { firmId: next.data.firms[0].id },
      headers: { 'x-login-flow': flow },
    });
}
step('signed in (privacy accepted)', typeof token === 'string', `firm=${next.data?.firm?.name}`);

// 3. Signed-in reads.
const me = await call('GET', '/v1/me', { bearer: token });
step('me', me.status === 200 && me.data.role !== undefined, `role=${me.data.role}`);
const summary = await call('GET', '/v1/account/summary', { bearer: token });
step('Home: account summary', summary.status === 200, `HTTP ${summary.status}`);
const credit = await call('GET', '/v1/home/credit', { bearer: token });
step('Home: credit card', credit.status === 200, `HTTP ${credit.status}`);
const team = await call('GET', '/v1/team', { bearer: token });
step('Home: GroNext team card', team.status === 200, `HTTP ${team.status}`);
const shop = await call('GET', '/v1/catalogue/home', { bearer: token });
step('Shop: catalogue home', shop.status === 200, `HTTP ${shop.status}`);
const products = await call('GET', '/v1/catalogue/products', { bearer: token });
const items = products.data?.items ?? [];
step('Shop: product list', products.status === 200 && items.length > 0, `${items.length} items`);
const product = await call('GET', `/v1/catalogue/products/${items[0]?.id}`, { bearer: token });
step('Shop: product page', product.status === 200, `HTTP ${product.status}`);
const stockWords = /"(qty|quantity|stock|warehouse|on_hand|available)"/i;
step(
  'no stock field in any catalogue answer',
  ![shop, products, product].some((r) => stockWords.test(JSON.stringify(r.data))),
);
const outstanding = await call('GET', '/v1/account/outstanding', { bearer: token });
step('Outstanding report', outstanding.status === 200, `HTTP ${outstanding.status}`);
const yesterday = new Date(Date.now() - 86_400_000);
const ledger = await call('GET', `/v1/ledger?from=2026-04-01&to=${ymd(yesterday)}`, {
  bearer: token,
});
step('Ledger report', ledger.status === 200, `HTTP ${ledger.status}`);
const pdf = await call('GET', `/v1/ledger/pdf?from=2026-04-01&to=${ymd(yesterday)}`, {
  bearer: token,
});
step(
  'Ledger PDF',
  pdf.status === 200 && pdf.type.includes('pdf') && pdf.data.subarray(0, 5).toString() === '%PDF-',
  `${pdf.data.length} bytes`,
);
const docs = await call('GET', '/v1/documents', { bearer: token });
const withPdf = (docs.data?.items ?? []).find((d) => d.pdf === true);
step('Documents list', docs.status === 200, `HTTP ${docs.status}`);
// Ruling 292: the document PDFs come from the S3 stand-in; one must open.
step('a document with a PDF is listed', withPdf !== undefined);
const doc = await call('GET', `/v1/documents/${withPdf.id}/pdf`, { bearer: token });
step(
  'Document PDF',
  doc.status === 200 && doc.type.includes('pdf') && doc.data.subarray(0, 5).toString() === '%PDF-',
  `${doc.data.length} bytes`,
);

// 4. Report a problem, delivered to the fake Sales Connect receiver by the worker's push job.
const text = `Rehearsal report ${new Date().toISOString()}: please ignore.`;
const sent = await call('POST', '/v1/issues', { bearer: token, body: { type: 'other', text } });
step('Report a problem sent', sent.status === 200 || sent.status === 201, `HTTP ${sent.status}`);
let delivered = false;
for (let i = 0; i < 45 && !delivered; i++) {
  delivered = (inWorker('/dev/issues').issues ?? []).some((x) => JSON.stringify(x).includes(text));
  if (!delivered) await sleep(1000);
}
step('report pushed to the (fake) Sales Connect receiver', delivered);
const mine = await call('GET', '/v1/issues', { bearer: token });
step(
  'report listed for the partner',
  mine.status === 200 && JSON.stringify(mine.data).includes('Rehearsal report'),
);

const out = await call('POST', '/v1/auth/logout', { bearer: token });
step('logout', out.status === 200 || out.status === 204, `HTTP ${out.status}`);
step('session ended', (await call('GET', '/v1/me', { bearer: token })).status === 401);
finish(0);

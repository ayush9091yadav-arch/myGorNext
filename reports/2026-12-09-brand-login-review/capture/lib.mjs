import { chromium } from '/home/sa/Desktop/GroNext/mygronext-brandfable/node_modules/.pnpm/playwright-core@1.65.1/node_modules/playwright-core/index.mjs';
import fs from 'node:fs';
export const SP = '/tmp/claude-1002/-home-sa-Desktop-GroNext/f74c4f78-6fe8-4983-b1da-8585e258cd99/scratchpad/bl';
export const T = JSON.parse(fs.readFileSync(SP + '/tokens.json', 'utf8'));
let browser;
export async function open({ who = 'brand1', width = 390, height, signedOut = false, mocks = [], fail, slow } = {}) {
  mocks = [...mocks];
  browser ??= await chromium.launch({ executablePath: '/home/sa/.cache/ms-playwright/chromium-1148/chrome-linux/chrome' });
  fs.writeFileSync(SP + '/mode', who); fs.mkdirSync(process.env.OUT ?? '.', { recursive: true });
  const phone = width < 600;
  const ctx = await browser.newContext({ viewport: { width, height: height ?? (phone ? 844 : 1024) }, deviceScaleFactor: phone ? 2 : 1.5, isMobile: phone, hasTouch: phone });
  if (!signedOut) await ctx.addInitScript(([sid, dev]) => { localStorage.setItem('ss_sid', sid); localStorage.setItem('ss_tdid', dev ?? 'x'); localStorage.setItem('ss_pask', '1'); }, [T[who], T[who + '_dev']]);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => console.log('  ERR', String(e).slice(0, 300)));
  p.on('console', (m) => m.type() === 'error' && !/Failed to load resource|aria-hidden|findDOMNode|useNativeDriver/.test(m.text()) && console.log('  CON', m.text().slice(0, 200)));
  if (!mocks.some((m) => String(m[0]).includes('popups'))) mocks = [...mocks, [/\/v1\/schemes\/popups/, { data: { popup: null }, asOf: new Date().toISOString() }]];
  p.on('request', (r) => { if (r.method() !== 'GET' && r.method() !== 'OPTIONS' && r.url().includes('/v1/') && !/\/v1\/(events|push)/.test(r.url())) console.log('  WRITE', r.method(), new URL(r.url()).pathname); });
  p.on('response', (r) => { const u = r.url(); if (!u.includes('/v1/')) return; const path = new URL(u).pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id'); fs.appendFileSync((process.env.OUT ?? '.') + '/requests.txt', who + ' ' + r.status() + ' ' + r.request().method() + ' ' + path + '\n'); if (r.status() >= 400 && !mocks.length && !fail) console.log('  HTTP', r.status(), path); });
  for (const [re, body, status = 200, method = 'GET'] of mocks) await p.route(re, async (r) => { if (r.request().method() !== method) return r.fallback(); let out = body; if (typeof body === 'function') { const real = await r.fetch(); out = body(await real.json()); } return r.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': '*' }, body: JSON.stringify(out) }); });
  if (fail) await p.route(fail, (r) => r.abort());
  if (slow) await p.route(slow, async () => { await new Promise(() => {}); });
  const h = {
    p, ctx,
    go: async (wait = 6000) => { await p.goto('http://localhost:8397/'); await p.waitForTimeout(wait); },
    w: (ms = 1500) => p.waitForTimeout(ms),
    text: async (t, opt = {}) => { await p.getByText(t, { exact: opt.exact ?? false }).nth(opt.nth ?? 0).click({ timeout: 8000 }); await p.waitForTimeout(opt.wait ?? 1800); },
    label: async (t, opt = {}) => { const l = p.getByLabel(t, { exact: opt.exact ?? false }); await (opt.last ? l.last() : l.nth(opt.nth ?? 0)).click({ timeout: 8000 }); await p.waitForTimeout(opt.wait ?? 1800); },
    role: async (role, name, opt = {}) => { const l = p.getByRole(role, { name, exact: opt.exact ?? false }).nth(opt.nth ?? 0); try { await l.click({ timeout: role === 'tab' ? 2500 : 8000 }); } catch (e) { if (role !== 'tab') throw e; await l.evaluate((el) => el.click()); } await p.waitForTimeout(opt.wait ?? 1800); },
    xy: async (x, y, wait = 1500) => { await p.mouse.click(x, y); await p.waitForTimeout(wait); },
    type: async (s, enter = false) => { await p.keyboard.type(s); if (enter) await p.keyboard.press('Enter'); await p.waitForTimeout(1800); },
    scroll: async (d) => { await p.evaluate((d) => { const els = [...document.querySelectorAll('*')].filter((e) => e.scrollHeight > e.clientHeight + 50 && ['auto', 'scroll'].includes(getComputedStyle(e).overflowY) && e.getBoundingClientRect().width > 200 && e.offsetParent !== null); els.sort((a, b) => b.clientHeight * b.clientWidth - a.clientHeight * a.clientWidth || b.scrollHeight - a.scrollHeight); const vis = els.filter((e) => { const r = e.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return top && e.contains(top); }); const e = vis[0] ?? els[0]; if (e) e.scrollTop += d; }, d); await p.waitForTimeout(900); },
    shot: async (name) => { fs.mkdirSync(process.env.OUT, { recursive: true }); await p.screenshot({ path: process.env.OUT + '/' + name + '.png' }); console.log('shot', name); },
    // one tall picture of the whole scrolling page: grow the window to the page's height
    full: async (name, cap = 4200) => { const vp = p.viewportSize(); const hgt = await p.evaluate(() => { const els = [...document.querySelectorAll('*')].filter((e) => e.scrollHeight > e.clientHeight + 30 && ['auto', 'scroll'].includes(getComputedStyle(e).overflowY) && e.getBoundingClientRect().width > 200); const vis = els.filter((e) => { const r = e.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, Math.min(r.top + r.height / 2, innerHeight - 80)); return top && e.contains(top); }); vis.sort((a, b) => b.clientHeight * b.clientWidth - a.clientHeight * a.clientWidth); const e = vis[0]; return e ? e.scrollHeight - e.clientHeight : 0; }); if (hgt > 0) { await p.setViewportSize({ width: vp.width, height: Math.min(cap, vp.height + hgt) }); await p.waitForTimeout(1800); } fs.mkdirSync(process.env.OUT, { recursive: true }); await p.screenshot({ path: process.env.OUT + '/' + name + '.png' }); console.log('shot', name, vp.height + hgt); if (hgt > 0) { await p.setViewportSize(vp); await p.waitForTimeout(500); } },
    labels: async () => console.log(await p.evaluate(() => [...document.querySelectorAll('[aria-label],[role=button],[role=tab],[role=link]')].filter((e) => e.offsetParent !== null).map((e) => (e.getAttribute('aria-label') ?? e.textContent ?? '').slice(0, 40)).filter(Boolean).slice(0, 80).join(' | '))),
    close: async () => { await ctx.close(); },
  };
  return h;
}
export async function done() { await browser?.close(); }

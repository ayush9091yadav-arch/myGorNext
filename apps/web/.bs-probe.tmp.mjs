import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';
const TOK = readFileSync('/home/sa/mygronext-demo-real/tok9876500003', 'utf8').trim();
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, ignoreHTTPSErrors: true });
const page = await ctx.newPage();
await page.route('**/v1/**', (r) => r.continue({ headers: { ...r.request().headers(), authorization: `Bearer ${TOK}`, 'x-app-version': '9.9.9' } }));
for (const h of [process.argv[2] ?? '#brand/midea', '#shop']) {
await page.goto(`https://127.0.0.1:5195/${h}`);
await page.waitForTimeout(4000);
console.log(h, await page.evaluate(() => {
  const W = document.documentElement.clientWidth;
  const out = [document.documentElement.scrollWidth];
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect();
    if (r.right > W + 1 && getComputedStyle(el).position !== 'fixed') {
      let p = el.parentElement, clipped = false;
      while (p) { const o = getComputedStyle(p).overflowX; if (o !== 'visible') { clipped = true; break; } p = p.parentElement; }
      if (!clipped) out.push(el.tagName + '.' + el.className + ' ' + Math.round(r.right));
    }
  }
  return out.slice(0, 12);
}));
}
await b.close();

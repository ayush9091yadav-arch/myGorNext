// logs a test number in through the app's own API calls; saves the session token to tokens.json
import fs from 'node:fs';
const API = 'http://127.0.0.1:3397/v1', INBOX = 'http://127.0.0.1:4397/dev/inbox';
const [name, mobile, firmIdx = '0'] = process.argv.slice(2);
const H = { 'content-type': 'application/json', 'x-app-version': '1.1.0', 'x-portal-csrf': '1' };
const post = async (p, body, extra = {}) => { const r = await fetch(API + p, { method: 'POST', headers: { ...H, ...extra }, body: JSON.stringify(body) }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(p + ' ' + r.status + ' ' + JSON.stringify(j).slice(0, 200)); return j; };
const r1 = await post('/auth/otp/request', { mobile, turnstileToken: 'fake-pass', client: 'app' });
const flow = { 'x-login-flow': r1.flowToken };
await new Promise((ok) => setTimeout(ok, 800));
const inbox = await (await fetch(INBOX, { headers: { host: '127.0.0.1:4397' } })).json();
const msg = inbox.messages.filter((m) => m.to.endsWith(mobile) && /otp|code|login/i.test(m.template ?? m.kind ?? '') ).pop() ?? inbox.messages.filter((m) => m.to.endsWith(mobile)).pop();
const code = (JSON.stringify(msg).match(/"(\d{6})"/) ?? [])[1];
if (!code) throw new Error('no code in inbox: ' + Object.keys(msg ?? {}));
let step = await post('/auth/otp/verify', { mobile, code, client: 'app' }, flow);
for (let i = 0; i < 4 && step.next !== 'done'; i++) {
  if (step.next === 'privacy') step = await post('/auth/complete', { acceptPrivacyVersion: step.privacy.version }, flow);
  else if (step.next === 'pick_firm') step = await post('/auth/complete', { firmId: step.firms[Number(firmIdx)].id }, flow);
}
const f = process.env.TOKFILE; const T = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {};
T[name] = step.token; T[name + '_dev'] = step.deviceToken; fs.writeFileSync(f, JSON.stringify(T), { mode: 0o600 });
console.log(name, 'ok', step.next, step.firm?.name);

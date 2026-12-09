import { randomUUID } from 'node:crypto';
import { sign } from '/home/sa/Desktop/GroNext/mygronext-brandfable/apps/sync-worker/src/provisioning/signature.ts';
const spec = (process.env['PROVISIONING_KEYS'] ?? '').split(',').map((s) => s.trim()).find((s) => s.startsWith('dev:'))!;
const key = Buffer.from(spec.slice(4), 'base64');
const [ref, name, mobile, ...brands] = process.argv.slice(2);
const body = Buffer.from(JSON.stringify({ type: 'brand.upsert', personRef: ref, seq: Math.floor(Date.now() / 1000), displayName: name, mobile: '+91' + mobile, email: null, status: 'active', brands, validUntil: null }));
const id = randomUUID(); const ts = String(Math.floor(Date.now() / 1000));
const res = await fetch('http://127.0.0.1:4398/provisioning/v1/events', { method: 'POST', headers: { 'content-type': 'application/json', 'x-provisioning-key-id': 'dev', 'x-provisioning-timestamp': ts, 'x-provisioning-event-id': id, 'x-provisioning-signature': sign(key, 'dev', ts, id, body) }, body });
console.log(res.status, await res.text());

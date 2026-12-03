import { PUBLIC_CONTACT_PATH, PublicContact, SESSION_COOKIE } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeApp } from './helpers.js';
import { Seeder, useIsolatedDatabase } from './helpers/session.js';

// Owner 03-12-2026: GroNext's one contact number, public and pre-login. The worker's contact feed
// job writes catalogue.contact_settings (one row); the endpoint only reads it.
const URL_ = `/v1${PUBLIC_CONTACT_PATH}`;

let seed: Seeder;
let app: NestFastifyApplication;

beforeAll(async () => {
  await useIsolatedDatabase('public_contact');
  seed = await Seeder.open();
  app = await makeApp();
});
beforeEach(async () => {
  await seed.admin.query('DELETE FROM catalogue.contact_settings');
});
afterAll(async () => {
  await app.close();
  await seed.close();
});

const store = (phone: string | null) =>
  seed.admin.query(
    `INSERT INTO catalogue.contact_settings (id, contact_phone, review_login_enabled, fetched_at)
     VALUES (true, $1, false, now())`,
    [phone],
  );
const get = (headers: Record<string, string> = {}) =>
  app.inject({ method: 'GET', url: URL_, headers });

describe('GET /v1/public/contact', () => {
  it('answers the stored number, in the shared contract', async () => {
    await store('+917926000000');
    const res = await get();
    expect(res.statusCode).toBe(200);
    expect(PublicContact.parse(res.json())).toEqual({ phone: '+917926000000' });
  });

  it('answers null for a stored null and for no row at all (the apps then show no call button)', async () => {
    await store(null);
    expect(PublicContact.parse((await get()).json())).toEqual({ phone: null });
    await seed.admin.query('DELETE FROM catalogue.contact_settings');
    expect(PublicContact.parse((await get()).json())).toEqual({ phone: null });
  });

  it('is public: no session needed, cacheable for 5 minutes, never sets a cookie', async () => {
    await store('+917926000000');
    const variants: Record<string, string>[] = [{}, { cookie: `${SESSION_COOKIE}=not-a-session` }];
    for (const headers of variants) {
      const res = await get(headers);
      expect(res.statusCode).toBe(200);
      expect(res.headers['cache-control']).toBe('public, max-age=300');
      expect(res.headers['set-cookie']).toBeUndefined();
      expect(Object.keys(res.json() as object)).toEqual(['phone']);
    }
  });
});

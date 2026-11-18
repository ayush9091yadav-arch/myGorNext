import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { connectAs, Seeder } from './helpers/db.js';

let seed: Seeder;
let api: pg.Client;

beforeAll(async () => {
  seed = await Seeder.open();
  api = await connectAs('API');
});
beforeEach(async () => {
  await seed.admin.query('DELETE FROM content.login_slide');
});
afterAll(async () => {
  await seed.admin.query('DELETE FROM content.login_slide');
  await api.end();
  await seed.close();
});

const insert = (order: number, image: string, alt: string) =>
  seed.sync.query(
    `INSERT INTO content.login_slide (sort_order, image_url, alt, active, updated_at)
     VALUES ($1, $2, $3, true, now())`,
    [order, image, alt],
  );

describe('content.login_slide (012, Task 12c)', () => {
  it('holds at most one slide per order, 1 to 5', async () => {
    await insert(1, 'https://cdn.example/1.png', 'One');
    await expect(insert(1, 'https://cdn.example/2.png', 'Two')).rejects.toThrow(/duplicate key/);
    for (const order of [0, 6])
      await expect(insert(order, 'https://cdn.example/x.png', 'X')).rejects.toThrow(/check/);
  });

  it('refuses a non-https picture and an empty alt even if a writer skips the CLI', async () => {
    await expect(insert(2, 'http://cdn.example/1.png', 'One')).rejects.toThrow(/check/);
    await expect(insert(2, 'https://cdn.example/1.png', '   ')).rejects.toThrow(/check/);
  });

  it('the API role can read slides and nothing else; it cannot write them', async () => {
    await insert(3, 'https://cdn.example/3.webp', 'Three');
    const r = await api.query('SELECT sort_order, image_url, alt, active FROM content.login_slide');
    expect(r.rows).toEqual([
      { sort_order: 3, image_url: 'https://cdn.example/3.webp', alt: 'Three', active: true },
    ]);
    await expect(api.query('UPDATE content.login_slide SET active = false')).rejects.toThrow(
      /permission denied/,
    );
    await expect(seed.sync.query('DELETE FROM content.login_slide')).rejects.toThrow(
      /permission denied/,
    );
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react', async (orig) => ({ ...(await orig<typeof import('react')>()) }));

const da = await import('../src/shop/demoArt');

const GOOD = {
  hp: [
    { file: 'hp-hero.jpg', topic: 'hero', w: 1600, focus: 'right' },
    { file: 'hp-laptop.jpg', topic: 'laptop' },
    { file: '../secret', topic: 'aio' },
    { file: 'x.jpg', topic: 'Bad Topic' },
  ],
  bosch: [{ file: 'bosch-wh.jpg', topic: 'water-heater' }],
  junk: 'not a list',
};

describe('owner 27-11: the demo brand pictures fall back quietly', () => {
  beforeEach(() => da.resetManifest());

  it('keeps only good entries; anything else is no manifest', () => {
    const m = da.parseManifest(GOOD);
    expect(m).toEqual({
      hp: [
        { file: 'hp-hero.jpg', topic: 'hero', focus: 'right' },
        { file: 'hp-laptop.jpg', topic: 'laptop' },
      ],
      bosch: [{ file: 'bosch-wh.jpg', topic: 'water-heater' }],
    });
    expect(da.parseManifest('<!doctype html>')).toBeNull();
    expect(da.parseManifest([])).toBeNull();
    expect(da.parseManifest(null)).toBeNull();
  });

  it('a picture by brand and topic (the web aliases first); none without a base or entry', () => {
    const m = da.parseManifest(GOOD);
    const base = 'https://10.1.2.82:5180/demo-brand/';
    expect(da.artUrl(base, m, 'hp', ['hero'])).toEqual({
      uri: 'https://10.1.2.82:5180/demo-brand/hp-hero.jpg',
      focus: 'right',
    });
    expect(da.artUrl(base, m, 'hp', da.artTopics('Laptop'))?.uri).toMatch(/hp-laptop\.jpg$/);
    expect(da.artUrl(base, m, 'hp', da.artTopics('AIO'))).toBeNull();
    expect(da.artTopics('Instant Heater')).toEqual(['water-heater', 'instant-heater']);
    expect(da.artTopics('Smart LED TV')).toEqual(['tv', 'smart-led-tv']);
    expect(da.artTopics('Washing Machine')).toEqual(['washing-machine']);
    expect(da.artTopics('Air conditioners')).toEqual(['ac', 'air-conditioners']);
    expect(da.artTopics('Air coolers')).toEqual(['cooler', 'air-coolers']);
    expect(da.artTopics('TVs')).toEqual(['tv', 'tvs']);
    expect(da.artTopics('LED Monitor')).toEqual(['monitor', 'led-monitor']);
    expect(da.artUrl(base, m, 'bosch', da.artTopics('Instant Heater'))?.uri).toMatch(
      /bosch-wh\.jpg$/,
    );
    expect(da.artUrl(null, m, 'hp', ['hero'])).toBeNull();
    expect(da.artUrl(base, null, 'hp', ['hero'])).toBeNull();
    expect(da.artUrl(base, m, 'toshiba', ['hero'])).toBeNull();
  });

  it('no base: no request; a failing, HTML or 404 answer: no manifest', async () => {
    const get = vi.fn();
    expect(await da.loadManifest(null, get as never)).toBeNull();
    expect(get).not.toHaveBeenCalled();
    const fail = vi.fn(async () => {
      throw new Error('offline');
    });
    expect(await da.loadManifest('https://x.test/demo', fail as never)).toBeNull();
    da.resetManifest();
    const html = vi.fn(async () => ({
      ok: true,
      json: async () => {
        throw new SyntaxError('Unexpected token <');
      },
    }));
    expect(await da.loadManifest('https://x.test/demo', html as never)).toBeNull();
    da.resetManifest();
    const missing = vi.fn(async () => ({ ok: false, json: async () => ({}) }));
    expect(await da.loadManifest('https://x.test/demo', missing as never)).toBeNull();
    da.resetManifest();
    const ok = vi.fn(async () => ({ ok: true, json: async () => GOOD }));
    expect((await da.loadManifest('https://x.test/demo/', ok as never))?.['hp']).toHaveLength(2);
    expect(ok).toHaveBeenCalledWith('https://x.test/demo/manifest.json');
    // read once per run
    await da.loadManifest('https://x.test/demo/', ok as never);
    expect(ok).toHaveBeenCalledTimes(1);
  });
});

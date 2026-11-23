import { describe, expect, it } from 'vitest';
import {
  brandMark,
  LetterReadsBody,
  letterMagicOk,
  letterMeta,
  LettersFeed,
  notificationText,
} from '../src/index.js';

const file = { id: 'a'.repeat(64), name: 'Winter scheme.pdf', type: 'pdf', bytes: 1200 };
const letter = {
  code: 'PL-2026-00001',
  kind: 'gronext_scheme',
  brand: null,
  category: 'IT',
  title: 'Winter dealer scheme',
  note: null,
  letterDate: '2026-11-23',
  validFrom: '2026-12-01',
  validTill: '2026-12-31',
  publishedAt: '2026-11-23T08:00:00Z',
  audience: 'firms',
  firms: ['C0001'],
  files: [file],
};
const feed = (letters: unknown[]) => ({
  v: 1,
  kind: 'letters',
  generatedAt: '2026-11-23T08:30:00Z',
  letters,
});

describe('letters feed (Ruling 401, docs/letters-contract.md)', () => {
  it('accepts the contract example', () => {
    expect(LettersFeed.safeParse(feed([letter])).success).toBe(true);
    expect(LettersFeed.safeParse(feed([{ ...letter, audience: 'all', firms: [] }])).success).toBe(
      true,
    );
  });

  it('is strict: unknown fields, an offers document, bad audiences and bad files are refused', () => {
    expect(LettersFeed.safeParse(feed([{ ...letter, approvedBy: 'x' }])).success).toBe(false);
    expect(LettersFeed.safeParse({ ...feed([]), kind: 'offers' }).success).toBe(false);
    expect(LettersFeed.safeParse(feed([{ ...letter, firms: [] }])).success).toBe(false);
    expect(LettersFeed.safeParse(feed([{ ...letter, audience: 'all' }])).success).toBe(false);
    expect(LettersFeed.safeParse(feed([{ ...letter, files: [] }])).success).toBe(false);
    expect(LettersFeed.safeParse(feed([{ ...letter, files: [file, file] }])).success).toBe(false);
    expect(
      LettersFeed.safeParse(feed([{ ...letter, files: [{ ...file, type: 'gif' }] }])).success,
    ).toBe(false);
    expect(
      LettersFeed.safeParse(feed([{ ...letter, files: [{ ...file, bytes: 21 * 1024 * 1024 }] }]))
        .success,
    ).toBe(false);
    expect(LettersFeed.safeParse(feed([{ ...letter, validFrom: '2027-01-01' }])).success).toBe(
      false,
    );
  });

  it('checks file types by their first bytes', () => {
    expect(letterMagicOk('pdf', new TextEncoder().encode('%PDF-1.7'))).toBe(true);
    expect(letterMagicOk('pdf', new TextEncoder().encode('<html>'))).toBe(false);
    expect(letterMagicOk('jpeg', new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe(true);
    expect(letterMagicOk('png', new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe(false);
  });

  it('read counts are whole numbers per letter code', () => {
    const ok = {
      v: 1,
      asOf: '2026-11-23T08:30:00Z',
      letters: [{ code: 'PL-1', opened: 3, downloaded: 1 }],
    };
    expect(LetterReadsBody.safeParse(ok).success).toBe(true);
    expect(
      LetterReadsBody.safeParse({ ...ok, letters: [{ code: 'PL-1', opened: -1, downloaded: 0 }] })
        .success,
    ).toBe(false);
  });

  it('list words and the brand tile', () => {
    expect(
      letterMeta({
        kind: 'price_change',
        letterDate: '2026-11-23',
        validTill: '2026-12-31',
        older: false,
      }),
    ).toEqual({
      kind: 'Price change',
      date: '23-11-2026',
      valid: 'Valid till 31-12-2026',
    });
    expect(
      letterMeta({ kind: 'policy', letterDate: '2026-11-23', validTill: '2026-01-31', older: true })
        .valid,
    ).toBe('Ended 31-01-2026');
    expect(brandMark(null)).toBe('G');
    expect(brandMark('HP')).toBe('HP');
    expect(brandMark('Bosch')).toBe('BO');
    expect(brandMark('Western Digital')).toBe('WD');
  });

  it('a letter notice never shows a title with a figure', () => {
    expect(notificationText({ kind: 'letter', brand: 'HP', name: 'Price revision' })).toEqual({
      title: 'New letter from HP',
      body: 'Price revision',
    });
    expect(notificationText({ kind: 'letter', brand: null, name: 'Scheme 2% extra' }).body).toBe(
      'Open it in Letters.',
    );
    expect(notificationText({ kind: 'letter', brand: null, name: 'x' }).title).toBe(
      'New letter from GroNext',
    );
  });
});

describe('letters in the query cache (Ruling 396, 401)', () => {
  it('the list and a letter may be kept offline; opening one re-reads the list and notices', async () => {
    const { persistableOffline, INVALIDATES } = await import('../src/query-cache.js');
    expect(persistableOffline('/letters')).toBe(true);
    expect(persistableOffline('/letters?kind=policy')).toBe(true);
    expect(persistableOffline('/letters/0b6f7a4e-6a43-4d2e-9a52-2f3f0c1e7a10')).toBe(true);
    expect(persistableOffline('/lettersx')).toBe(false);
    expect(INVALIDATES.letterOpened).toEqual(['/letters', '/notifications']);
  });
});

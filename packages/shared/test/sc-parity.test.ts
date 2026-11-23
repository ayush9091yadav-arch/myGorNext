import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type ItemSpecs, parseSpecs, specDistance } from '../src/specs.js';

/**
 * Parity with Sales Connect (owner 23-11-2026: the two apps agree). The fixture holds Sales
 * Connect's parsed values (sales_connect/ce_specs.py, it_specs.py and spec_similar.py) for the
 * real SAP item names of its test_mygronext_parity fixture (3,821 names), exported by script from
 * that fixture, not typed. Every name must parse to the same values here, and every sampled pair
 * must get the same must-match decision.
 */
type Values = (string | number | boolean | null)[] | null;
interface Doc {
  fields: Record<string, string[]>;
  rows: [string, string, string, Values, boolean][];
  similar: Record<string, { sample: number[]; match: [number, number, number | null][] }>;
}
const doc = JSON.parse(
  readFileSync(new URL('./fixtures/sc-spec-values.json', import.meta.url), 'utf8'),
) as Doc;

const FIELDS: Record<string, readonly string[]> = {
  computer: ['processor', 'ram', 'storage', 'graphics', 'screen'],
  fridge: ['litres', 'cooling', 'door', 'star', 'inverter'],
  ac: ['tons', 'type', 'star', 'inverter', 'unit'],
  tv: ['inches', 'resolution', 'smart'],
  wm: ['machine', 'kg', 'load', 'auto'],
};

/** Nothing read at all is the same as no specs. */
function normal(kind: string, v: Values): Values {
  if (v === null) return null;
  // A washer and a complete set are the defaults, not something the name says.
  const rest = kind === 'wm' ? v.slice(1) : kind === 'ac' ? v.slice(0, -1) : v;
  return rest.every((x) => x === null) ? null : v;
}

function mine(kind: string, s: ItemSpecs | null): Values {
  if (s === null) return null;
  const rec = s as unknown as Record<string, string | number | boolean | null>;
  return normal(
    kind,
    FIELDS[kind]!.map((f) => rec[f] ?? null),
  );
}

describe('Sales Connect parity', () => {
  it('the fixture is the real item master', () => {
    expect(doc.rows.length).toBeGreaterThan(3500);
    expect(doc.fields.ac).toContain('unit');
  });

  it('every name parses to the same values as Sales Connect (all fields, gaming too)', () => {
    const wrong: string[] = [];
    for (const [group, name, kind, theirs, gaming] of doc.rows) {
      const s = parseSpecs(group, name);
      const ours = mine(kind, s);
      if (JSON.stringify(ours) !== JSON.stringify(normal(kind, theirs)))
        wrong.push(`${name} | ours ${JSON.stringify(ours)} | SC ${JSON.stringify(theirs)}`);
      if (kind === 'computer' && ((s?.kind === 'computer' && s.gaming) || false) !== gaming)
        wrong.push(`${name} | gaming differs`);
    }
    expect(wrong.slice(0, 40)).toEqual([]);
    expect(wrong).toHaveLength(0);
  });

  it('every sampled pair gets the same must-match decision as Sales Connect', () => {
    const wrong: string[] = [];
    let pairs = 0;
    let matched = 0;
    for (const [kind, { sample, match }] of Object.entries(doc.similar)) {
      const ck = kind === 'it' ? 'computer' : kind;
      const theirs = new Set(match.map(([i, j]) => `${i}:${j}`));
      for (let a = 0; a < sample.length; a++)
        for (let b = 0; b < sample.length; b++) {
          if (a === b) continue;
          const i = sample[a]!;
          const j = sample[b]!;
          const ri = doc.rows[i]!;
          const rj = doc.rows[j]!;
          if (ri[0] !== rj[0] || ri[2] !== ck) continue;
          const x = parseSpecs(ri[0], ri[1]);
          const y = parseSpecs(rj[0], rj[1]);
          const ours = x !== null && y !== null && specDistance(x, y) !== null;
          pairs++;
          matched += ours ? 1 : 0;
          if (ours !== theirs.has(`${i}:${j}`)) wrong.push(`${ri[1]} <> ${rj[1]}`);
        }
    }
    expect(wrong.slice(0, 20)).toEqual([]);
    expect(pairs).toBeGreaterThan(10000);
    expect(matched).toBeGreaterThan(5000);
  });
});

import { describe, expect, it } from 'vitest';
import {
  reviewDatabaseProblem,
  reviewDemoProblem,
  SYNTHETIC_CARD_CODE,
} from '../src/review-demo.js';

const OK = 'C-REVIEW-0001';
const MOB = '9876500099';

describe('reviewDemoProblem', () => {
  it('allows development and test with the reserved code and a synthetic mobile', () => {
    expect(reviewDemoProblem({ NODE_ENV: 'development' }, OK, MOB)).toBeNull();
    expect(reviewDemoProblem({ NODE_ENV: 'test' }, 'C-REVIEW-9999', '9876512345')).toBeNull();
  });

  it('refuses production unless REVIEW_DEMO_ALLOW_PRODUCTION is exactly yes', () => {
    expect(reviewDemoProblem({ NODE_ENV: 'production' }, OK, MOB)).not.toBeNull();
    expect(reviewDemoProblem({}, OK, MOB)).not.toBeNull();
    for (const v of ['true', '1', 'YES', 'Yes', ' yes', '']) {
      expect(
        reviewDemoProblem({ NODE_ENV: 'production', REVIEW_DEMO_ALLOW_PRODUCTION: v }, OK, MOB),
      ).not.toBeNull();
    }
    const prod = { NODE_ENV: 'production', REVIEW_DEMO_ALLOW_PRODUCTION: 'yes' };
    // Outside development the number must be given explicitly (one GroNext holds).
    expect(reviewDemoProblem(prod, OK, MOB)).toMatch(/--mobile/);
    expect(reviewDemoProblem(prod, OK, '7926000000', true)).toBeNull();
    expect(reviewDemoProblem(prod, OK, '0926000000', true)).toMatch(/--mobile/);
  });

  it('refuses any card code outside C-REVIEW-nnnn, even with the override', () => {
    const env = { NODE_ENV: 'development', REVIEW_DEMO_ALLOW_PRODUCTION: 'yes' };
    for (const c of [
      'C-DEV-0001',
      'B0028',
      'C-REVIEW-1',
      'C-REVIEW-00001',
      'c-review-0001',
      'C-REVIEW-0001 ',
      'XC-REVIEW-0001',
      '',
      'C-REVIEW-000a',
    ])
      expect(reviewDemoProblem(env, c, MOB)).toMatch(/card code/);
  });

  it('refuses a mobile outside the dev test series in development (9100... is a live series)', () => {
    const env = { NODE_ENV: 'development' };
    for (const m of [
      '9100000001',
      '9100',
      '91000000001',
      '+919100000001',
      '8100000001',
      '98765000011',
      '',
      '9100abcdef',
    ])
      expect(reviewDemoProblem(env, OK, m)).toMatch(/mobile/);
  });
});

describe('reviewDatabaseProblem (Ruling 234)', () => {
  it('refuses a database with any firm outside the synthetic codes, whatever NODE_ENV says', () => {
    expect(reviewDatabaseProblem({ NODE_ENV: 'development' }, 0)).toBeNull();
    for (const n of [1, 250, -1, Number.NaN])
      expect(reviewDatabaseProblem({ NODE_ENV: 'development' }, n)).toMatch(/not a development/);
    expect(reviewDatabaseProblem({ NODE_ENV: 'test' }, 3)).toMatch(/not a development/);
  });

  it('only the explicit override may seed beside real firms', () => {
    const prod = { NODE_ENV: 'production', REVIEW_DEMO_ALLOW_PRODUCTION: 'yes' };
    expect(reviewDatabaseProblem(prod, 250)).toBeNull();
    expect(
      reviewDatabaseProblem({ NODE_ENV: 'development', REVIEW_DEMO_ALLOW_PRODUCTION: 'true' }, 1),
    ).not.toBeNull();
  });

  it('the synthetic pattern takes the dev and review codes only', () => {
    const re = new RegExp(SYNTHETIC_CARD_CODE);
    for (const c of ['C-DEV-0001', 'C-DEV-0003', 'C-REVIEW-0001']) expect(re.test(c)).toBe(true);
    for (const c of ['B0028', 'C00123', 'C-DEV-1', 'XC-DEV-0001', 'C-REVIEW-0001 ', 'c-dev-0001'])
      expect(re.test(c)).toBe(false);
  });
});

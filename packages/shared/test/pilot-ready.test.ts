import { expect, test } from 'vitest';
import { PRIVACY_NOTICE } from '../src/index.js';

// OWNER: fails until gu/hi supplied
test('privacy notice has all three languages', () => {
  for (const k of ['en', 'gu', 'hi'] as const) expect(PRIVACY_NOTICE[k].length).toBeGreaterThan(0);
});

// OWNER: fails until the named data contact is supplied
test('privacy notice names a data contact', () => {
  expect(PRIVACY_NOTICE.dataContact.length).toBeGreaterThan(0);
});

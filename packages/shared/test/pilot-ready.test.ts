import { expect, test } from 'vitest';
import { PRIVACY_NOTICE } from '../src/index.js';

test('privacy notice has its English text', () => {
  expect(PRIVACY_NOTICE.en.length).toBeGreaterThan(0);
});

// OWNER: fails until the named data contact is supplied
test('privacy notice names a data contact', () => {
  expect(PRIVACY_NOTICE.dataContact.length).toBeGreaterThan(0);
});

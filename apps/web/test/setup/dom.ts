import '@testing-library/jest-dom/vitest';
import { configure } from '@testing-library/dom';
import { afterEach, beforeEach } from 'vitest';
import { seedContactPhone } from '../../src/contact';
import { clearFirmToast } from '../../src/account/FirmSwitch';

// Node 25+ has its own global localStorage/sessionStorage (undefined without --localstorage-file),
// and vitest's jsdom environment does not replace a global that already exists. Point both at
// jsdom's real storage so the tests see what a browser gives them.
const dom = (globalThis as { jsdom?: { window: Window } }).jsdom;
if (dom) {
  for (const name of ['localStorage', 'sessionStorage'] as const) {
    Object.defineProperty(globalThis, name, {
      configurable: true,
      get: () => dom.window[name],
    });
  }
}

// Ruling 433: the firm-switch toast outlives the frame on purpose; not from one test to the next.
afterEach(() => clearFirmToast());

// findBy*/waitFor wait up to 10 s (default 1 s): a runner under heavy load (CI, or a PC with
// load average 20+) renders and fetches several times slower. This is only a backstop: tests
// wait for the condition itself, so a passing test never waits longer than it needs.
configure({ asyncUtilTimeout: 10_000 });

// GroNext's one number is known in every test unless the test says otherwise (seedContactPhone(null));
// nothing is fetched for it.
export const TEST_CONTACT_PHONE = '+917926000000';
beforeEach(() => seedContactPhone(TEST_CONTACT_PHONE));

import '@testing-library/jest-dom/vitest';
import { configure } from '@testing-library/dom';
import { afterEach } from 'vitest';
import { clearFirmToast } from '../../src/account/FirmSwitch';

// Ruling 433: the firm-switch toast outlives the frame on purpose; not from one test to the next.
afterEach(() => clearFirmToast());

// findBy*/waitFor wait up to 10 s (default 1 s): a runner under heavy load (CI, or a PC with
// load average 20+) renders and fetches several times slower. This is only a backstop: tests
// wait for the condition itself, so a passing test never waits longer than it needs.
configure({ asyncUtilTimeout: 10_000 });

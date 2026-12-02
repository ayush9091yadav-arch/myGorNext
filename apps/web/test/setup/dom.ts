import '@testing-library/jest-dom/vitest';
import { configure } from '@testing-library/dom';
import { afterEach } from 'vitest';
import { clearFirmToast } from '../../src/account/FirmSwitch';

// Ruling 433: the firm-switch toast outlives the frame on purpose; not from one test to the next.
afterEach(() => clearFirmToast());

// findBy*/waitFor wait up to 5 s (default 1 s): a slow CI runner rendered later than that.
configure({ asyncUtilTimeout: 5_000 });

import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { clearFirmToast } from '../../src/account/FirmSwitch';

// Ruling 433: the firm-switch toast outlives the frame on purpose; not from one test to the next.
afterEach(() => clearFirmToast());

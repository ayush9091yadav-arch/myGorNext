import vitest from '@vitest/eslint-plugin';
import base from '../../packages/config/eslint.config.js';

export default [
  ...base,
  {
    files: ['test/**/*.ts'],
    plugins: { vitest },
    rules: { 'vitest/no-disabled-tests': 'error', 'vitest/no-focused-tests': 'error' },
  },
];

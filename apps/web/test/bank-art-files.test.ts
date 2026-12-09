import { BANK_ART } from '@mygronext/shared';
import { describe, expect, it } from 'vitest';
import { BANK_ART_MODULE, bankArtFiles, bankArtModule, bankArtPng } from '../bank-art-files';

// Review 09-12 (web M5): the web build serves the bank logos as files, not as base64 in the Shell.
describe('bank logos as files in the web build', () => {
  it('every logo is a real PNG, and the replacement module keeps names and shapes but no data URI', () => {
    const keys = Object.keys(BANK_ART);
    expect(keys.length).toBeGreaterThan(10);
    for (const a of Object.values(BANK_ART))
      expect([...bankArtPng(a).subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const code = bankArtModule(BANK_ART, (k) => `FILE_${k}`);
    expect(code).not.toContain('data:');
    expect(code.length).toBeLessThan(5_000);
    for (const k of keys) expect(code).toContain(`"${k}": {`);
    expect(code).toContain(`name: ${JSON.stringify(BANK_ART['upi']?.name)}`);
  });

  it('swaps only the shared bank-art module, and only in a build', () => {
    expect(BANK_ART_MODULE.test('/repo/packages/shared/dist/bank-art.js')).toBe(true);
    expect(BANK_ART_MODULE.test('/repo/packages/shared/dist/bank-match.js')).toBe(false);
    const p = bankArtFiles();
    expect(p.apply).toBe('build');
    const load = p.load as (this: unknown, id: string) => unknown;
    expect(load.call({}, '/repo/packages/shared/dist/index.js')).toBeNull();
  });
});

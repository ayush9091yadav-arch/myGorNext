import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isTurnstileCancel, turnstileCancelled } from '../src/login/logic';

const src = (f: string) => readFileSync(join(import.meta.dirname, '..', 'src', 'login', f), 'utf8');

/** Task 14 Minor 2: the partner can close the security check sheet. */
describe('Turnstile sheet Cancel', () => {
  it('a cancel is its own error, told apart from a check that failed', () => {
    expect(isTurnstileCancel(turnstileCancelled())).toBe(true);
    expect(isTurnstileCancel(new Error('turnstile'))).toBe(false);
    expect(isTurnstileCancel(new Error('turnstile timeout'))).toBe(false);
    expect(isTurnstileCancel(undefined)).toBe(false);
  });

  it('the sheet has a Cancel button, and Android back cancels too, while it is shown', () => {
    const s = src('TurnstileToken.tsx');
    expect(s).toMatch(/label="Cancel"|>\s*Cancel\s*</);
    expect(s).toContain('finish({ error: turnstileCancelled() })');
    expect(s).toMatch(/BackHandler\.addEventListener\('hardwareBackPress'/);
  });

  it('after a cancel both steps stay as they were: no error hint', () => {
    expect(src('PhoneStep.tsx')).toMatch(
      /if \(isTurnstileCancel\(err\)\) return;|isTurnstileCancel\(err\)\) \{\s*\/\//,
    );
    expect(src('CodeStep.tsx')).toMatch(/isTurnstileCancel\(err\)/);
  });
});

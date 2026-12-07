import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SECURITY_CHECK_RETRY_AFTER_MS } from '@mygronext/shared';

const src = (f: string) => readFileSync(join(import.meta.dirname, '..', 'src', 'login', f), 'utf8');
const root = (f: string) => readFileSync(join(import.meta.dirname, '..', f), 'utf8');

/**
 * Token warm-up (07-12-2026): the check starts when a step appears; the tap uses a ready token.
 * The warmer itself is tested by behaviour in packages/shared/test/token-warmer.test.ts; these
 * are wiring checks (React Native components are not run in node).
 */
describe('security check warm-up (app)', () => {
  it('the number step and the code step warm the check when they appear', () => {
    for (const f of ['PhoneStep.tsx', 'CodeStep.tsx'])
      expect(src(f)).toMatch(
        /useEffect\(\(\) => \{\s*turnstile\.current\?\.warm\(\);\s*\}, \[turnstile\]\);/,
      );
  });

  it('the token component hands out warmed tokens through the shared TokenWarmer', () => {
    const s = src('TurnstileToken.tsx');
    expect(s).toContain("import { TokenWarmer, type WarmRun } from '@mygronext/shared';");
    expect(s).toMatch(
      /get: \(\) => \(isDev\(\) \? Promise\.resolve\('fake-pass'\) : getWarmer\(\)\.take\(\)\)/,
    );
    // Stopped when the component goes (no check keeps running after sign-in).
    expect(s).toMatch(/warmer\.current\?\.stop\(\)/);
    // Every check reloads the page under a new key (one page load = one token, as before).
    expect(s).toMatch(/seq\.current \+= 1;\s*setRun\(seq\.current\);/);
  });

  it('a background check that needs interaction is dropped, so the sheet never shows before the tap', () => {
    expect(src('TurnstileToken.tsx')).toMatch(
      /m\.kind === 'interactive' && pending\.current && !pending\.current\.wanted\(\)\)[\s\S]{0,140}finish\(\{ error: new Error\('turnstile'\) \}\)/,
    );
  });

  it('waiting shows "Checking security…" and a Retry after 10 s; never a request without a token', () => {
    const s = src('PhoneStep.tsx');
    expect(SECURITY_CHECK_RETRY_AFTER_MS).toBe(10_000);
    expect(s).toContain('Checking security…');
    expect(s).toMatch(/setTimeout\(\(\) => setSlow\(true\), SECURITY_CHECK_RETRY_AFTER_MS\)/);
    expect(s).toMatch(/<LinkButton label="Retry" onPress=\{retryCheck\} \/>/);
    // The request goes through requestCode (auth/get-code.ts), which never sends one without
    // a Turnstile token or an attestation proof (test/get-code.test.ts).
    expect(s).toMatch(
      /await requestCode\(digits, turnstile\.current, attestor, \{ onTurnstileWait: setChecking \}\);/,
    );
    expect(s).not.toMatch(/requestOtp\(/);
  });

  it('over-the-air safe: no new native module and no native setting changed', () => {
    const pkg = JSON.parse(root('package.json')) as { dependencies: Record<string, string> };
    // The warm-up uses only react-native-webview, which the 1.0.1 runtime already has.
    expect(pkg.dependencies['react-native-webview']).toBeDefined();
    expect(src('TurnstileToken.tsx')).not.toMatch(/from 'expo-|requireNativeModule/);
  });
});

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = (f: string) => readFileSync(join(__dirname, '..', 'src', f), 'utf8');

describe('start-up screen (owner 07-12-2026: the first loading screen on an old Android phone)', () => {
  it('App shows the BootScreen while fonts load or the session is read, not a bare spinner', () => {
    const app = src('App.tsx');
    expect(app).toMatch(/!fontsLoaded \|\| state\.status === 'loading'\) return <BootScreen \/>/);
    expect(app).not.toContain('ActivityIndicator');
  });
  it('BootScreen: the logo centred on white, no text (fonts not loaded), spinner only when slow', () => {
    const boot = src('security/BootScreen.tsx');
    expect(boot).toContain("mygronext-lockup-light.png");
    expect(boot).toContain('backgroundColor: ink.white');
    expect(boot).toMatch(/justifyContent: 'center'/);
    expect(boot).not.toMatch(/<Text/);
    expect(boot).toMatch(/BOOT_SPINNER_DELAY_MS = 700/);
    expect(boot).toMatch(/slow && <ActivityIndicator/);
    expect(boot).toContain('accessibilityLabel="Opening myGroNext"');
  });
});

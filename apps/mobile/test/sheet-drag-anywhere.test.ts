import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { rnMock } from './rn-shim';

// Owner 12-12-2026 (Switch store: "swipe up and down is not working"): a sheet whose list fits
// drags from anywhere; a list that scrolls keeps the drag on the head.
vi.mock('react-native', () => ({ ...rnMock(), processColor: (c: unknown) => c }));

const read = (f: string) => readFileSync(join(__dirname, '..', 'src', f), 'utf8');

describe('sheet drag from anywhere when the list fits', () => {
  it('listFits: content no taller than its box (1 pt slack); an unmeasured box never fits', async () => {
    const { listFits, inDragZone } = await import('../src/ui/Sheet');
    expect(listFits(300, 400)).toBe(true);
    expect(listFits(401, 400)).toBe(true);
    expect(listFits(450, 400)).toBe(false);
    expect(listFits(0, 0)).toBe(false);
    // the whole sheet is the drag zone when it fits (depth Infinity), never above its top
    expect(inDragZone(900, 300, Infinity)).toBe(true);
    expect(inDragZone(200, 300, Infinity)).toBe(false);
  });
  it('the panel widens its drag zone from the list, and Switch store uses the sheet list', () => {
    const sheet = read('ui/Sheet.tsx');
    expect(sheet).toMatch(/fitRef\.current \? Infinity : live\.current\.dragArea/);
    expect(sheet).toMatch(/scrollEnabled=\{props\.scrollEnabled !== false && !fits\}/);
    const fs = read('home/FirmSwitch.tsx');
    expect(fs).toMatch(/<SheetScroll keyboardShouldPersistTaps="handled"/);
    expect(fs).not.toMatch(/<ScrollView/);
  });
});

describe('the floating bar on Android: no square ripple (owner 12-12-2026)', () => {
  it('the pill and rail tabs turn the Android ripple off', () => {
    const src = read('account/TabBar.tsx');
    expect(src.match(/android_ripple=\{NO_RIPPLE\}/g)?.length).toBe(2);
  });
});

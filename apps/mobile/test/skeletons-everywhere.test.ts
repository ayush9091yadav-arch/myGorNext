import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Ruling 445: every first load shows grey placeholders shaped like the screen, not a spinner or
// a "Loading…" line. These screens hold hooks, so the loading branch is read from the source (as
// the other screen tests do); the shapes themselves are rendered in home-polish.test.ts.
const src = (p: string) => readFileSync(join(import.meta.dirname, '../src', p), 'utf8');

const CASES: [string, string, RegExp, RegExp][] = [
  [
    'Documents',
    'account/DocumentsScreen.tsx',
    /<Notice q=\{q\} loading=\{<SkeletonListRows rows=\{6\} thumb=\{false\} \/>\} \/>/,
    /Loading your account figures/,
  ],
  [
    'Notifications',
    'account/NotificationsScreen.tsx',
    /state === 'loading' \? \(\s*<SkeletonListRows rows=\{4\} thumb=\{false\} figure=\{false\} \/>/,
    /<Text style=\{n\.meta\}>Loading…<\/Text>/,
  ],
  [
    'Report a problem',
    'account/ReportScreen.tsx',
    /state === 'loading' \? \(\s*<SkeletonListRows rows=\{3\} thumb=\{false\} figure=\{false\} \/>/,
    /<Text style=\{q\.meta\}>Loading…<\/Text>/,
  ],
  [
    'Wish List',
    'wishlist/WishlistScreen.tsx',
    /state === 'loading' \? \(\s*<SkeletonListRows rows=\{3\} \/>/,
    /Loading your Wish List/,
  ],
  [
    'Brand store',
    'shop/BrandStoreScreen.tsx',
    /<CatalogueNotice q=\{q\} loading=\{<SkeletonProductGrid cards=\{6\} \/>\} \/>/,
    /Loading the catalogue/,
  ],
];

describe('skeletons on the remaining screens (Ruling 445)', () => {
  it.each(CASES)('%s: the first load is a skeleton, the old line is gone', (_, file, now, old) => {
    const s = src(file);
    expect(s).toMatch(now);
    expect(s).not.toMatch(old);
    expect(s).toMatch(/from '\.\.\/ui\/Skeleton'/);
  });

  it('the pulse stays still for Reduce Motion, and says "Loading" once', () => {
    const s = src('ui/Skeleton.tsx');
    expect(s).toMatch(/if \(reduce\) return;/);
    // one shared clock, started by the first fade and stopped by the last
    expect(s).toMatch(/users > 1\) return;/);
    expect(s.match(/new Animated\.Value/g)).toHaveLength(1);
    expect(s).toMatch(/accessibilityLabel=\{label\}/);
  });
});

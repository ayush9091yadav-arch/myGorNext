import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Owner 12-12-2026 ("this part takes time to load in product"): the rails under a product came
 * after three reads one after the other (the product, the item group's whole list for the
 * brand's slug, then the brand rail's list). The similar read now starts with the product read,
 * the brand rail's read as soon as the product is in (its own brand slug), and nothing waits on
 * the group list.
 */
const src = readFileSync(join(__dirname, '../src/shop/ProductScreen.tsx'), 'utf8');
const rails = src.slice(
  src.indexOf('function ProductRails('),
  src.indexOf('/** Ruling 415: the key specs'),
);

describe('product page rails load without a waterfall', () => {
  it('the similar read starts on the screen with the product read', () => {
    const screen = src.slice(src.indexOf('export function ProductScreen('));
    const product = screen.indexOf('useAccountQuery(productPath(id), ProductResponse)');
    const similar = screen.indexOf('useAccountQuery(similarPath(id), SimilarResponse)');
    expect(product).toBeGreaterThan(-1);
    expect(similar).toBeGreaterThan(product);
    expect(similar - product).toBeLessThan(300);
    expect(screen).toContain('<ProductRails p={p} nav={nav} like={like} />');
  });

  it('nothing waits on the item group list; it is read only without a brand slug', () => {
    expect(rails).not.toMatch(/if \(!group/);
    expect(rails).not.toContain('productsPath({ group');
    expect(rails).toContain('useAccountQuery(railGroupPath(p), ProductsResponse)');
    expect(rails).toContain('railBrandSlug(p,');
  });

  it('the brand rail reads its list as soon as the brand slug is known (no rail fetch after a gate)', () => {
    expect(rails).toContain(
      'useAccountQuery(brandRail ? productsPath(brandRail.query) : null, ProductsResponse)',
    );
    expect(rails).not.toContain('<RailFetch');
  });

  it('each rail holds a skeleton while its read is on its way; Recently viewed never waits', () => {
    expect(rails).toMatch(
      /s\.state === 'loading' \? \(\s*<RailsLoading rails=\{brandWait \? 2 : 1\} \/>/,
    );
    expect(rails).toContain('{brandWait && <RailsLoading rails={1} />}');
    expect(rails).not.toMatch(/return null/);
    expect(rails).toContain('{!brand && <RecentlyViewed p={p} nav={nav} />}');
  });
});

import { useEffect, useState } from 'react';
import {
  HomeRecentResponse,
  INVALIDATES,
  PREFETCH_MAX,
  RECENT_PATH,
  type KeepShoppingGroup,
  type ProductCard as Card,
} from '@mygronext/shared';
import { SectionHeader } from '../account/ui';
import { peekAccountCache, queryCache, useAccountQuery } from '../account/useAccountQuery';
import { useMe } from '../session';
import { usage } from '../usage';
import { Photo, ProductCard } from './ProductCard';
import { listHash, productHash } from './useCatalogue';
import './catalogue.css';
import './recent.css';

/**
 * Product views reach the API as usage events, sent every 30 s. When Home opens with a view
 * still waiting, it is sent first and only then are the rows read (a copy held in memory shows
 * meanwhile), so the product just looked at is in "Your recently viewed items". Answers whether
 * the rows may be read now.
 */
function useFreshViews(): boolean {
  const [ready, setReady] = useState(() => !usage.pending().some((e) => e.kind === 'product_view'));
  useEffect(() => {
    if (ready) return;
    let live = true;
    void usage.flush().finally(() => {
      if (!live) return;
      queryCache.invalidate(...INVALIDATES.productViewed);
      setReady(true);
    });
    return () => {
      live = false;
    };
  }, [ready]);
  return ready;
}

/** One "Keep shopping for" card: the group's name and four product thumbnails (2 × 2). */
function KeepCard({ g }: { g: KeepShoppingGroup }) {
  const href = listHash({ group: g.group.slug });
  const id = `ks-${g.group.slug}`;
  return (
    <li className="ks-card" aria-labelledby={id}>
      <a id={id} className="ks-name" href={href}>
        {g.group.name}
      </a>
      <ul className="ks-thumbs">
        {g.products.map((p) => (
          <li key={p.id}>
            <a href={productHash(p.id)} aria-label={p.name} title={p.name}>
              <Photo id={p.photo?.id} alt="" />
            </a>
          </li>
        ))}
      </ul>
    </li>
  );
}

function KeepShopping({ groups }: { groups: readonly KeepShoppingGroup[] }) {
  if (groups.length === 0) return null;
  return (
    <section className="mod rail-mod ks-mod" aria-labelledby="h-keep">
      <SectionHeader id="h-keep" title="Keep shopping for" />
      <ul className="ks-list">
        {groups.map((g) => (
          <KeepCard key={g.group.slug} g={g} />
        ))}
      </ul>
    </section>
  );
}

function RecentlyViewed({ items }: { items: readonly Card[] }) {
  if (items.length === 0) return null;
  return (
    <section className="mod rail-mod" aria-labelledby="h-viewed">
      <SectionHeader id="h-viewed" title="Your recently viewed items" />
      <ul className="prail" aria-label="Your recently viewed items">
        {items.map((p, i) => (
          <ProductCard key={p.id} p={p} prefetch={i < PREFETCH_MAX} />
        ))}
      </ul>
    </section>
  );
}

/**
 * Ruling 406 on Home: "Keep shopping for" (groups browsed lately and not ordered since) and
 * "Your recently viewed items". The person's own, in this firm. Each row renders nothing when it
 * is empty; nothing at all while the first read is on its way or when it fails (a copy held in
 * memory shows at once, so there is no flash).
 */
export function RecentRows() {
  const ready = useFreshViews();
  const firmId = useMe().firm.id;
  const q = useAccountQuery(ready ? RECENT_PATH : null, HomeRecentResponse);
  const d =
    q.state === 'ok'
      ? q.data
      : ready
        ? undefined
        : peekAccountCache<HomeRecentResponse['data']>(RECENT_PATH, firmId);
  if (!d) return null;
  return (
    <>
      <KeepShopping groups={d.keepShopping} />
      <RecentlyViewed items={d.recentlyViewed} />
    </>
  );
}

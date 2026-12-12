import { useContext, useState } from 'react';
import { useReadable } from '../ui/Readable';
import { StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../ui/Press';
import { EdgeScroll, Band } from '../ui/Bleed';
import {
  cardList,
  WISHLIST_UNLISTED_TEXT,
  WishlistResponse,
  wishRowOf,
  wishlistErrorText,
  type WishItem,
  type Wishlist,
  CANT_REACH_TEXT,
} from '@mygronext/shared';
import { ApiError, apiPost, request } from '../api/client';
import { Icon } from '../account/icons';
import { useAccountQuery } from '../account/useAccountQuery';
import { queryCache } from '../offline/cache';
import { OrderingContext, keptOnPhone } from '../ordering/context';
import { Block, o } from '../ordering/ui';
import { BadgeList, badgeWords } from '../shop/Badges';
import {
  BackRow,
  CATEGORY_GLYPH,
  CardPrice,
  ClampedName,
  Photo,
  SpecText,
  WholePrice,
  u,
} from '../shop/ui';
import { fontFamily, t, TARGET } from '../theme';
import { EmptyState } from '../ui/EmptyState';
import { SkeletonListRows } from '../ui/Skeleton';
import { pressedFx } from '../ui/ds';

/**
 * The Wish List on the phone (Ruling 400): the server's list, through the query cache (`/wishlist`,
 * kept encrypted for offline reading and wiped with every other copy on log out, a 401 and a
 * firm switch). A change needs a connection: offline it says so and nothing is kept to send
 * later (only cart changes wait on the phone, Ruling 396).
 */
const PATH = '/wishlist';

/** H2 (UX review 09-12-2026): no answer from myGroNext, the neutral words. */
export const OFFLINE_TEXT = CANT_REACH_TEXT;

export const wishErrorText = (err: unknown): string =>
  err instanceof ApiError && err.code === 'network'
    ? OFFLINE_TEXT
    : wishlistErrorText(err instanceof ApiError ? err.code : undefined);

function keep(r: WishlistResponse): Wishlist {
  queryCache.set(PATH, { data: r, asOf: r.asOf });
  return r.data;
}

export const wishlistApi = {
  async add(productId: string): Promise<Wishlist> {
    if (queryCache.getStatus().offline) throw new ApiError('network', 0);
    return keep(await apiPost(PATH, { productId }, WishlistResponse));
  },
  async remove(rowId: string): Promise<Wishlist> {
    if (queryCache.getStatus().offline) throw new ApiError('network', 0);
    return keep(await request('DELETE', `${PATH}/${encodeURIComponent(rowId)}`, WishlistResponse));
  },
};

export const useWishlist = () => useAccountQuery(PATH, WishlistResponse);

/** The product page's "Add to Wish List", hook-free. */
export function WishButtonView({
  on,
  busy,
  error,
  onPress,
}: {
  on: boolean;
  busy: boolean;
  error: string;
  onPress: () => void;
}) {
  return (
    <View style={w.btnWrap}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={on ? 'Remove from your Wish List' : 'Add to Wish List'}
        accessibilityState={{ selected: on, busy, disabled: busy }}
        disabled={busy}
        onPress={onPress}
        style={({ pressed }) => [w.btn, pressed && w.btnOn]}
      >
        <Icon name="heart" size={20} color={on ? t.red700 : t.ink900} filled={on} />
        <Text style={w.btnText}>{on ? 'On your Wish List' : 'Add to Wish List'}</Text>
      </Pressable>
      {error !== '' && (
        <Text style={o.error} accessibilityRole="alert">
          {error}
        </Text>
      )}
    </View>
  );
}

/**
 * Product page redesign (owner 11-12-2026): the heart alone in the page's top bar, red and filled
 * when the product is on the Wish List. A problem's words go to `onError` (the page shows them).
 */
export function WishHeartView({
  on,
  busy,
  onPress,
}: {
  on: boolean;
  busy: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={on ? 'Remove from your Wish List' : 'Add to Wish List'}
      accessibilityState={{ selected: on, busy, disabled: busy }}
      disabled={busy}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => [w.heart, pressed && pressedFx]}
    >
      <Icon name="heart" size={22} color={on ? t.red700 : t.ink900} filled={on} />
    </Pressable>
  );
}

/** The product page's heart, with its state from the list. */
export function WishButton({
  productId,
  icon = false,
  onError,
}: {
  productId: string;
  /** The top bar's heart alone (no words). */
  icon?: boolean;
  onError?: (text: string) => void;
}) {
  const q = useWishlist();
  const row = wishRowOf(q.data, productId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const toggle = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (row) await wishlistApi.remove(row.id);
      else await wishlistApi.add(productId);
    } catch (err) {
      setError(wishErrorText(err));
      onError?.(wishErrorText(err));
    } finally {
      setBusy(false);
    }
  };
  if (icon) return <WishHeartView on={row !== null} busy={busy} onPress={() => void toggle()} />;
  return (
    <WishButtonView on={row !== null} busy={busy} error={error} onPress={() => void toggle()} />
  );
}

/** One row, hook-free: photo, name, price (price roles), Add to cart (order roles), Remove. */
export function WishRowView({
  item,
  busy,
  mayAdd,
  added,
  onOpen,
  onAdd,
  onRemove,
}: {
  item: WishItem;
  busy: boolean;
  /** A role that may order, with ordering on. */
  mayAdd: boolean;
  added: boolean;
  onOpen: (productId: string) => void;
  onAdd: () => void;
  onRemove: () => void;
}) {
  const p = item.product;
  const priced = item.listed && (item.price?.amountInclGst ?? null) !== null;
  const id = p.id;
  return (
    <View style={w.row} accessibilityLabel={p.name}>
      <Pressable
        accessibilityRole={id !== null ? 'link' : undefined}
        accessibilityLabel={
          id !== null ? `Open ${p.name}${badgeWords(cardList(item.badges))}` : undefined
        }
        disabled={id === null}
        onPress={() => id !== null && onOpen(id)}
        style={({ pressed }) => [w.thumb, !item.listed && w.gone, pressed && pressedFx]}
      >
        <Photo id={p.photo?.id} glyph={CATEGORY_GLYPH[p.category]} label={p.name} />
        {/* Ruling 408: the product's first two badges. */}
        <BadgeList list={cardList(item.badges)} variant="card" />
      </Pressable>
      <View style={w.main}>
        {p.brand !== '' && <Text style={w.brand}>{p.brand}</Text>}
        <ClampedName style={w.name} lines={3}>
          {p.name}
        </ClampedName>
        {/* Ruling 424: the key-spec line, as on a product card */}
        {p.specLine && <SpecText line={p.specLine} style={u.spec} />}
        {item.listed ? (
          <CardPrice p={item} size={22} />
        ) : (
          <Text style={w.goneText}>{WISHLIST_UNLISTED_TEXT}</Text>
        )}
        <View style={w.controls}>
          {mayAdd && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Add ${p.name} to cart`}
              accessibilityState={{ disabled: busy || !priced }}
              disabled={busy || !priced}
              onPress={onAdd}
              style={({ pressed }) => [w.add, (busy || !priced) && o.off, pressed && pressedFx]}
            >
              <Text style={w.addText}>Add to cart</Text>
            </Pressable>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Remove ${p.name}`}
            disabled={busy}
            onPress={onRemove}
            hitSlop={8}
          >
            <Text style={o.link}>Remove</Text>
          </Pressable>
        </View>
        {added && <Text style={w.added}>Added to your cart.</Text>}
      </View>
    </View>
  );
}

/** The list, hook-free. */
export function WishlistView({
  list,
  error,
  busyId,
  addedId,
  mayAdd,
  onOpen,
  onAdd,
  onRemove,
  onShop,
}: {
  /** Ruling 429: the empty list's "Go to Shop" (absent: no button). */
  onShop?: () => void;
  list: Wishlist;
  error: string;
  busyId: string | null;
  addedId: string | null;
  mayAdd: boolean;
  onOpen: (productId: string) => void;
  onAdd: (item: WishItem) => void;
  onRemove: (item: WishItem) => void;
}) {
  const n = list.items.length;
  // home-hero redesign (owner 11-12-2026): prices in whole rupees, as Home's tiles
  return (
    <WholePrice.Provider value>
      <Band style={o.head}>
        <Text style={o.title} accessibilityRole="header">
          Your Wish List
        </Text>
        {n > 0 && (
          <Text style={o.sub}>
            {n} {n === 1 ? 'product' : 'products'}
          </Text>
        )}
      </Band>
      {error !== '' && (
        <Block>
          <Text style={o.error} accessibilityRole="alert">
            {error}
          </Text>
        </Block>
      )}
      {n === 0 ? (
        <Block>
          <EmptyState kind="wishlist" onGo={onShop} />
        </Block>
      ) : (
        <Block label="Products on your Wish List">
          {list.items.map((i) => (
            <WishRowView
              key={i.id}
              item={i}
              busy={busyId === i.id}
              added={addedId === i.id}
              mayAdd={mayAdd}
              onOpen={onOpen}
              onAdd={() => onAdd(i)}
              onRemove={() => onRemove(i)}
            />
          ))}
        </Block>
      )}
    </WholePrice.Provider>
  );
}

/** The Wish List page over the You tab (Ruling 400). */
export function WishlistScreen({
  onBack,
  openProduct,
  onShop,
}: {
  onBack: () => void;
  openProduct?: (id: string) => void;
  onShop?: () => void;
}) {
  const readable = useReadable();
  const q = useWishlist();
  const ordering = useContext(OrderingContext);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [addedId, setAddedId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const run = async (i: WishItem, fn: () => Promise<string | null>) => {
    if (busyId) return;
    setBusyId(i.id);
    setError('');
    try {
      const bad = await fn();
      if (bad) setError(bad);
    } catch (err) {
      setError(wishErrorText(err));
    } finally {
      setBusyId(null);
    }
  };
  return (
    <EdgeScroll style={o.scroll} contentContainerStyle={readable(o.gap)}>
      <BackRow join label="You" onPress={onBack} />
      {q.state === 'ok' && q.data ? (
        <WishlistView
          list={q.data}
          error={error}
          busyId={busyId}
          addedId={addedId}
          mayAdd={ordering !== null}
          onShop={onShop}
          onOpen={(id) => openProduct?.(id)}
          onAdd={(i) =>
            void run(i, async () => {
              if (!ordering || i.product.id === null) return null;
              // The cart's own add: offline it waits on the phone with the other cart changes.
              const bad = await ordering.add(i.product.id, 1);
              if (bad === null || keptOnPhone(bad)) setAddedId(i.id);
              return keptOnPhone(bad) ? null : bad;
            })
          }
          onRemove={(i) =>
            void run(i, async () => {
              await wishlistApi.remove(i.id);
              return null;
            })
          }
        />
      ) : q.state === 'loading' ? (
        <SkeletonListRows rows={3} />
      ) : (
        <Band style={w.noticeBox}>
          <Text style={o.error}>Your Wish List could not be loaded.</Text>
          <Pressable accessibilityRole="button" onPress={q.retry}>
            <Text style={o.link}>Try again</Text>
          </Pressable>
        </Band>
      )}
    </EdgeScroll>
  );
}

const w = StyleSheet.create({
  btnWrap: { marginTop: 12, gap: 6 },
  heart: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 44,
    paddingHorizontal: 18,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: t.line300,
    backgroundColor: t.surface,
  },
  // owner 12-12-2026: no grey press tint
  btnOn: {},
  btnText: { fontFamily: fontFamily.medium, fontSize: 15, color: t.ink900 },
  row: {
    flexDirection: 'row',
    gap: 12,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
  },
  thumb: { width: 84 },
  gone: { opacity: 0.55 },
  main: { flex: 1, gap: 3 },
  brand: {
    fontFamily: fontFamily.semibold,
    fontSize: 12,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: t.ink700,
  },
  name: { fontFamily: fontFamily.medium, fontSize: 15, lineHeight: 20, color: t.ink900 },
  goneText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.red700 },
  controls: { flexDirection: 'row', alignItems: 'center', gap: 16, marginTop: 8 },
  add: {
    minHeight: TARGET, // review P0 point 10 (was 36)
    paddingHorizontal: 16,
    borderRadius: 999,
    backgroundColor: t.btnPrimary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.ink900 },
  added: { fontFamily: fontFamily.medium, fontSize: 13, color: t.green700 },
  notice: {
    padding: 16,
    fontFamily: fontFamily.regular,
    fontSize: 15,
    color: t.ink700,
    backgroundColor: t.surface,
  },
  noticeBox: { gap: 8, padding: 16, backgroundColor: t.surface },
});

import { Turn } from '../ui/Turn';
import { BarFill } from '../ui/Fill';
import { foldNext } from '../ui/motion';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Linking,
  StyleSheet,
  Text,
  View,
  type ScrollViewInstance,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { Pressable } from '../ui/Press';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import {
  ProductResponse,
  SCHEME_ITEMS_FIRST,
  SCHEME_KIND_LOOK,
  SCHEME_PAGE_WORDS,
  SCHEME_USAGE_CODE,
  SCHEME_WORDS,
  SchemeResponse,
  blockMeter,
  freeItemProductId,
  ledgerDays,
  ledgerLineLabel,
  productPath,
  rewardBadges,
  rewardCardView,
  schemeCardView,
  schemeCountdown,
  schemeIcon,
  schemePhotosOf,
  schemeRupees,
  schemeShoppable,
  schemeStats,
  schemeTags,
  schemeTeaser,
  slabTrack,
  supportView,
  type SchemeDetail,
  type SchemeItemView,
  type SchemeLedgerLine,
  type SchemeLineEffect,
} from '@mygronext/shared';
import { Band, EdgeScroll } from '../ui/Bleed';
import { useReadable } from '../ui/Readable';
import { usePaneGrid } from '../ui/PaneWidth';
import { GRID_GAP, gridCellPct } from '../ui/layout';
import { h } from '../account/HomeScreen';
import { Icon, type IconName } from '../account/icons';
import { AsOf, PageHead, SectionHeader, s as ui } from '../account/ui';
import { useAccountQuery } from '../account/useAccountQuery';
import { SkeletonListRows } from '../ui/Skeleton';
import { Photo, ProductTile, productGlyph, u } from '../shop/ui';
import { fontFamily, hero, r, t, TARGET } from '../theme';
import { recordUsage } from '../usage';
import { SchemeGallery } from './SchemePhotos';
import { pressedFx } from '../ui/ds';

/**
 * The scheme screen, v2 (owner 04-12-2026: "opening a scheme page should be very nice, it looks
 * bland"), the web's page in the app's parts: a hero in the kind's tone (amber buy X get Y, blue
 * target, green price support) with the countdown and what the scheme gives; the progress drawn
 * for its kind; compact figures; the reward and its status; product cards; the tracking as a
 * timeline by day; the terms folded; "Shop scheme products" at the foot while the products are
 * out of view. One full-width page on every window (no panes). Every figure is the API's.
 */

const EFFECT_ICON: Readonly<Record<SchemeLineEffect, IconName>> = {
  counted: 'invoice',
  returned: 'goodsReturn',
  free_piece: 'gift',
  earned: 'creditNote',
  adjusted: 'creditNote',
};

/** The tone's ink on its band (11:1 or more on the pale end). */
const TONE_INK = ['#5B3D00', '#1F4466', '#17543A'] as const;

/** Room kept under the page for the floating button. */
const CTA_ROOM = 84;

export function SchemeScreen({
  code,
  onBack,
  openProduct,
  may = true,
}: {
  code: string;
  onBack: () => void;
  openProduct?: (id: string) => void;
  may?: boolean;
}) {
  const readable = useReadable();
  const q = useAccountQuery(may ? `/schemes/${code}?page=1&pageSize=24` : null, SchemeResponse);
  const d = q.state === 'ok' ? q.data : undefined;
  const seen = useRef(false);
  useEffect(() => {
    if (!d || seen.current) return;
    seen.current = true;
    if (SCHEME_USAGE_CODE.test(d.code)) recordUsage('scheme_view', d.code);
  }, [d]);
  const scroll = useRef<ScrollViewInstance>(null);
  const itemsY = useRef<number | null>(null);
  const [atItems, setAtItems] = useState(false);
  const shoppable = d !== undefined && schemeShoppable(d);
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const y = itemsY.current;
    if (y === null) return;
    const { contentOffset, layoutMeasurement } = e.nativeEvent;
    const now = contentOffset.y + layoutMeasurement.height > y + 120;
    if (now !== atItems) setAtItems(now);
  };
  const shopNow = () => {
    if (itemsY.current !== null) scroll.current?.scrollTo({ y: itemsY.current, animated: true });
  };
  return (
    <View style={m.screen}>
      <EdgeScroll
        ref={scroll}
        style={h.scroll}
        contentContainerStyle={readable([h.body, shoppable && { paddingBottom: CTA_ROOM }])}
        onScroll={shoppable ? onScroll : undefined}
        scrollEventThrottle={shoppable ? 48 : undefined}
      >
        <PageHead title="Scheme" onBack={onBack} backLabel={SCHEME_WORDS.back} />
        {!may || q.state === 'not_found' ? (
          <Band style={ui.sheet}>
            <Text style={m.empty}>{SCHEME_WORDS.gone}</Text>
          </Band>
        ) : q.state === 'loading' ? (
          <Band style={ui.sheet}>
            <SkeletonListRows rows={4} thumb={false} />
          </Band>
        ) : q.state === 'stale' ? (
          <Band style={ui.sheet}>
            <Text style={m.empty}>{SCHEME_WORDS.stale}</Text>
          </Band>
        ) : q.state === 'error' || q.state === 'not_synced' ? (
          <Band style={ui.sheet}>
            <View style={m.errorBox}>
              <Text style={m.empty}>{SCHEME_WORDS.loadError}</Text>
              <Pressable
                accessibilityRole="button"
                onPress={q.retry}
                style={({ pressed }) => [m.link, pressed && pressedFx]}
              >
                <Text style={m.linkText}>{SCHEME_WORDS.retry}</Text>
              </Pressable>
            </View>
          </Band>
        ) : null}
        {d && (
          <SchemeBody
            d={d}
            code={code}
            openProduct={openProduct}
            onItemsAt={(y) => (itemsY.current = y)}
          />
        )}
        {q.asOf && <AsOf asOf={q.asOf} />}
      </EdgeScroll>
      {shoppable && !atItems && (
        <View style={m.ctaWrap} pointerEvents="box-none">
          <Pressable
            accessibilityRole="button"
            onPress={shopNow}
            style={({ pressed }) => [m.cta, pressed && m.ctaPressed]}
          >
            <Icon name="shop" size={20} color={t.btnText} />
            <Text style={m.ctaText}>{SCHEME_PAGE_WORDS.shopCta}</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

/** The page below the head. Pure apart from the product reads. */
export function SchemeBody({
  d,
  code,
  openProduct,
  onItemsAt,
}: {
  d: SchemeDetail;
  code: string;
  openProduct?: (id: string) => void;
  onItemsAt?: (y: number) => void;
}) {
  const reward = rewardCardView(d);
  return (
    <>
      <Hero d={d} />
      {reward && (
        <Band style={ui.sheet}>
          <View style={m.rwHead}>
            <Text style={m.secTitle} accessibilityRole="header">
              {SCHEME_PAGE_WORDS.yourReward}
            </Text>
            <View
              style={[
                m.status,
                reward.status === 'confirmed' && m.statusOk,
                reward.status === 'settled' && m.statusDone,
              ]}
            >
              <Icon
                name={reward.status === 'pending' ? 'clock' : 'check'}
                size={14}
                color={
                  reward.status === 'settled'
                    ? t.surface
                    : reward.status === 'confirmed'
                      ? t.green700
                      : t.amber800
                }
              />
              <Text
                style={[
                  m.statusText,
                  reward.status === 'confirmed' && m.statusTextOk,
                  reward.status === 'settled' && m.statusTextDone,
                ]}
              >
                {reward.pill}
              </Text>
            </View>
          </View>
          <View style={m.rwBody}>
            <ToneTile tone={SCHEME_KIND_LOOK[d.kind].tone} size={44}>
              <Icon
                name={schemeIcon(d)}
                size={22}
                color={TONE_INK[SCHEME_KIND_LOOK[d.kind].tone]}
              />
            </ToneTile>
            <View style={m.flex}>
              {reward.choice && <Text style={m.rwChoice}>{reward.choice}</Text>}
              {reward.what && <Text style={m.rwWhat}>{reward.what}</Text>}
              {reward.waiting && <Text style={m.note}>{reward.waiting}</Text>}
            </View>
          </View>
        </Band>
      )}
      <View onLayout={(e) => onItemsAt?.(e.nativeEvent.layout.y)}>
        <Band style={ui.sheet}>
          <View style={m.secRow}>
            <Text style={m.secTitle} accessibilityRole="header">
              {SCHEME_WORDS.whatToBuy}
            </Text>
            {d.items.total > 0 && (
              <Text style={m.note}>
                {d.items.total} {d.items.total === 1 ? 'product' : 'products'}
              </Text>
            )}
          </View>
          <WhatToBuy d={d} code={code} openProduct={openProduct} />
        </Band>
      </View>
      <Band style={ui.sheet}>
        <SectionHeader title={SCHEME_WORDS.tracking} />
        <Text style={m.note}>{SCHEME_WORDS.trackingNote}</Text>
        <Timeline lines={d.lines} />
      </Band>
      <Terms terms={d.terms} />
    </>
  );
}

// ---------------------------------------------------------------- hero

/** A square in the kind's tone (a soft diagonal wash), holding an icon or a photo. */
function ToneTile({
  tone,
  size,
  children,
}: {
  tone: 0 | 1 | 2;
  size: number;
  children: ReactNode;
}) {
  return (
    <View style={[m.toneTile, { width: size, height: size }]}>
      <Wash tone={tone} id={`tt${tone}`} />
      {/* over the wash on every platform (the web paints a positioned layer above the rest) */}
      <View style={m.over}>{children}</View>
    </View>
  );
}

/** The kind's tone as a diagonal wash filling its parent. */
function Wash({ tone, id }: { tone: 0 | 1 | 2; id: string }) {
  const c = hero.tones[tone] ?? hero.tones[0];
  return (
    <Svg style={StyleSheet.absoluteFill} width="100%" height="100%" preserveAspectRatio="none">
      <Defs>
        <LinearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={c.from} />
          <Stop offset="1" stopColor={c.to} />
        </LinearGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${id})`} />
    </Svg>
  );
}

export function Hero({ d }: { d: SchemeDetail }) {
  const v = schemeCardView(d);
  const tone = SCHEME_KIND_LOOK[d.kind].tone;
  const ink = TONE_INK[tone];
  const cd = schemeCountdown(d);
  const icon = schemeIcon(d);
  const stats = schemeStats(d);
  const freeId = freeItemProductId(d);
  const free = useAccountQuery(freeId ? productPath(freeId) : null, ProductResponse);
  const freePhoto = free.state === 'ok' ? (free.data?.photo?.id ?? null) : null;
  const quiet = d.status !== 'active';
  return (
    <View style={m.heroCard}>
      <SchemeGallery photos={schemePhotosOf(d)} title={d.title} />
      <Band style={m.band}>
        <Wash tone={tone} id={`hb${tone}`} />
        {quiet && <View style={[StyleSheet.absoluteFill, m.bandQuiet]} />}
        <View style={m.bandArt} pointerEvents="none">
          <Icon name={icon} size={120} color={ink} />
        </View>
        <Text style={m.h1} accessibilityRole="header">
          {d.title}
        </Text>
        <View style={m.bandRow}>
          <View
            style={[
              m.clock,
              cd.tone === 'urgent' && m.clockUrgent,
              cd.tone === 'paused' && m.clockPaused,
              cd.tone === 'ended' && m.clockEnded,
            ]}
          >
            <Icon
              name={cd.tone === 'paused' ? 'pause' : 'clock'}
              size={16}
              color={
                cd.tone === 'urgent' || cd.tone === 'paused'
                  ? t.surface
                  : cd.tone === 'ended'
                    ? t.ink600
                    : t.ink900
              }
            />
            <Text
              style={[
                m.clockText,
                (cd.tone === 'urgent' || cd.tone === 'paused') && m.clockTextOn,
                cd.tone === 'ended' && m.clockTextEnded,
              ]}
            >
              {cd.text}
            </Text>
          </View>
          {schemeTags(d).map((x) => (
            <View key={x} style={m.tag}>
              <Text style={[m.tagText, { color: ink }]}>{x}</Text>
            </View>
          ))}
        </View>
      </Band>
      <Band style={m.heroBody}>
        <View style={m.teaser}>
          {freePhoto ? (
            <Photo id={freePhoto} style={m.teaserPhoto} />
          ) : (
            <ToneTile tone={tone} size={52}>
              <Icon name={icon} size={28} color={ink} />
            </ToneTile>
          )}
          <View style={m.flex}>
            <Text style={m.teaserText}>{schemeTeaser(d)}</Text>
            <Text style={m.note}>{v.validity}</Text>
          </View>
        </View>
        <Progress d={d} gap={v.gap} />
        {stats.length > 0 && (
          <View style={m.stats}>
            {stats.map((x) => (
              <View
                key={x.key}
                style={m.stat}
                accessible
                accessibilityLabel={`${x.label}: ${x.value}${x.sub ? `, ${x.sub}` : ''}`}
              >
                <Text style={m.statLabel}>{x.label}</Text>
                <Text
                  style={[m.statValue, x.tone === 'plus' && m.plus, x.tone === 'minus' && m.minus]}
                >
                  {x.value}
                </Text>
                {x.sub && <Text style={m.statSub}>{x.sub}</Text>}
              </View>
            ))}
          </View>
        )}
        {d.limit.scope !== 'none' && d.limit.units !== null && (
          <Text style={m.note}>
            {SCHEME_WORDS.limit}: up to {d.limit.units}
            {d.limit.counts === 'orders' ? ' orders' : ''}
            {d.limit.scope === 'per_partner_product' ? ' per product' : ''}
          </Text>
        )}
        {d.letterUrl !== null && (
          <Pressable
            accessibilityRole="link"
            onPress={() => void Linking.openURL(d.letterUrl ?? '')}
            style={({ pressed }) => [m.link, pressed && pressedFx]}
          >
            <Text style={m.linkText}>{SCHEME_WORDS.readLetter}</Text>
          </Pressable>
        )}
      </Band>
    </View>
  );
}

// ---------------------------------------------------------------- progress by kind

export function Progress({ d, gap }: { d: SchemeDetail; gap: string | null }) {
  const note =
    d.status === 'paused'
      ? SCHEME_PAGE_WORDS.pausedNote
      : d.status === 'ended'
        ? SCHEME_PAGE_WORDS.endedNote
        : null;
  const quiet = d.status !== 'active';
  const fill = quiet ? t.ink500 : t.green700;
  const meter = blockMeter(d);
  if (meter) {
    const b = rewardBadges(meter.done);
    const icon = schemeIcon(d);
    return (
      <View style={m.vis}>
        <Text style={m.big}>{gap ?? note}</Text>
        <View
          style={m.meter}
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel="This block"
          accessibilityValue={{ min: 0, max: meter.size, now: meter.filled, text: meter.label }}
        >
          {meter.cells === null ? (
            <View style={m.bar}>
              <BarFill
                style={[m.barFill, { backgroundColor: fill }]}
                fraction={Math.round(meter.fraction * 100) / 100}
              />
            </View>
          ) : (
            Array.from({ length: meter.cells }, (_, i) =>
              i === meter.size - 1 ? (
                <View key={i} style={[m.cell, m.cellGoal]}>
                  <Icon name={icon} size={16} color={t.amber800} />
                </View>
              ) : (
                <View
                  key={i}
                  style={[m.cell, i < meter.filled && { backgroundColor: fill, borderColor: fill }]}
                />
              ),
            )
          )}
        </View>
        <View style={m.meterFoot}>
          <Text style={m.note}>
            {meter.filled} of {meter.size} in this block
          </Text>
          {meter.doneText && (
            <View style={m.badges}>
              <View style={m.badgeRow}>
                {Array.from({ length: b.shown }, (_, i) => (
                  <View key={i} style={[m.badge, i > 0 && m.badgeOver]}>
                    <Icon name={icon} size={14} color={t.amber800} />
                  </View>
                ))}
                {b.more > 0 && (
                  <View style={[m.badge, m.badgeOver]}>
                    <Text style={m.badgeMore}>+{b.more}</Text>
                  </View>
                )}
              </View>
              <Text style={m.badgeText}>{meter.doneText}</Text>
            </View>
          )}
        </View>
      </View>
    );
  }
  const track = slabTrack(d);
  const sup = supportView(d);
  return (
    <View style={m.vis}>
      {sup && (
        <View style={m.support}>
          <View style={m.supportFig}>
            <Text style={m.supportAmt}>
              {sup.perUnit === null ? `Up to ${schemeRupees(sup.best)}` : schemeRupees(sup.perUnit)}
            </Text>
            <Text style={m.supportUnit}>off every unit</Text>
          </View>
          {d.status === 'active' && (
            <View style={m.onBill}>
              <Icon name="check" size={16} color={t.green700} />
              <Text style={m.onBillText}>{SCHEME_PAGE_WORDS.onBill}</Text>
            </View>
          )}
        </View>
      )}
      {track && (
        <>
          {!sup && <Text style={m.big}>{track.gapText}</Text>}
          {track.nextReward && (
            <Text style={m.bigSub}>
              {sup ? `${track.gapText} for ` : 'for the next slab: '}
              <Text style={m.bigSubStrong}>{track.nextReward}</Text>
            </Text>
          )}
          <View
            style={m.track}
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel="Slabs"
            accessibilityValue={{
              min: 0,
              max: 100,
              now: Math.round(track.pos * 100),
              text: track.label,
            }}
          >
            <View style={m.rail}>
              <BarFill style={[m.railFill, { backgroundColor: fill }]} fraction={track.pos} />
              {track.stops
                .filter((x) => x.mark)
                .map((x) => (
                  <View
                    key={x.at}
                    style={[
                      m.stop,
                      { left: `${x.pos * 100}%` },
                      x.reached && { backgroundColor: fill, borderColor: t.surface },
                      x.next && m.stopNext,
                    ]}
                  >
                    {x.reached && <Icon name="check" size={12} color={t.surface} />}
                  </View>
                ))}
            </View>
            <View style={m.marks}>
              {track.stops.map((x, i) =>
                !x.mark ? null : (
                  <Text
                    key={x.at}
                    style={[
                      m.mark,
                      i === track.stops.length - 1
                        ? { right: 0, textAlign: 'right' }
                        : { left: `${x.pos * 100}%`, transform: [{ translateX: -24 }] },
                    ]}
                  >
                    {x.short}
                  </Text>
                ),
              )}
            </View>
            <Text style={m.youText}>You: {track.haveText}</Text>
          </View>
          <View accessibilityLabel={SCHEME_WORDS.slabs}>
            {track.stops.map((x) => (
              <View
                key={x.at}
                style={[m.rung, x.next && m.rungNext]}
                accessible
                accessibilityLabel={`${x.from}: ${x.reward}${x.reached ? ', reached' : x.next ? ', next' : ''}`}
              >
                <View style={[m.rungDot, x.reached && m.rungDotOn, x.next && m.rungDotNext]}>
                  <Icon
                    name={x.reached ? 'check' : 'trophy'}
                    size={14}
                    color={x.reached ? t.surface : x.next ? t.green700 : t.ink600}
                  />
                </View>
                <View style={m.flex}>
                  <Text style={m.note}>{x.from}</Text>
                  <Text style={m.rungReward}>{x.reward}</Text>
                </View>
                {(x.reached || x.next) && (
                  <View style={[m.rungTag, x.next && m.rungTagNext]}>
                    <Text style={[m.rungTagText, x.next && m.rungTagTextNext]}>
                      {x.reached ? 'Reached' : 'Next'}
                    </Text>
                  </View>
                )}
              </View>
            ))}
          </View>
        </>
      )}
      {note && (
        <View style={m.visNote}>
          <Text style={m.visNoteText}>{note}</Text>
        </View>
      )}
    </View>
  );
}

// ---------------------------------------------------------------- what to buy

function SchemeProduct({
  item,
  openProduct,
  cell,
}: {
  item: SchemeItemView;
  openProduct?: (id: string) => void;
  cell: object | null;
}) {
  const q = useAccountQuery(productPath(item.productId), ProductResponse);
  const open = openProduct ?? (() => undefined);
  const card =
    q.state === 'ok' && q.data ? (
      <ProductTile p={q.data} onOpen={open} width={cell ? -1 : undefined} />
    ) : (
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`${item.name}, ${item.brand}`}
        onPress={() => open(item.productId)}
        style={({ pressed }) => [u.card, cell ? u.cardFull : u.cardHalf, pressed && pressedFx]}
      >
        <Photo id={item.photo?.id} style={u.cardPhoto} glyph={productGlyph(item.name)} />
        <Text style={u.name} numberOfLines={2}>
          {item.name}
        </Text>
        <Text style={u.sub} numberOfLines={1}>
          {item.brand}
          {item.model ? `, ${item.model}` : ''}
        </Text>
      </Pressable>
    );
  return cell ? <View style={cell}>{card}</View> : card;
}

function ItemRows({
  items,
  openProduct,
}: {
  items: readonly SchemeItemView[];
  openProduct?: (id: string) => void;
}) {
  return (
    <>
      {items.map((i, k) => (
        <Pressable
          key={i.productId}
          accessibilityRole="link"
          accessibilityLabel={`${i.name}, ${i.brand}`}
          disabled={openProduct === undefined}
          onPress={() => openProduct?.(i.productId)}
          style={({ pressed }) => [m.item, k > 0 && m.sep, pressed && pressedFx]}
        >
          <Photo id={i.photo?.id} style={m.itemThumb} glyph={productGlyph(i.name)} label={i.name} />
          <View style={m.flex}>
            <Text style={m.itemName}>{i.name}</Text>
            <Text style={m.note}>
              {i.brand}
              {i.model ? `, ${i.model}` : ''}
            </Text>
          </View>
          {openProduct && <Icon name="chevron" size={16} color={t.ink600} />}
        </Pressable>
      ))}
    </>
  );
}

function MoreItems({
  code,
  page,
  openProduct,
}: {
  code: string;
  page: number;
  openProduct?: (id: string) => void;
}) {
  const q = useAccountQuery(`/schemes/${code}?page=${page}&pageSize=24`, SchemeResponse);
  if (q.state !== 'ok' || !q.data)
    return q.state === 'loading' ? <SkeletonListRows rows={2} thumb={false} /> : null;
  return <ItemRows items={q.data.items.items} openProduct={openProduct} />;
}

function WhatToBuy({
  d,
  code,
  openProduct,
}: {
  d: SchemeDetail;
  code: string;
  openProduct?: (id: string) => void;
}) {
  const [all, setAll] = useState(false);
  const [pages, setPages] = useState(1);
  const { cols, wide } = usePaneGrid();
  const total = d.items.total;
  if (total === 0)
    return <Text style={m.empty}>Products for this scheme are not in the shop right now.</Text>;
  const first = d.items.items.slice(0, SCHEME_ITEMS_FIRST);
  const rest = d.items.items.slice(SCHEME_ITEMS_FIRST);
  const shown = d.items.items.length + (pages - 1) * 24;
  const cell = wide ? { width: `${gridCellPct(cols)}%`, paddingHorizontal: GRID_GAP / 2 } : null;
  return (
    <View style={m.buy}>
      <View style={[u.grid, wide && u.gridWide]} accessibilityLabel={SCHEME_WORDS.whatToBuy}>
        {first.map((i) => (
          <SchemeProduct key={i.productId} item={i} openProduct={openProduct} cell={cell} />
        ))}
      </View>
      {total > first.length &&
        (all ? (
          <>
            <View>
              <ItemRows items={rest} openProduct={openProduct} />
              {Array.from({ length: pages - 1 }, (_, i) => (
                <MoreItems key={i + 2} code={code} page={i + 2} openProduct={openProduct} />
              ))}
            </View>
            {shown < total && (
              <Pressable
                accessibilityRole="button"
                onPress={() => setPages((n) => n + 1)}
                style={({ pressed }) => [m.quiet, pressed && pressedFx]}
              >
                <Text style={m.quietText}>
                  {SCHEME_WORDS.more} ({total - shown})
                </Text>
              </Pressable>
            )}
          </>
        ) : (
          <Pressable
            accessibilityRole="button"
            onPress={() => setAll(true)}
            style={({ pressed }) => [m.quiet, pressed && pressedFx]}
          >
            <Text style={m.quietText}>{SCHEME_PAGE_WORDS.seeAll(total)}</Text>
            <Icon name="down" size={16} color={t.ink900} />
          </Pressable>
        ))}
    </View>
  );
}

// ---------------------------------------------------------------- tracking

/** The tracking as a timeline by day, newest first: an icon per effect, returns in red with a minus. */
export function Timeline({ lines }: { lines: readonly SchemeLedgerLine[] }) {
  const days = ledgerDays(lines);
  if (days.length === 0)
    return (
      <View style={m.visNote}>
        <Text style={m.visNoteText}>{SCHEME_WORDS.trackingEmpty}</Text>
      </View>
    );
  return (
    <View>
      {days.map((day) => (
        <View key={day.date} style={m.day}>
          <Text style={m.dayHead} accessibilityRole="header">
            {day.label}
          </Text>
          <View>
            {day.lines.length > 1 && <View style={m.dayLine} />}
            {day.lines.map(({ line, view }, i) => {
              const minus = view.tone === 'minus';
              const freePiece = line.effect === 'free_piece';
              const tone = minus ? t.red700 : freePiece ? t.amber800 : t.green700;
              return (
                <View key={i} style={m.ev} accessible accessibilityLabel={ledgerLineLabel(line)}>
                  <View
                    style={[
                      m.evIc,
                      { backgroundColor: minus ? t.red50 : freePiece ? t.amber100 : t.green50 },
                    ]}
                  >
                    <Icon name={EFFECT_ICON[line.effect]} size={16} color={tone} />
                  </View>
                  <View style={m.flex}>
                    <Text style={[m.evLabel, { color: tone }]}>{view.label}</Text>
                    <Text style={m.note}>{view.doc}</Text>
                  </View>
                  <View style={m.evEnd}>
                    {view.units && <Text style={[m.evNum, minus && m.minus]}>{view.units}</Text>}
                    {view.amount && (
                      <Text style={[m.evNum, minus && m.minus]}>
                        {minus ? '−' : ''}
                        {view.amount}
                      </Text>
                    )}
                  </View>
                </View>
              );
            })}
          </View>
        </View>
      ))}
    </View>
  );
}

// ---------------------------------------------------------------- terms

export function Terms({ terms }: { terms: readonly string[] }) {
  const [open, setOpen] = useState(false);
  if (terms.length === 0) return null;
  return (
    <Band style={[ui.sheet, m.termsSheet]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${SCHEME_WORDS.terms}, ${SCHEME_PAGE_WORDS.termsCount(terms.length)}`}
        onPress={() => {
          foldNext();
          setOpen((x) => !x);
        }}
        style={({ pressed }) => [m.termsHead, pressed && pressedFx]}
      >
        <Text style={m.secTitle}>{SCHEME_WORDS.terms}</Text>
        <Text style={m.note}>{SCHEME_PAGE_WORDS.termsCount(terms.length)}</Text>
        <View style={m.termsIc}>
          <Turn open={open} closed="0deg" opened="180deg">
            <Icon name="down" size={18} color={t.ink900} />
          </Turn>
        </View>
      </Pressable>
      {open && (
        <View style={m.termsBody}>
          {terms.map((x) => (
            <Text key={x} style={m.term}>
              {`•  ${x}`}
            </Text>
          ))}
        </View>
      )}
    </Band>
  );
}

const m = StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.floor },
  flex: { flex: 1, gap: 2 },
  over: { position: 'relative', zIndex: 1 },
  empty: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 21, color: t.ink700 },
  errorBox: { gap: 8 },
  link: { minHeight: TARGET, justifyContent: 'center', alignSelf: 'flex-start' },
  linkText: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.link },
  note: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: t.ink600 },
  plus: { color: t.green700 },
  minus: { color: t.red700 },
  sep: { borderTopWidth: 1, borderTopColor: t.line200 },
  secTitle: { fontFamily: fontFamily.bold, fontSize: 20, lineHeight: 24, color: t.ink900 },
  secRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginBottom: 10,
  },

  heroCard: { borderBottomWidth: 1, borderBottomColor: t.line300 },
  band: {
    gap: 14,
    paddingHorizontal: 16,
    paddingTop: 20,
    paddingBottom: 18,
    overflow: 'hidden',
  },
  bandQuiet: { backgroundColor: 'rgba(234,237,237,0.7)' },
  bandArt: {
    position: 'absolute',
    right: -14,
    bottom: -26,
    opacity: 0.12,
    transform: [{ rotate: '-12deg' }],
  },
  h1: {
    maxWidth: 560,
    fontFamily: fontFamily.bold,
    fontSize: 24,
    lineHeight: 30,
    color: t.ink900,
  },
  bandRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  clock: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 34,
    paddingHorizontal: 12,
    borderRadius: r.pill,
    backgroundColor: t.surface,
  },
  clockUrgent: { backgroundColor: t.red700 },
  clockPaused: { backgroundColor: t.ink700 },
  clockEnded: { backgroundColor: t.tile },
  clockText: { fontFamily: fontFamily.bold, fontSize: 14, color: t.ink900 },
  clockTextOn: { color: t.surface },
  clockTextEnded: { color: t.ink600 },
  tag: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: r.pill,
    backgroundColor: 'rgba(255,255,255,0.72)',
  },
  tagText: { fontFamily: fontFamily.semibold, fontSize: 13, lineHeight: 18 },
  heroBody: {
    gap: 16,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 18,
    backgroundColor: t.cardBg,
  },
  teaser: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  teaserPhoto: { width: 64, height: 64, borderRadius: 10 },
  teaserText: { fontFamily: fontFamily.bold, fontSize: 18, lineHeight: 22, color: t.ink900 },
  toneTile: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    overflow: 'hidden',
  },

  vis: { gap: 10 },
  big: { fontFamily: fontFamily.bold, fontSize: 24, lineHeight: 30, color: t.ink900 },
  bigSub: {
    marginTop: -4,
    fontFamily: fontFamily.regular,
    fontSize: 15,
    lineHeight: 20,
    color: t.ink700,
  },
  bigSubStrong: { fontFamily: fontFamily.bold, color: t.green700 },
  visNote: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, backgroundColor: t.tile },
  visNoteText: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 19, color: t.ink700 },
  meter: { flexDirection: 'row', gap: 6 },
  cell: {
    flex: 1,
    height: 36,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: t.line300,
    backgroundColor: t.tile,
  },
  cellGoal: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: t.amber800,
    backgroundColor: t.amber100,
  },
  bar: { flex: 1, height: 14, borderRadius: 7, overflow: 'hidden', backgroundColor: t.line200 },
  barFill: { height: 14, borderRadius: 7 },
  meterFoot: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  badges: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  badgeRow: { flexDirection: 'row' },
  badge: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
    borderWidth: 2,
    borderColor: t.surface,
    backgroundColor: t.amber100,
  },
  badgeOver: { marginLeft: -6 },
  badgeMore: { fontFamily: fontFamily.bold, fontSize: 12, color: t.amber800 },
  badgeText: { fontFamily: fontFamily.bold, fontSize: 14, color: t.ink900 },

  track: { gap: 8, paddingHorizontal: 10, paddingTop: 6 },
  rail: { height: 10, borderRadius: 5, backgroundColor: t.line200, justifyContent: 'center' },
  railFill: { position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: 5 },
  stop: {
    position: 'absolute',
    width: 20,
    height: 20,
    marginLeft: -10,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    borderWidth: 2,
    borderColor: t.ink500,
    backgroundColor: t.surface,
  },
  stopNext: { borderWidth: 3, borderColor: t.green700 },
  marks: { height: 18 },
  mark: {
    position: 'absolute',
    width: 48,
    textAlign: 'center',
    fontFamily: fontFamily.semibold,
    fontSize: 12,
    color: t.ink600,
  },
  youText: { fontFamily: fontFamily.bold, fontSize: 13, color: t.ink900 },
  rung: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
  },
  rungNext: { backgroundColor: t.green50 },
  rungDot: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
    backgroundColor: t.tile,
  },
  rungDotOn: { backgroundColor: t.green700 },
  rungDotNext: { backgroundColor: t.surface, borderWidth: 2, borderColor: t.green700 },
  rungReward: { fontFamily: fontFamily.bold, fontSize: 15, lineHeight: 20, color: t.ink900 },
  rungTag: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: r.pill,
    backgroundColor: t.green700,
  },
  rungTagNext: { backgroundColor: t.surface, borderWidth: 1, borderColor: t.green700 },
  rungTagText: { fontFamily: fontFamily.bold, fontSize: 12, color: t.surface },
  rungTagTextNext: { color: t.green700 },

  support: { alignItems: 'flex-start', gap: 8 },
  supportFig: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 10 },
  supportAmt: { fontFamily: fontFamily.bold, fontSize: 40, lineHeight: 46, color: t.ink900 },
  supportUnit: { fontFamily: fontFamily.semibold, fontSize: 18, color: t.ink700 },
  onBill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 8,
    paddingRight: 12,
    paddingVertical: 4,
    borderRadius: r.pill,
    backgroundColor: t.green50,
  },
  onBillText: { fontFamily: fontFamily.bold, fontSize: 14, color: t.green700 },

  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  stat: {
    flexGrow: 1,
    flexBasis: 100,
    gap: 2,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: t.tile,
  },
  statLabel: { fontFamily: fontFamily.semibold, fontSize: 13, lineHeight: 16, color: t.ink600 },
  statValue: {
    fontFamily: fontFamily.bold,
    fontSize: 20,
    lineHeight: 24,
    color: t.ink900,
    fontVariant: ['tabular-nums'],
  },
  statSub: { fontFamily: fontFamily.regular, fontSize: 13, color: t.ink600 },

  rwHead: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 12,
  },
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: r.pill,
    backgroundColor: t.amber100,
  },
  statusOk: { backgroundColor: t.green50 },
  statusDone: { backgroundColor: t.green700 },
  statusText: { fontFamily: fontFamily.bold, fontSize: 13, color: t.amber800 },
  statusTextOk: { color: t.green700 },
  statusTextDone: { color: t.surface },
  rwBody: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  rwChoice: { fontFamily: fontFamily.bold, fontSize: 15, color: t.ink900 },
  rwWhat: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 20, color: t.ink900 },

  buy: { gap: 14 },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: TARGET,
    paddingVertical: 10,
  },
  itemThumb: { width: 56, height: 56, borderRadius: 6, overflow: 'hidden' },
  itemName: { fontFamily: fontFamily.semibold, fontSize: 15, lineHeight: 20, color: t.ink900 },
  quiet: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 48,
    borderRadius: r.pill,
    borderWidth: 1,
    borderColor: t.btnSecondaryEdge,
    backgroundColor: t.btnSecondary,
  },
  quietText: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },

  day: { paddingTop: 10 },
  dayHead: { marginBottom: 4, fontFamily: fontFamily.bold, fontSize: 13, color: t.ink600 },
  dayLine: {
    position: 'absolute',
    top: 24,
    bottom: 24,
    left: 15,
    width: 2,
    backgroundColor: t.line200,
  },
  ev: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, paddingVertical: 6 },
  evIc: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 16,
    borderWidth: 3,
    borderColor: t.surface,
  },
  evLabel: { fontFamily: fontFamily.bold, fontSize: 15, lineHeight: 19 },
  evEnd: { alignItems: 'flex-end' },
  evNum: {
    fontFamily: fontFamily.bold,
    fontSize: 15,
    color: t.ink900,
    fontVariant: ['tabular-nums'],
  },

  termsSheet: { paddingTop: 0, paddingBottom: 0 },
  termsHead: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 56 },
  termsIc: { marginLeft: 'auto' },
  termsBody: { gap: 4, paddingBottom: 14 },
  term: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 21, color: t.ink900 },

  ctaWrap: { position: 'absolute', left: 16, right: 16, bottom: 12, alignItems: 'center' },
  cta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    width: '100%',
    maxWidth: 520,
    minHeight: 52,
    borderRadius: r.pill,
    backgroundColor: t.btnPrimary,
    shadowColor: '#0F1111',
    shadowOpacity: 0.25,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  ctaPressed: { backgroundColor: t.btnPrimaryPressed },
  ctaText: { fontFamily: fontFamily.bold, fontSize: 16, color: t.btnText },
});

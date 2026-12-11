import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../ui/Press';
import {
  SCHEME_WORDS,
  SchemesResponse,
  homeSchemes,
  maySeeSchemes,
  schemeCardView,
  schemeCompactView,
  schemePhotosOf,
  type SchemeCard,
} from '@mygronext/shared';
import { Band, EdgeScroll } from '../ui/Bleed';
import { useReadable } from '../ui/Readable';
import { StackView } from '../nav/StackView';
import { h } from '../account/HomeScreen';
import { Icon } from '../account/icons';
import { AsOf, Chip, PageHead, SectionHeader, s as ui, useCardRow } from '../account/ui';
import { useAccountQuery } from '../account/useAccountQuery';
import { o_ } from '../account/OutstandingScreen';
import { SkeletonListRows } from '../ui/Skeleton';
import { fontFamily, homeHero, r, t, TARGET } from '../theme';
import { recordUsage } from '../usage';
import { SchemeScreen } from './SchemeDetail';
import { SchemeThumb } from './SchemePhotos';
import { pressedFx } from '../ui/ds';
import { BarFill } from '../ui/Fill';

/** The bar of a scheme card (nothing when the scheme has no bar). */
export function SchemeBar({
  value,
  label,
  slim = false,
}: {
  value: number | null;
  label: string;
  /** Home's compact card: a 4 pt bar. */
  slim?: boolean;
}) {
  if (value === null) return null;
  const pct = Math.round(value * 100);
  return (
    <View
      style={[c.bar, slim && c.barSlim]}
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: pct }}
    >
      <BarFill style={[c.fill, slim && c.barSlim]} fraction={pct / 100} />
    </View>
  );
}

/** One scheme as a card: title, what it gives, the bar, the next step, earned, reward, days left. */
export function SchemeCardRow({
  card,
  onOpen,
  first = false,
  photo = 'thumb',
}: {
  card: SchemeCard;
  onOpen: (code: string) => void;
  first?: boolean;
  /** `thumb`: a small picture on the left (the list); `top`: the first photo across the top (Home). */
  photo?: 'thumb' | 'top';
}) {
  const v = schemeCardView(card);
  const pic = schemePhotosOf(card)[0];
  const top = pic !== undefined && photo === 'top';
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={v.label}
      onPress={() => onOpen(v.code)}
      style={({ pressed }) => [c.card, !first && c.cardSep, top && c.cardTop, pressed && pressedFx]}
    >
      {pic !== undefined && (
        <SchemeThumb
          photo={pic}
          size={top ? 'full' : 'thumb'}
          fit={top}
          style={top ? c.picTop : c.picThumb}
        />
      )}
      <View style={top ? c.topRow : c.rowFlex}>
        <View style={c.main}>
          <View style={c.top}>
            <Text style={c.title}>{v.title}</Text>
            {v.pill && (
              <View style={c.pill}>
                <Text style={c.pillText}>{v.pill}</Text>
              </View>
            )}
          </View>
          <Text style={c.headline}>{v.headline}</Text>
          <SchemeBar value={v.bar} label={v.title} />
          {v.gap && <Text style={c.gap}>{v.gap}</Text>}
          {v.earned && <Text style={c.earned}>{v.earned}</Text>}
          {v.reward && <Text style={c.reward}>{v.reward}</Text>}
          <View style={c.foot}>
            <Text style={c.footText}>{v.validity}</Text>
            {v.daysLeft && <Text style={[c.footText, v.urgent && c.urgent]}>{v.daysLeft}</Text>}
          </View>
        </View>
        <Icon name="chevron" size={16} color={t.ink600} />
      </View>
    </Pressable>
  );
}

/** Home's compact scheme card's narrowest (a phone card is the row's width less a peek). */
export const SCHEME_MINI_W = 268;

/**
 * Owner 11-12-2026 ("very big and bulky"): one scheme on Home as a small card in a sideways row:
 * the name in up to two lines (second pass, "the title is cut": never a one-line ellipsis), a slim bar with "18 / 20", one next-step line ("2 more → ₹30,000 CN") and
 * a small days-left tag (red only on the last day). The whole card opens the scheme, where the
 * target, the estimate and "to be confirmed by GroNext team" are.
 */
export function SchemeMiniCard({
  card,
  onOpen,
  width = SCHEME_MINI_W,
}: {
  card: SchemeCard;
  onOpen: (code: string) => void;
  /** The row's card width (useCardRow): one whole card and a clean peek on a phone. */
  width?: number;
}) {
  const v = schemeCompactView(card);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={v.label}
      onPress={() => onOpen(v.code)}
      style={({ pressed }) => [c.mini, { width }, pressed && pressedFx]}
    >
      <Text style={c.miniTitle} numberOfLines={2}>
        {v.title}
      </Text>
      {v.bar !== null && (
        <View style={c.miniBarRow}>
          <View style={c.miniBarBox}>
            <SchemeBar value={v.bar} label={v.title} slim />
          </View>
          {v.count && <Text style={c.miniCount}>{v.count}</Text>}
        </View>
      )}
      {v.next && (
        <Text style={c.miniNext} numberOfLines={2}>
          {v.next}
        </Text>
      )}
      {v.tag && (
        <View style={[c.miniTag, v.lastDay && c.miniTagLast]}>
          <Text style={[c.miniTagText, v.lastDay && c.miniTagTextLast]}>{v.tag}</Text>
        </View>
      )}
    </Pressable>
  );
}

/**
 * Home: "Schemes for you", the three closest to their next reward, as a sideways row of compact
 * cards (owner 11-12-2026). Nothing without schemes.
 */
export function HomeSchemes({
  may,
  onAll,
  onOpen,
}: {
  may: boolean;
  onAll: () => void;
  onOpen: (code: string) => void;
}) {
  const q = useAccountQuery(may ? '/schemes?tab=active' : null, SchemesResponse);
  const cards = q.state === 'ok' && q.data ? homeSchemes(q.data.schemes) : [];
  // second pass (owner, "overflowing"): the row is clipped at the card's own edge, one whole
  // card and a clean peek on a phone, two or three whole cards on a tablet; the cards in the
  // row stretch to the tallest one
  const row = useCardRow(1, 2);
  if (!may || cards.length === 0) return null;
  return (
    <Band style={ui.sheet} accessibilityLabel={SCHEME_WORDS.homeTitle}>
      <SectionHeader
        accent
        title={SCHEME_WORDS.homeTitle}
        link={SCHEME_WORDS.seeAll}
        onLink={onAll}
      />
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={[c.miniRow, row.content]}
        style={row.scroll}
        decelerationRate="fast"
        snapToInterval={row.width + 10}
      >
        {cards.map((x) => (
          <SchemeMiniCard key={x.code} card={x} onOpen={onOpen} width={row.width} />
        ))}
      </ScrollView>
    </Band>
  );
}

/**
 * You > Schemes: Active and Ended. A card opens the scheme over the list (`initialOpen`, from a
 * notice, a pop-up or a chip, opens it at once). The list is one read, kept offline.
 */
export function SchemesScreen({
  onBack,
  initialOpen = null,
  openProduct,
  role,
}: {
  onBack: () => void;
  initialOpen?: string | null;
  openProduct?: (id: string) => void;
  role: Parameters<typeof maySeeSchemes>[0];
}) {
  const readable = useReadable();
  const may = maySeeSchemes(role);
  const [tab, setTab] = useState<'active' | 'ended'>('active');
  const [open, setOpen] = useState<string | null>(initialOpen);
  const q = useAccountQuery(may ? `/schemes?tab=${tab}` : null, SchemesResponse);
  useEffect(() => {
    if (q.state === 'ok' && tab === 'active') recordUsage('scheme_progress_view');
  }, [q.state, tab]);
  // A scheme opened from a notice or a pop-up is the page itself: its Back closes Schemes.
  const alone = open !== null && initialOpen !== null && open === initialOpen;
  const closeOne = () => (alone ? onBack() : setOpen(null));
  const cards = q.state === 'ok' ? (q.data?.schemes ?? []) : [];

  const list = (
    <EdgeScroll style={h.scroll} contentContainerStyle={readable(h.body)}>
      <PageHead title={SCHEME_WORDS.youTitle} sub={SCHEME_WORDS.youSub} onBack={onBack} />
      <Band style={c.chipBand}>
        <View style={o_.chips}>
          <Chip
            label={SCHEME_WORDS.active}
            on={tab === 'active'}
            onPress={() => setTab('active')}
          />
          <Chip label={SCHEME_WORDS.ended} on={tab === 'ended'} onPress={() => setTab('ended')} />
        </View>
      </Band>
      <Band style={ui.sheet}>
        {!may ? (
          <Text style={c.empty}>{SCHEME_WORDS.gone}</Text>
        ) : q.state === 'loading' ? (
          <SkeletonListRows rows={3} thumb={false} />
        ) : q.state === 'stale' ? (
          <Text style={c.empty}>{SCHEME_WORDS.stale}</Text>
        ) : q.state === 'ok' ? (
          cards.length === 0 ? (
            <Text style={c.empty}>
              {tab === 'active' ? SCHEME_WORDS.emptyActive : SCHEME_WORDS.emptyEnded}
            </Text>
          ) : (
            cards.map((x, i) => (
              <SchemeCardRow key={x.code} card={x} onOpen={setOpen} first={i === 0} />
            ))
          )
        ) : (
          <View style={c.errorBox}>
            <Text style={c.empty}>{SCHEME_WORDS.loadError}</Text>
            <Pressable
              accessibilityRole="button"
              onPress={q.retry}
              style={({ pressed }) => [c.retry, pressed && pressedFx]}
            >
              <Text style={c.retryText}>{SCHEME_WORDS.retry}</Text>
            </Pressable>
          </View>
        )}
      </Band>
      {q.asOf && <AsOf asOf={q.asOf} />}
    </EdgeScroll>
  );
  return (
    <StackView
      onBack={closeOne}
      layers={[
        ...(alone ? [] : [{ key: 'list', node: list }]),
        ...(open !== null
          ? [
              {
                key: `scheme-${open}`,
                node: (
                  <SchemeScreen code={open} onBack={closeOne} openProduct={openProduct} may={may} />
                ),
              },
            ]
          : []),
      ]}
    />
  );
}

export { SchemeScreen };

export const c = StyleSheet.create({
  chipBand: { backgroundColor: t.surface, borderBottomWidth: 1, borderBottomColor: t.line300 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12 },
  miniRow: { paddingBottom: 2 },
  mini: {
    minHeight: 124,
    padding: 12,
    gap: 8,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: t.line300,
    backgroundColor: t.cardBg,
  },
  miniTitle: { fontFamily: fontFamily.semibold, fontSize: 15, lineHeight: 20, color: t.ink900 },
  miniBarRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  miniBarBox: { flex: 1 },
  miniCount: {
    fontFamily: fontFamily.semibold,
    fontSize: 12,
    color: t.ink700,
    fontVariant: ['tabular-nums'],
  },
  miniNext: { fontFamily: fontFamily.medium, fontSize: 13, lineHeight: 18, color: t.ink900 },
  miniTag: {
    alignSelf: 'flex-start',
    marginTop: 'auto',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: homeHero.searchField,
  },
  miniTagLast: { backgroundColor: t.red50 },
  miniTagText: { fontFamily: fontFamily.medium, fontSize: 12, color: t.ink700 },
  miniTagTextLast: { fontFamily: fontFamily.semibold, color: t.red700 },
  cardTop: { flexDirection: 'column', alignItems: 'stretch', gap: 8 },
  rowFlex: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  picThumb: { width: 72, height: 72, borderWidth: 1, borderColor: t.line300 },
  picTop: { width: '100%', borderWidth: 1, borderColor: t.line300 },
  cardSep: { borderTopWidth: 1, borderTopColor: t.line200 },
  main: { flex: 1, gap: 6 },
  top: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  title: { flex: 1, fontFamily: fontFamily.bold, fontSize: 15, lineHeight: 20, color: t.ink900 },
  h1: { flex: 1, fontFamily: fontFamily.bold, fontSize: 20, lineHeight: 26, color: t.ink900 },
  headline: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 20, color: t.ink700 },
  pill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: t.amber100,
  },
  pillText: { fontFamily: fontFamily.bold, fontSize: 12, color: t.ink900 },
  bar: { height: 8, borderRadius: 4, overflow: 'hidden', backgroundColor: t.line200 },
  fill: { height: 8, borderRadius: 4, backgroundColor: t.green700 },
  barSlim: { height: 4, borderRadius: 2 },
  gap: { fontFamily: fontFamily.semibold, fontSize: 14, lineHeight: 20, color: t.ink900 },
  earned: { fontFamily: fontFamily.bold, fontSize: 13, color: t.ink900 },
  reward: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: t.ink700 },
  foot: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12 },
  footText: { fontFamily: fontFamily.regular, fontSize: 13, color: t.ink600 },
  urgent: { fontFamily: fontFamily.bold, color: t.red700 },
  hero: { gap: 8 },
  fact: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  factLabel: { fontFamily: fontFamily.regular, fontSize: 13, color: t.ink600 },
  factValue: {
    flexShrink: 1,
    textAlign: 'right',
    fontFamily: fontFamily.bold,
    fontSize: 14,
    color: t.ink900,
  },
  note: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: t.ink600 },
  slab: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 },
  reached: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  reachedText: { fontFamily: fontFamily.bold, fontSize: 13, color: t.green700 },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: TARGET,
    paddingVertical: 10,
  },
  itemName: { fontFamily: fontFamily.semibold, fontSize: 15, lineHeight: 20, color: t.ink900 },
  itemSub: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: t.ink600 },
  led: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 10 },
  ledMain: { gap: 2 },
  ledDoc: { fontFamily: fontFamily.bold, fontSize: 15, color: t.ink900 },
  ledDate: { fontFamily: fontFamily.regular, fontSize: 13, color: t.ink600 },
  ledEnd: { alignItems: 'flex-end', gap: 2 },
  ledEffect: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.ink900 },
  ledNum: {
    fontFamily: fontFamily.regular,
    fontSize: 13,
    color: t.ink700,
    fontVariant: ['tabular-nums'],
  },
  plus: { color: t.green700 },
  minus: { color: t.red700 },
  term: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 21, color: t.ink900 },
  empty: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 21, color: t.ink700 },
  errorBox: { gap: 8 },
  retry: { minHeight: TARGET, justifyContent: 'center', alignSelf: 'flex-start' },
  retryText: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.link },
  chip: { borderRadius: r.tile },
});

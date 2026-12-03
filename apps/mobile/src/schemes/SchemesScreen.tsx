import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  SCHEME_USAGE_CODE,
  SCHEME_WORDS,
  SchemeResponse,
  SchemesResponse,
  homeSchemes,
  ledgerLineLabel,
  ledgerLineView,
  maySeeSchemes,
  schemeCardView,
  schemeRupees,
  type SchemeCard,
  type SchemeLedgerLine,
} from '@mygronext/shared';
import { Band, EdgeScroll } from '../ui/Bleed';
import { useReadable } from '../ui/Readable';
import { StackView } from '../nav/StackView';
import { h } from '../account/HomeScreen';
import { Icon } from '../account/icons';
import { AsOf, Chip, PageHead, SectionHeader, s as ui } from '../account/ui';
import { useAccountQuery } from '../account/useAccountQuery';
import { o_ } from '../account/OutstandingScreen';
import { SkeletonListRows } from '../ui/Skeleton';
import { fontFamily, r, t, TARGET } from '../theme';
import { recordUsage } from '../usage';
import { Linking } from 'react-native';

/** The bar of a scheme card (nothing when the scheme has no bar). */
export function SchemeBar({ value, label }: { value: number | null; label: string }) {
  if (value === null) return null;
  const pct = Math.round(value * 100);
  return (
    <View
      style={c.bar}
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: pct }}
    >
      <View style={[c.fill, { width: `${pct}%` }]} />
    </View>
  );
}

/** One scheme as a card: title, what it gives, the bar, the next step, earned, reward, days left. */
export function SchemeCardRow({
  card,
  onOpen,
  first = false,
}: {
  card: SchemeCard;
  onOpen: (code: string) => void;
  first?: boolean;
}) {
  const v = schemeCardView(card);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={v.label}
      onPress={() => onOpen(v.code)}
      style={[c.card, !first && c.cardSep]}
    >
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
    </Pressable>
  );
}

/** Home: "Schemes for you", the three closest to their next reward. Nothing without schemes. */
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
  if (!may || cards.length === 0) return null;
  return (
    <Band style={ui.sheet} accessibilityLabel={SCHEME_WORDS.homeTitle}>
      <SectionHeader
        accent
        title={SCHEME_WORDS.homeTitle}
        link={SCHEME_WORDS.seeAll}
        onLink={onAll}
      />
      {cards.map((x, i) => (
        <SchemeCardRow key={x.code} card={x} onOpen={onOpen} first={i === 0} />
      ))}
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
            <Pressable accessibilityRole="button" onPress={q.retry} style={c.retry}>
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

/** One tracking line: date, document, what happened, units, amount. Pure. */
export function LedgerRow({ line, first }: { line: SchemeLedgerLine; first: boolean }) {
  const v = ledgerLineView(line);
  return (
    <View
      style={[c.led, !first && c.cardSep]}
      accessible
      accessibilityLabel={ledgerLineLabel(line)}
    >
      <View style={c.ledMain}>
        <Text style={c.ledDoc}>{v.doc}</Text>
        <Text style={c.ledDate}>{v.date}</Text>
      </View>
      <View style={c.ledEnd}>
        <Text style={[c.ledEffect, v.tone === 'plus' && c.plus, v.tone === 'minus' && c.minus]}>
          {v.label}
        </Text>
        {(v.units ?? v.amount) !== null && (
          <Text style={c.ledNum}>{[v.units, v.amount].filter((x) => x !== null).join('  ')}</Text>
        )}
      </View>
    </View>
  );
}

function ItemRows({
  items,
  openProduct,
}: {
  items: { productId: string; name: string; brand: string; model: string | null }[];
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
          style={[c.item, k > 0 && c.cardSep]}
        >
          <View style={c.main}>
            <Text style={c.itemName}>{i.name}</Text>
            <Text style={c.itemSub}>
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

/**
 * One scheme: what it gives and how far the store is, what to buy (each product opens its page),
 * the rewards, the terms and the scheme tracking of each IN and GR counted.
 */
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
  const [pages, setPages] = useState(1);
  const d = q.state === 'ok' ? q.data : undefined;
  const seen = useRef(false);
  useEffect(() => {
    if (!d || seen.current) return;
    seen.current = true;
    if (SCHEME_USAGE_CODE.test(d.code)) recordUsage('scheme_view', d.code);
  }, [d]);
  const v = d ? schemeCardView(d) : null;
  const p = d?.progress;
  const total = d?.items.total ?? 0;
  const shown = (d?.items.items.length ?? 0) + (pages - 1) * 24;
  return (
    <EdgeScroll style={h.scroll} contentContainerStyle={readable(h.body)}>
      <PageHead title="Scheme" onBack={onBack} backLabel={SCHEME_WORDS.back} />
      {!may || q.state === 'not_found' ? (
        <Band style={ui.sheet}>
          <Text style={c.empty}>{SCHEME_WORDS.gone}</Text>
        </Band>
      ) : q.state === 'loading' ? (
        <Band style={ui.sheet}>
          <SkeletonListRows rows={4} thumb={false} />
        </Band>
      ) : q.state === 'stale' ? (
        <Band style={ui.sheet}>
          <Text style={c.empty}>{SCHEME_WORDS.stale}</Text>
        </Band>
      ) : q.state === 'error' || q.state === 'not_synced' ? (
        <Band style={ui.sheet}>
          <View style={c.errorBox}>
            <Text style={c.empty}>{SCHEME_WORDS.loadError}</Text>
            <Pressable accessibilityRole="button" onPress={q.retry} style={c.retry}>
              <Text style={c.retryText}>{SCHEME_WORDS.retry}</Text>
            </Pressable>
          </View>
        </Band>
      ) : null}
      {d && v && p && (
        <>
          <Band style={[ui.sheet, c.hero]}>
            <View style={c.top}>
              <Text style={c.h1} accessibilityRole="header">
                {d.title}
              </Text>
              {v.pill && (
                <View style={c.pill}>
                  <Text style={c.pillText}>{v.pill}</Text>
                </View>
              )}
            </View>
            <Text style={c.headline}>{v.headline}</Text>
            <SchemeBar value={v.bar} label={d.title} />
            {v.gap && <Text style={c.gap}>{v.gap}</Text>}
            <Fact
              label="Counted so far"
              value={`${p.units} ${p.units === 1 ? 'unit' : 'units'}${
                d.kind === 'target_slab' && d.slabs.some((s) => s.fromValue !== null)
                  ? `, ${schemeRupees(p.value)}`
                  : ''
              }`}
            />
            {d.kind === 'buy_x_get_y' && (
              <Fact label="Rewards earned" value={String(p.blocksDone)} />
            )}
            <Fact
              label={v.status === 'ended' ? 'Ended' : 'Period'}
              value={`${v.validity}${v.daysLeft ? `, ${v.daysLeft}` : ''}`}
              urgent={v.urgent}
            />
            {v.earned && (
              <Fact
                label="Credit note"
                value={`${v.earned}${p.adjustedAmount > 0 ? ` (${schemeRupees(p.adjustedAmount)} adjusted for returns)` : ''}`}
              />
            )}
            {v.reward && <Text style={c.reward}>{v.reward}</Text>}
            {d.limit.scope !== 'none' && d.limit.units !== null && (
              <Text style={c.note}>
                {SCHEME_WORDS.limit}: up to {d.limit.units}
                {d.limit.counts === 'orders' ? ' orders' : ''}
                {d.limit.scope === 'per_partner_product' ? ' per product' : ''}
              </Text>
            )}
            {d.letterUrl !== null && (
              <Pressable
                accessibilityRole="link"
                onPress={() => void Linking.openURL(d.letterUrl ?? '')}
                style={c.retry}
              >
                <Text style={c.retryText}>{SCHEME_WORDS.readLetter}</Text>
              </Pressable>
            )}
          </Band>

          {d.slabs.length > 0 && (
            <Band style={ui.sheet}>
              <SectionHeader title={SCHEME_WORDS.slabs} />
              {d.slabs.map((s, k) => (
                <View key={s.label} style={[c.slab, k > 0 && c.cardSep]}>
                  <View style={c.main}>
                    <Text style={c.slabLabel}>{s.label}</Text>
                    <Text style={c.itemSub}>{s.reward}</Text>
                  </View>
                  {s.reached && (
                    <View style={c.reached}>
                      <Icon name="check" size={16} color={t.green700} />
                      <Text style={c.reachedText}>Reached</Text>
                    </View>
                  )}
                </View>
              ))}
            </Band>
          )}

          <Band style={ui.sheet}>
            <SectionHeader title={SCHEME_WORDS.whatToBuy} />
            {total === 0 ? (
              <Text style={c.empty}>Products for this scheme are not in the shop right now.</Text>
            ) : (
              <>
                <ItemRows items={d.items.items} openProduct={openProduct} />
                {Array.from({ length: pages - 1 }, (_, i) => (
                  <MoreItems key={i + 2} code={code} page={i + 2} openProduct={openProduct} />
                ))}
                {shown < total && (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setPages((n) => n + 1)}
                    style={c.retry}
                  >
                    <Text style={c.retryText}>
                      {SCHEME_WORDS.more} ({total - shown})
                    </Text>
                  </Pressable>
                )}
              </>
            )}
          </Band>

          <Band style={ui.sheet}>
            <SectionHeader title={SCHEME_WORDS.tracking} />
            <Text style={c.note}>{SCHEME_WORDS.trackingNote}</Text>
            {d.lines.length === 0 ? (
              <Text style={c.empty}>{SCHEME_WORDS.trackingEmpty}</Text>
            ) : (
              d.lines.map((l, i) => <LedgerRow key={i} line={l} first={i === 0} />)
            )}
          </Band>

          {d.terms.length > 0 && (
            <Band style={ui.sheet}>
              <SectionHeader title={SCHEME_WORDS.terms} />
              {d.terms.map((x) => (
                <Text key={x} style={c.term}>
                  {`•  ${x}`}
                </Text>
              ))}
            </Band>
          )}
        </>
      )}
      {q.asOf && <AsOf asOf={q.asOf} />}
    </EdgeScroll>
  );
}

function Fact({
  label,
  value,
  urgent = false,
}: {
  label: string;
  value: string;
  urgent?: boolean;
}) {
  return (
    <View style={c.fact} accessible accessibilityLabel={`${label}: ${value}`}>
      <Text style={c.factLabel}>{label}</Text>
      <Text style={[c.factValue, urgent && c.urgent]}>{value}</Text>
    </View>
  );
}

export const c = StyleSheet.create({
  chipBand: { backgroundColor: t.surface, borderBottomWidth: 1, borderBottomColor: t.line300 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12 },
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
  gap: { fontFamily: fontFamily.bold, fontSize: 14, lineHeight: 20, color: t.green700 },
  earned: { fontFamily: fontFamily.bold, fontSize: 13, color: t.ink900 },
  reward: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: t.ink700 },
  foot: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12 },
  footText: { fontFamily: fontFamily.regular, fontSize: 12.5, color: t.ink600 },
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
  slabLabel: { fontFamily: fontFamily.bold, fontSize: 15, color: t.ink900 },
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

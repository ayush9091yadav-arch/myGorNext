import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { EdgeScroll } from '../ui/Bleed';
import {
  AccountSummaryResponse,
  OutstandingResponse,
  can,
  dueBadge,
  formatDmy,
  formatDrCr,
  formatInr,
  openItemOpens,
  openSplit,
  owedItems,
  toPaise,
  type DocumentRow,
  type Me,
  type OpenItem,
  type OrderSummary,
} from '@mygronext/shared';
import { orderingApi } from '../ordering/api';
import { CatalogueBrands, CatalogueRails } from '../shop/HomeRails';
import { RecentRows } from '../shop/RecentRows';
import { PushReminder } from '../push/PushReminder';
import type { ShopRoute } from '../shop/model';
import { HomeHero } from '../home/HomeHero';
import { cardGap, fontFamily, lift, r, t } from '../theme';
import { StackView } from '../nav/StackView';
import { SkeletonAccountCard } from '../ui/Skeleton';
import { DocumentDetailScreen } from './DocumentDetail';
import { GroNextSlides } from './GroNextSlides';
import { Icon } from './icons';
import { lookUpDocument } from './lookUpDocument';
import { accountLines, type Dest } from './model';
import { useAccountQuery } from './useAccountQuery';
import { useBrandView } from '../brand/brandView';
import { TeamSheet } from './Team';
import { AsOf, Notice, SectionHeader, Sheet, StatusBadge, TypeChip } from './ui';

/** Stable props for the reminder (its effect keys on them). */
const PUSH_ON = { push: true } as const;

/** Review P1 point 7: the account card lists the oldest open bills, this many. */
export const HOME_BILLS = 3;
import { LettersStrip } from './LettersScreen';
import { HomeSchemes } from '../schemes/SchemesScreen';
import { pressedFx } from '../ui/ds';

/**
 * C9: an open document still owed, with its due badge. The line under the amount reads as the
 * web's (Ruling 215): "due <date>" (or "before <date>"), then " · still open of ₹x" when part
 * paid: one shape for every row (review P1, Fable 24-11).
 */
export function DueCard({
  item,
  today,
  onPress,
  onOpen,
  busy,
  note,
}: {
  item: OpenItem;
  today: string;
  onPress: () => void;
  /** Ruling 385: an IN / CN / GR bill, for a role with the detail, opens its document. */
  onOpen?: () => void;
  busy?: boolean;
  /** The small line when the document is not in myGroNext. */
  note?: string;
}) {
  const part = item.amount !== item.open && toPaise(item.amount) > toPaise(item.open);
  const badge = dueBadge(item.dueOn, today);
  return (
    <Pressable
      accessibilityRole={onOpen ? 'button' : 'link'}
      accessibilityLabel={onOpen ? `Open ${item.code ?? ''} ${item.number}` : undefined}
      accessibilityState={onOpen ? { busy: !!busy } : undefined}
      disabled={busy}
      onPress={onOpen ?? onPress}
      // redesign 09-12: no coloured left edge; the badge says overdue or due soon
      style={({ pressed }) => [h.due, pressed && pressedFx]}
    >
      {/* Fable 24-11: one compact row: the number and the amount, then the date and its badge */}
      <View style={h.dueRow}>
        <View style={h.dueDoc}>
          <TypeChip code={item.code} />
          <Text style={h.dueNo} numberOfLines={1}>
            {item.number}
          </Text>
          {onOpen && <Icon name="chevron" size={14} color={t.ink500} />}
        </View>
        <Text style={h.dueAmt}>{formatInr(item.open)}</Text>
      </View>
      <View style={h.dueRow}>
        {/* review P1 (Fable 24-11): one shape for every row, the date always */}
        <Text style={[h.sub, h.dueSub]}>
          {item.dueOn ? `due ${formatDmy(item.dueOn)}` : `before ${formatDmy(item.postedOn)}`}
          {part && (
            <>
              {' · still open of '}
              <Text style={h.subBold}>{formatInr(item.amount)}</Text>
            </>
          )}
        </Text>
        <StatusBadge badge={badge} soft />
      </View>
      {busy && <Text style={h.sub}>Opening…</Text>}
      {note !== undefined && (
        <Text style={h.sub} accessibilityLiveRegion="polite">
          {note}
        </Text>
      )}
    </Pressable>
  );
}

/**
 * The orders' one line (owner 11-12-2026): "2 awaiting approval · 1 on the way", a part with
 * nothing left out; null when both are 0. Awaiting: received or part approved; on the way:
 * dispatched (never a day the goods will come, Ruling 92).
 */
export function ordersLine(list: readonly OrderSummary[]): string | null {
  const waiting = list.filter((x) => x.state === 'received' || x.state === 'part_approved').length;
  const moving = list.filter((x) => x.state === 'dispatched').length;
  const parts = [
    ...(waiting > 0 ? [`${waiting} awaiting approval`] : []),
    ...(moving > 0 ? [`${moving} on the way`] : []),
  ];
  return parts.length > 0 ? parts.join(' · ') : null;
}

/**
 * The Total Receivable card at the foot of Home (owner 11-12-2026: "kept at last"; one card, not
 * a summary slider under the hero). The label is always "Total Receivable". The figure with Dr/Cr
 * (cheques in hand included), the bills and credits lines when there are credits (Ruling 431(k)),
 * "₹X overdue" in red when any, "₹Y due in 7 days", a thin ageing bar (the red share overdue),
 * the orders' line; then the children (the oldest bills). The top opens Outstanding.
 */
export function ReceivableCard({
  sum,
  split,
  onOpen,
  ordersLine: line,
  onOrders,
  children,
}: {
  sum: { outstanding: string; overdue: string };
  split: { overdue: string; week: string; later: string; credits: string; total: string } | null;
  onOpen: () => void;
  ordersLine: string | null;
  onOrders?: () => void;
  children?: ReactNode;
}) {
  const lines = accountLines(sum, split);
  const extra = lines.filter((l) => l.key === 'bills' || l.key === 'credits');
  const overdue = split ? split.overdue : sum.overdue;
  const week = split?.week ?? '0.00';
  const od = Number(toPaise(overdue));
  const wk = Number(toPaise(week));
  const later = Number(toPaise(split?.later ?? '0.00'));
  const owed = Math.max(1, od + wk + later);
  return (
    <View style={h.rc} accessibilityLabel="Total Receivable">
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`Total Receivable ${formatDrCr(sum.outstanding)}${
          od > 0 ? `, ${formatInr(overdue)} overdue` : ''
        }${wk > 0 ? `, ${formatInr(week)} due in 7 days` : ''}. Opens Outstanding.`}
        onPress={onOpen}
        style={({ pressed }) => [pressed && pressedFx]}
      >
        <View style={h.rcHead}>
          <Text style={h.rcLabel}>Total Receivable</Text>
          <Icon name="chevron" size={18} color={t.ink700} />
        </View>
        <Text style={h.rcFig}>{formatDrCr(sum.outstanding)}</Text>
        <Text style={h.rcNote}>incl. cheques in hand · amounts include GST</Text>
        {extra.map((l) => (
          <View key={l.key} style={h.rcLine}>
            <Text style={h.rcLineLabel}>{l.label}</Text>
            <Text style={h.rcLineFig}>
              {l.credit ? `−${formatInr(l.money)}` : formatInr(l.money)}
            </Text>
          </View>
        ))}
        {(od > 0 || wk > 0) && (
          <View style={h.rcDue}>
            {od > 0 && (
              <Text style={[h.rcDueText, h.red]}>
                <Text style={h.rcDueFig}>{formatInr(overdue)}</Text> overdue
              </Text>
            )}
            {wk > 0 && (
              <Text style={h.rcDueText}>
                <Text style={[h.rcDueFig, h.ink]}>{formatInr(week)}</Text> due in 7 days
              </Text>
            )}
          </View>
        )}
        {/* the ageing bar: overdue red, due in 7 days dark grey, later light grey */}
        <View style={h.rcBar} accessible={false}>
          {od > 0 && <View style={[h.rcSeg, h.rcSegBad, { flex: od / owed }]} />}
          {wk > 0 && <View style={[h.rcSeg, h.rcSegWeek, { flex: wk / owed }]} />}
          <View style={{ flex: Math.max(0, later / owed) }} />
        </View>
      </Pressable>
      {line !== null && onOrders && (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`Your orders: ${line}`}
          onPress={onOrders}
          style={({ pressed }) => [h.rcOrders, pressed && pressedFx]}
        >
          <Icon name="orders" size={18} color={t.ink700} />
          <Text style={h.rcOrdersText} numberOfLines={1}>
            {line}
          </Text>
          <Icon name="chevron" size={16} color={t.ink700} />
        </Pressable>
      )}
      {children}
    </View>
  );
}

/**
 * Home, shop first (Rulings 127, 137; review P1 points 7, 8, 15): the hero, then Buy again, Shop
 * by category, Bundles, New launches (each only when it has something), Keep shopping for,
 * Recently viewed, Shop by brand, then the account card (Total Receivable Dr/Cr, overdue in red
 * when any, credits to adjust: Ruling 431(k)'s split, no new arithmetic; the three oldest open
 * bills; "View outstanding"), the GroNext team, and "From GroNext" (the portal's slides, only
 * when it has some; Ruling 215). No documents modules (Documents is a tab). Ruling 399: no ledger.
 * The money band with the ageing bar and the number cards is on Outstanding. No stock, no
 * ordering, no "Pay now".
 */
export function HomeScreen({
  me,
  today,
  go,
  shop,
  report,
  orders,
  letter,
  scheme,
}: {
  /** Schemes (owner 04-12-2026): open one scheme (Schemes for you); absent for a role without prices. */
  scheme?: (code: string) => void;
  /** Ruling 401: open one letter (the New letters strip); absent for a role without Letters. */
  letter?: (id: string) => void;
  me: Me;
  today: string;
  go: (t: Dest) => void;
  /** Open Report a problem (under the Account tab). */
  report: () => void;
  /** Open a Shop screen (it switches to the Shop tab); absent for roles without the catalogue. */
  shop?: (r: ShopRoute) => void;
  /** Open Your Orders; absent for a person who may not see orders (Ruling 350 summary card). */
  orders?: () => void;
}) {
  // Owner 09-12-2026: a brand login's Home is this Home, without a store's own parts: its
  // account reads are never asked (useAccountQuery), and the team sheet (bills and payments) is left out.
  const brand = useBrandView();
  const q = useAccountQuery('/account/summary', AccountSummaryResponse);
  const qo = useAccountQuery('/account/outstanding', OutstandingResponse);
  const sum = q.state === 'ok' ? q.data : undefined;
  const o = qo.state === 'ok' ? qo.data : undefined;
  const split = o ? openSplit(o.items, today) : null;
  const owed = o ? owedItems(o.items) : [];
  // Ruling 385: an open bill opens its document, as an Outstanding row does.
  const mayDetail = can(me.role, 'documents.pdf');
  const [doc, setDoc] = useState<DocumentRow | null>(null);
  const [finding, setFinding] = useState<string | null>(null);
  const [note, setNote] = useState<{ at: string; text: string } | null>(null);
  // Home preview (owner 11-12-2026): the orders' one line in the Total Receivable card
  const [orderList, setOrderList] = useState<OrderSummary[] | null>(null);
  const mayOrders = orders !== undefined && !brand;
  useEffect(() => {
    if (!mayOrders) return;
    let live = true;
    orderingApi.orders().then(
      (x) => live && setOrderList(x),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [mayOrders]);
  const orderLine = orderList ? ordersLine(orderList) : null;
  const openItem = async (i: OpenItem) => {
    if (finding !== null) return;
    setNote(null);
    setFinding(i.id);
    const r = await lookUpDocument(i);
    setFinding(null);
    if ('doc' in r) setDoc(r.doc);
    else setNote({ at: i.id, text: r.note });
  };

  return (
    <StackView
      onBack={() => setDoc(null)}
      layers={[
        // Kept mounted under the document, so Back returns to the same scroll position.
        {
          key: 'list',
          node: (
            <View style={h.fill}>
              <EdgeScroll
                style={h.scroll}
                contentContainerStyle={h.body}
                keyboardShouldPersistTaps="handled"
              >
                {/* Ruling 419: shortcuts, the banner carousel and the cards over its foot (they
                    replace Ruling 350's summary cards), then the rails. */}
                <HomeHero
                  me={me}
                  today={today}
                  go={go}
                  shop={shop}
                  orders={orders}
                  letter={letter}
                />
                <HomeSchemes
                  may={scheme !== undefined}
                  onAll={() => go('schemes')}
                  onOpen={(code) => scheme?.(code)}
                />
                {shop && <CatalogueRails open={shop} />}
                {/* owner 08-12-2026: the gentle notifications reminder, under the first rail */}
                {me.features.push && <PushReminder surface="home" me={me} features={PUSH_ON} />}
                {/* Ruling 406: Keep shopping for, then Your recently viewed items. */}
                {shop && <RecentRows open={shop} />}
                {/* Review P1 point 7: Shop by brand after the recent rows */}
                {shop && <CatalogueBrands open={shop} />}
                <LettersStrip
                  may={letter !== undefined}
                  onAll={() => go('letters')}
                  onOpen={(id) => letter?.(id)}
                />
                {/* review P1 point 64: a failed read keeps the account card's box */}
                {q.state === 'error' || q.state === 'not_found' ? (
                  <Sheet label="Total Receivable">
                    <SectionHeader accent title="Total Receivable" />
                    <Notice q={q} />
                  </Sheet>
                ) : q.state === 'loading' ? (
                  // Ruling 433 (review point 13): the card's skeleton, not a loading line
                  <Sheet label="Total Receivable">
                    <SectionHeader accent title="Total Receivable" />
                    <SkeletonAccountCard />
                  </Sheet>
                ) : (
                  <Notice q={q} />
                )}
                {(q.state === 'ok' || q.state === 'loading') && (
                  <>
                    {sum && (
                      <ReceivableCard
                        sum={sum}
                        split={split}
                        onOpen={() => go('outstanding')}
                        ordersLine={orderLine}
                        onOrders={orders}
                      >
                        {/* Review P1 point 7: the oldest open bills (was its own "Open bills") */}
                        <View style={h.bills} accessibilityLabel="Oldest open bills">
                          <Text style={h.billsTitle} accessibilityRole="header">
                            Oldest open bills
                          </Text>
                          {o && owed.length === 0 && (
                            <Text style={h.empty}>Nothing outstanding</Text>
                          )}
                          {o &&
                            owed
                              .slice(0, HOME_BILLS)
                              .map((i) => (
                                <DueCard
                                  key={i.id}
                                  item={i}
                                  today={today}
                                  onPress={() => go('outstanding')}
                                  onOpen={
                                    openItemOpens(i, mayDetail) ? () => void openItem(i) : undefined
                                  }
                                  busy={finding === i.id}
                                  note={note?.at === i.id ? note.text : undefined}
                                />
                              ))}
                        </View>
                        <Pressable
                          accessibilityRole="link"
                          onPress={() => go('outstanding')}
                          style={({ pressed }) => [h.count, pressed && pressedFx]}
                        >
                          <Text style={h.countText}>
                            {owed.length > HOME_BILLS
                              ? `Show all ${owed.length} open items ›`
                              : 'View outstanding ›'}
                          </Text>
                        </Pressable>
                      </ReceivableCard>
                    )}
                  </>
                )}
                {/* Always shown, also when the account figures cannot be (never an empty Home). */}
                {!brand && <TeamSheet onReport={report} />}
                <GroNextSlides />
                {q.asOf && <AsOf asOf={q.asOf} />}
              </EdgeScroll>
            </View>
          ),
        },
        ...(doc
          ? [
              {
                key: `doc-${doc.id}`,
                node: (
                  <DocumentDetailScreen
                    row={doc}
                    today={today}
                    mayPdf={mayDetail}
                    onBack={() => setDoc(null)}
                    backLabel="Home"
                    openProduct={shop ? (id) => shop({ name: 'product', id }) : undefined}
                    role={me.role}
                    firmName={me.firm.name}
                    openOutstanding={() => go('outstanding')}
                  />
                ),
              },
            ]
          : []),
      ]}
    />
  );
}

export const h = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: t.floor },
  body: { gap: cardGap, paddingBottom: 16 },
  moneyLabel: { fontFamily: fontFamily.regular, fontSize: 15, color: t.ink700 },
  figSub: { fontSize: 13, color: t.ink600 },
  sub: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: t.ink600 },
  subBold: { fontFamily: fontFamily.bold, color: t.ink900 },
  rail: { gap: 10, paddingHorizontal: 16, paddingBottom: 16 },
  card: {
    width: 136,
    minHeight: 124,
    padding: 12,
    gap: 4,
    borderRadius: r.card,
    backgroundColor: t.surface,
    ...lift,
  },
  cardTitle: { fontFamily: fontFamily.bold, fontSize: 14, color: t.ink900 },
  cardValue: {
    marginTop: 'auto',
    fontFamily: fontFamily.semibold,
    fontSize: 20,
    color: t.ink900,
  },
  cardNote: { fontFamily: fontFamily.regular, fontSize: 12, color: t.link },
  red: { color: t.red700 },
  acctLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 6,
  },
  acctLabel: { flexShrink: 1, fontFamily: fontFamily.regular, fontSize: 15, color: t.ink700 },
  acctFig: { fontFamily: fontFamily.bold, fontSize: 18, color: t.ink900 },
  // redesign 09-12: no coloured side stripe; overdue lines are red words
  acctEdge: { gap: 6, paddingLeft: 0, borderLeftWidth: 0, marginBottom: 6 },
  acctFirst: { flexDirection: 'column', alignItems: 'flex-start', gap: 2 },
  acctBig: { fontSize: 28, lineHeight: 34, letterSpacing: -0.4, fontVariant: ['tabular-nums'] },
  empty: { fontFamily: fontFamily.regular, fontSize: 15, color: t.ink700 },
  dueGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  bills: {
    gap: 8,
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: t.line200,
  },
  billsTitle: { fontFamily: fontFamily.bold, fontSize: 15, lineHeight: 20, color: t.ink900 },
  fill: { flex: 1 },
  hidden: { display: 'none' },
  due: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    gap: 2,
    borderRadius: r.tile,
    // redesign 09-12: a plain outlined row (Ruling 428's 4 px status edge is gone)
    borderWidth: 1,
    borderColor: t.line300,
    backgroundColor: t.cardBg,
  },
  dueRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  dueSub: { flexShrink: 1 },
  dueDoc: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  dueNo: { flexShrink: 1, fontFamily: fontFamily.medium, fontSize: 14, color: t.ink700 },
  dueAmt: { fontFamily: fontFamily.semibold, fontSize: 16, color: t.ink900 },
  count: { minHeight: 44, justifyContent: 'center', marginTop: 4 },
  countText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.ink900 },
  rc: {
    marginHorizontal: 12,
    padding: 18,
    borderRadius: 20,
    backgroundColor: t.cardBg,
  },
  rcHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  rcLabel: { fontFamily: fontFamily.medium, fontSize: 14, lineHeight: 20, color: t.ink700 },
  rcFig: {
    marginTop: 2,
    fontFamily: fontFamily.bold,
    fontSize: 30,
    lineHeight: 36,
    letterSpacing: -0.5,
    color: t.ink900,
    fontVariant: ['tabular-nums'],
  },
  rcNote: { fontFamily: fontFamily.regular, fontSize: 12, lineHeight: 16, color: t.ink600 },
  rcLine: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 },
  rcLineLabel: { fontFamily: fontFamily.regular, fontSize: 14, color: t.ink700 },
  rcLineFig: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.ink900 },
  rcDue: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 2, marginTop: 12 },
  rcDueText: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 20, color: t.ink700 },
  rcDueFig: { fontFamily: fontFamily.semibold, fontVariant: ['tabular-nums'] },
  ink: { color: t.ink900 },
  rcBar: {
    flexDirection: 'row',
    height: 6,
    marginTop: 10,
    borderRadius: 3,
    overflow: 'hidden',
    backgroundColor: t.line200,
  },
  rcSeg: { height: 6 },
  rcSegBad: { backgroundColor: t.red700 },
  rcSegWeek: { backgroundColor: t.ink500 },
  rcOrders: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 48,
    marginTop: 14,
    paddingTop: 4,
    borderTopWidth: 1,
    borderTopColor: t.line200,
  },
  rcOrdersText: { flex: 1, fontFamily: fontFamily.medium, fontSize: 14, color: t.ink900 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: { width: '31.5%', gap: 2 },
  tileArt: {
    aspectRatio: 1,
    marginBottom: 6,
    borderRadius: r.tile,
    backgroundColor: t.tile,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileChip: { position: 'absolute', top: 8, left: 8 },
  tileLabel: { fontFamily: fontFamily.regular, fontSize: 14, color: t.ink900 },
  act: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 56,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
  },
  actChip: { width: 40 },
  actMain: { flex: 1 },
  actText: { fontFamily: fontFamily.regular, fontSize: 15, color: t.ink900 },
  void: { color: t.ink600, textDecorationLine: 'line-through' },
  actAmt: { alignItems: 'flex-end' },
  actGap: { gap: 4 },
  actFig: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
});

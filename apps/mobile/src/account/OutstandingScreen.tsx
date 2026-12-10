import { useState } from 'react';
import { useReadable } from '../ui/Readable';
import { HowToPay, HowToPayGeneral } from './HowToPay';
import { RecentInvoices } from './RecentInvoices';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Band, EdgeList, EdgeScroll } from '../ui/Bleed';
import {
  OutstandingResponse,
  ageingOf,
  openSplit,
  dueBadge,
  formatDrCr,
  formatInr,
  wholeInr,
  sumMoney,
  toPaise,
  type Badge,
  type OpenGroup,
  type DocumentRow,
  type OpenItem,
  type Role,
} from '@mygronext/shared';
import { fontFamily, t, TARGET } from '../theme';
import { StackView } from '../nav/StackView';
import { SkeletonOutstanding } from '../ui/Skeleton';
import { DocumentDetailScreen } from './DocumentDetail';
import { Icon } from './icons';
import { lookUpDocument } from './lookUpDocument';
import {
  glanceCards,
  isRolled,
  openGroups,
  openItemOpens,
  openItemLabel,
  openItemDates,
  openItemWhen,
  type Dest,
} from './model';
import { useAccountQuery } from './useAccountQuery';
import {
  AgeingBar,
  AsOf,
  BigAmount,
  Chip,
  GroupHead,
  HelpCard,
  Notice,
  PageHead,
  Sheet,
  SheetPart,
  listPage,
  StatusBadge,
  TypeChip,
} from './ui';
import { h } from './HomeScreen';
import { useUsageView } from '../usage';
import { useWindow } from '../ui/useLayout';
import { pressedFx } from '../ui/ds';

/** "₹1,000.00" when owed, "₹1,000.00 Cr" in the partner's favour. */
export const amount = (m: string) => (toPaise(m) < 0n ? formatDrCr(m) : formatInr(m));

/** One item of the virtualised open-items list (F9): a group's head or an open item. */
export type OpenListItem =
  | { kind: 'head'; key: string; name: string; meta: string }
  | { kind: 'row'; key: string; i: OpenItem; group: OpenGroup };

/** The groups shown, flat: each group's head, then its items (pure, for tests). */
export function openListItems(groups: ReturnType<typeof openGroups>): OpenListItem[] {
  const out: OpenListItem[] = [];
  for (const g of groups) {
    out.push({
      kind: 'head',
      key: `g-${g.key}`,
      name: g.label,
      meta: `${g.rows.length} ${g.rows.length === 1 ? 'item' : 'items'}, ${amount(sumMoney(g.rows.map((r) => r.open)))}`,
    });
    for (const i of g.rows) out.push({ kind: 'row', key: `${g.key}-${i.id}`, i, group: g.key });
  }
  return out;
}

function badgeOf(i: OpenItem, g: OpenGroup, today: string): Badge {
  if (g === 'cheque') return { tone: 'neutral', text: 'In hand' };
  if (g === 'credit') return { tone: 'credit', text: 'Credit' };
  return dueBadge(i.dueOn, today);
}

/**
 * One open item. Ruling 385: an IN, CN or GR item with `onOpen` is a button with a subtle
 * chevron that opens the document (Ruling 385); `note` is the small line under
 * it (the document is not in myGroNext, or could not be read). Pure, for tests.
 *
 * Review P1 point 54: a 64 px row: line 1 the chip, number and amount; line 2 "Dated 20-08 · due
 * 20-08" (and "of ₹…" for a part-paid bill) with the status chip on the right. Ruling 433 (review
 * point 50): the same row as a document's (DocRow); Outstanding's own part is the due date.
 */
export function OpenItemRow({
  item: i,
  badge,
  onOpen,
  busy,
  note,
  today,
}: {
  item: OpenItem;
  badge: Badge;
  onOpen?: () => void;
  busy?: boolean;
  note?: string;
  /** For the short dates ("20-08" this year); without it, the dates in full. */
  today?: string;
}) {
  const when = today ? openItemDates(i, today) : openItemWhen(i);
  const part = i.kind === 'document' && toPaise(i.amount) > toPaise(i.open) && toPaise(i.open) > 0n;
  const body = (
    <>
      <View style={o_.line}>
        <View style={o_.doc}>
          {i.kind === 'cheque' ? (
            <Icon name="cheque" size={20} color={t.ink700} />
          ) : (
            <TypeChip code={i.code} />
          )}
          <Text style={o_.no} numberOfLines={isRolled(i) ? 2 : 1}>
            {openItemLabel(i)}
            {i.kind === 'cheque' && !isRolled(i) && i.cheque?.bank ? (
              <Text style={o_.bank}> {i.cheque.bank}</Text>
            ) : null}
          </Text>
        </View>
        <View style={o_.right}>
          <Text style={o_.open}>{amount(i.open)}</Text>
          {onOpen && <Icon name="chevron" size={14} color={t.ink500} />}
        </View>
      </View>
      <View style={o_.line}>
        {/* Ruling 511: a part-paid row's "of ₹…" wraps to a second line rather than being cut */}
        <Text style={[o_.meta, o_.fill]} numberOfLines={part ? 2 : 1}>
          {part ? `${when} · of ${amount(i.amount)}` : when}
        </Text>
        <StatusBadge badge={badge} soft />
      </View>
      {busy && <Text style={o_.meta}>Opening…</Text>}
      {note !== undefined && (
        <Text style={o_.note} accessibilityLiveRegion="polite">
          {note}
        </Text>
      )}
    </>
  );
  return onOpen ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${i.code ?? ''} ${i.number}`}
      accessibilityState={{ busy: !!busy }}
      disabled={busy}
      onPress={onOpen}
      style={({ pressed }) => [o_.row, o_.tap, pressed && pressedFx]}
    >
      {body}
    </Pressable>
  ) : (
    <View style={o_.row}>{body}</View>
  );
}

/**
 * Outstanding: the total and its ageing, the number cards (moved from Home, Ruling 127), chips to
 * narrow the list, every open item grouped overdue first with a badge, then the buckets. Ruling
 * 399: every figure is from the open documents and cheques in hand; no ledger balance, no
 * "= Ledger balance" line and no link to a ledger.
 */
export function OutstandingScreen({
  today,
  go,
  onBack,
  mayDetail = false,
  openProduct,
  role,
  firmName,
}: {
  today: string;
  go: (t: Dest) => void;
  /** Back to the You page (Ruling 348). */
  onBack?: () => void;
  /** documents.pdf (the detail's own permission): IN / CN / GR rows open the document. */
  mayDetail?: boolean;
  openProduct?: (id: string) => void;
  /** Ruling 351: passed to the document detail. */
  role?: Role;
  firmName?: string;
}) {
  const readable = useReadable();
  const q = useAccountQuery('/account/outstanding', OutstandingResponse);
  useUsageView('outstanding_view');
  const o = q.state === 'ok' ? q.data : undefined;
  const [show, setShow] = useState<OpenGroup | 'all'>('all');
  // Ruling 492 (owner 02-12-2026): on a wide window the at-a-glance cards share the row
  const glanceFill = useWindow().wide;
  const groups = o ? openGroups(o.items, today) : [];
  const split = o ? openSplit(o.items, today) : null;
  const visible = show === 'all' ? groups : groups.filter((g) => g.key === show);
  const rows = o && o.items.length > 0 ? openListItems(visible) : [];
  // Ruling 385: the document a row opened, the row being looked up, and a row's note.
  const [doc, setDoc] = useState<DocumentRow | null>(null);
  const [finding, setFinding] = useState<string | null>(null);
  const [note, setNote] = useState<{ at: string; text: string } | null>(null);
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
            <View style={o_.fill}>
              {/* Deep review F9: the open items as one virtualised list (FlatList) */}
              <EdgeList
                style={h.scroll}
                contentContainerStyle={readable(listPage.body)}
                data={rows}
                keyExtractor={(i) => i.key}
                initialNumToRender={24}
                windowSize={9}
                renderItem={({ item, index }) => (
                  <SheetPart first={index === 0}>
                    {item.kind === 'head' ? (
                      <GroupHead name={item.name} meta={item.meta} />
                    ) : (
                      <OpenItemRow
                        item={item.i}
                        badge={badgeOf(item.i, item.group, today)}
                        today={today}
                        onOpen={
                          openItemOpens(item.i, mayDetail) ? () => void openItem(item.i) : undefined
                        }
                        busy={finding === item.i.id}
                        note={note?.at === item.i.id ? note.text : undefined}
                      />
                    )}
                  </SheetPart>
                )}
                ListHeaderComponent={
                  <View style={[listPage.head, rows.length > 0 && listPage.headGap]}>
                    <PageHead title="Outstanding" onBack={onBack} />
                    <Notice q={q} loading={<SkeletonOutstanding />} />
                    {o && o.items.length === 0 && (
                      <Text style={o_.emptyBig}>Nothing outstanding</Text>
                    )}
                    {o && o.items.length > 0 && (
                      <>
                        <Band style={o_.band}>
                          <View style={o_.money} accessibilityLabel="Total outstanding">
                            <Text style={h.moneyLabel}>
                              Total outstanding{' '}
                              <Text style={h.figSub}>(incl. cheques in hand)</Text>
                            </Text>
                            <BigAmount value={o.total} />
                            {/* review P0 point 51: the sum once, in full, when a credit is netted */}
                            {split && toPaise(split.credits) < 0n && (
                              <Text style={o_.split}>
                                Bills {formatInr(sumMoney([o.total, split.credits.slice(1)]))}, less
                                credits to adjust {formatInr(split.credits)}
                              </Text>
                            )}
                            <Text style={h.sub}>Amounts include GST</Text>
                            <AgeingBar ageing={ageingOf(o.items, today)} />
                          </View>
                          <EdgeScroll
                            horizontal
                            showsHorizontalScrollIndicator={false}
                            contentContainerStyle={glanceFill ? [h.rail, { flexGrow: 1 }] : h.rail}
                            accessibilityLabel="At a glance"
                          >
                            {glanceCards(o, today).map((c) => (
                              <Pressable
                                key={c.title}
                                accessibilityRole="link"
                                onPress={() => go(c.to)}
                                style={({ pressed }) => [
                                  glanceFill ? [h.card, { flexGrow: 1, flexBasis: 0 }] : h.card,
                                  pressed && pressedFx,
                                ]}
                              >
                                <Text style={h.cardTitle}>{c.title}</Text>
                                {/* review P1 point 53: a full-rupee figure never clips its card */}
                                <Text
                                  style={[h.cardValue, c.bad && h.red]}
                                  numberOfLines={1}
                                  adjustsFontSizeToFit
                                  minimumFontScale={0.7}
                                >
                                  {c.value === null
                                    ? '—'
                                    : 'money' in c.value
                                      ? wholeInr(c.value.money)
                                      : String(c.value.count)}
                                </Text>
                                <Text style={h.cardNote}>{c.note}</Text>
                              </Pressable>
                            ))}
                          </EdgeScroll>
                        </Band>

                        <EdgeScroll
                          horizontal
                          showsHorizontalScrollIndicator={false}
                          style={o_.chipsWrap}
                          contentContainerStyle={o_.chips}
                        >
                          <Chip
                            label="All"
                            count={o.items.length}
                            on={show === 'all'}
                            onPress={() => setShow('all')}
                          />
                          {groups.map((g) => (
                            <Chip
                              key={g.key}
                              label={g.label}
                              count={g.rows.length}
                              on={show === g.key}
                              onPress={() => setShow(g.key)}
                            />
                          ))}
                        </EdgeScroll>
                      </>
                    )}
                  </View>
                }
                ListFooterComponent={
                  <>
                    {rows.length > 0 && <SheetPart last />}
                    <View style={listPage.foot}>
                      {o && o.items.length > 0 && (
                        <>
                          <Sheet label="Outstanding by due date" dense>
                            <Text style={o_.cardTitle} accessibilityRole="header">
                              By due date
                            </Text>
                            {(
                              [
                                ['Overdue', split!.overdue],
                                ['Due in 7 days', split!.week],
                                ['Due later', split!.later],
                                ...(toPaise(split!.credits) < 0n
                                  ? ([['Credits to adjust', split!.credits]] as const)
                                  : []),
                                ['Cheques in hand', o.chequesInHand],
                              ] as const
                            ).map(([label, v]) => (
                              <View key={label} style={o_.bucket}>
                                <Text style={o_.bucketLabel}>{label}</Text>
                                <Text
                                  style={[
                                    o_.bucketFig,
                                    label === 'Overdue' && toPaise(v) > 0n && h.red,
                                    label === 'Credits to adjust' && o_.credit,
                                  ]}
                                >
                                  {label === 'Credits to adjust' ? `−${formatInr(v)}` : amount(v)}
                                </Text>
                              </View>
                            ))}
                            <View style={[o_.bucket, o_.total]}>
                              <Text style={[o_.bucketLabel, o_.strong]}>
                                Total outstanding{' '}
                                <Text style={h.figSub}>(incl. cheques in hand)</Text>
                              </Text>
                              <Text style={[o_.bucketFig, o_.strong]}>{formatDrCr(o.total)}</Text>
                            </View>
                          </Sheet>
                          {/* Ruling 433 (review point 55): only with the firm's account or UPI ID */}
                          <HowToPay payTo={o.payTo} />
                          <HowToPayGeneral payTo={o.payTo} />
                          <RecentInvoices
                            today={today}
                            onOpen={mayDetail ? setDoc : undefined}
                            onAll={() => go('documents')}
                          />
                          <View style={o_.pad}>
                            <HelpCard />
                          </View>
                        </>
                      )}
                      {o && q.asOf && <AsOf asOf={q.asOf} />}
                    </View>
                  </>
                }
              />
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
                    backLabel="Outstanding"
                    openProduct={openProduct}
                    role={role}
                    firmName={firmName}
                  />
                ),
              },
            ]
          : []),
      ]}
    />
  );
}

export const o_ = StyleSheet.create({
  head: { backgroundColor: t.surface, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 10 },
  title: { fontFamily: fontFamily.bold, fontSize: 20, lineHeight: 24, color: t.ink900 },
  /** Ruling 348: a row's second line on the compact account pages (13pt, never smaller). */
  meta: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: t.ink600 },
  emptyBig: {
    padding: 28,
    textAlign: 'center',
    fontFamily: fontFamily.regular,
    fontSize: 18,
    color: t.ink700,
    backgroundColor: t.surface,
  },
  band: { backgroundColor: t.band },
  money: { backgroundColor: t.band, paddingHorizontal: 16, paddingVertical: 12, gap: 2 },
  chipsWrap: { backgroundColor: t.surface },
  chips: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingVertical: 10 },
  row: {
    // review P1 point 54: a 64 px row, two lines
    minHeight: 64,
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 8,
    // Ruling 433 (review point 50): one invoice row for Outstanding and Documents: no status
    // edge (was Ruling 430's 4 px); the one status chip says it
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
  },
  line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  fill: { flex: 1 },
  hidden: { display: 'none' },
  /** Ruling 385: a row that opens its document is at least a 44pt target. */
  tap: { minHeight: TARGET },
  right: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  note: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 17, color: t.ink700 },
  doc: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  no: { flexShrink: 1, fontFamily: fontFamily.semibold, fontSize: 16, color: t.ink900 },
  bank: { fontFamily: fontFamily.regular, fontSize: 13, color: t.ink600 },
  open: {
    fontFamily: fontFamily.semibold,
    fontSize: 16,
    color: t.ink900,
    fontVariant: ['tabular-nums'],
  },
  cardTitle: {
    fontFamily: fontFamily.bold,
    fontSize: 18,
    lineHeight: 24,
    marginBottom: 6,
    color: t.ink900,
  },
  bucket: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
  },
  bucketLabel: { flexShrink: 1, fontFamily: fontFamily.regular, fontSize: 15, color: t.ink700 },
  bucketFig: {
    fontFamily: fontFamily.semibold,
    fontSize: 15,
    color: t.ink900,
    fontVariant: ['tabular-nums'],
  },
  credit: { color: t.green700 },
  split: { marginTop: 2, fontFamily: fontFamily.regular, fontSize: 13, color: t.ink700 },
  total: { borderBottomWidth: 0 },
  strong: { fontFamily: fontFamily.bold, color: t.ink900 },
  pad: { paddingHorizontal: 6 },
});

import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  AccountSummaryResponse,
  DocumentsResponse,
  DocumentsSummaryResponse,
  LedgerResponse,
  OutstandingResponse,
  can,
  dueBadge,
  formatDmy,
  formatDrCr,
  formatInr,
  ledgerCounts,
  ledgerParticulars,
  monthStart,
  openItemOpens,
  owedItems,
  statusBadge,
  toPaise,
  type DocumentRow,
  type LedgerLine,
  type Me,
  type OpenItem,
} from '@mygronext/shared';
import { CatalogueRails } from '../shop/HomeRails';
import type { ShopRoute } from '../shop/model';
import { SummaryCards } from '../home/TopBar';
import { fontFamily, lift, r, t } from '../theme';
import { StackView } from '../nav/StackView';
import { DocumentDetailScreen } from './DocumentDetail';
import { GroNextSlides } from './GroNextSlides';
import { DOC_GLYPH, Icon } from './icons';
import { lookUpDocument } from './lookUpDocument';
import { accountLines, thisFinancialYear, type Dest } from './model';
import { useAccountQuery } from './useAccountQuery';
import { TeamSheet } from './Team';
import { AsOf, Notice, SectionHeader, Sheet, StatusBadge, TypeChip } from './ui';

/**
 * C9: an open document still owed, with its due badge. The line under the amount reads as the
 * web's (Ruling 215): "still open of ₹x" when part paid, else "due <date>", else "before <date>".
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
  return (
    <Pressable
      accessibilityRole={onOpen ? 'button' : 'link'}
      accessibilityLabel={onOpen ? `Open ${item.code ?? ''} ${item.number}` : undefined}
      accessibilityState={onOpen ? { busy: !!busy } : undefined}
      disabled={busy}
      onPress={onOpen ?? onPress}
      style={h.due}
    >
      <View style={h.dueDoc}>
        <TypeChip code={item.code} />
        <Text style={h.dueNo} numberOfLines={1}>
          {item.number}
        </Text>
        {onOpen && <Icon name="chevron" size={14} color={t.ink500} />}
      </View>
      <Text style={h.dueAmt}>{formatInr(item.open)}</Text>
      <Text style={h.sub}>
        {part ? (
          <>
            still open of <Text style={h.subBold}>{formatInr(item.amount)}</Text>
          </>
        ) : item.dueOn ? (
          `due ${formatDmy(item.dueOn)}`
        ) : (
          `before ${formatDmy(item.postedOn)}`
        )}
      </Text>
      <StatusBadge badge={dueBadge(item.dueOn, today)} />
      {busy && <Text style={h.sub}>Opening…</Text>}
      {note !== undefined && (
        <Text style={h.sub} accessibilityLiveRegion="polite">
          {note}
        </Text>
      )}
    </Pressable>
  );
}

/** "Recent documents" for roles without the ledger (Ruling 215): the latest five. Pure. */
export function RecentDocuments({
  items,
  today,
  onSeeAll,
}: {
  items: readonly DocumentRow[] | undefined;
  today: string;
  onSeeAll: () => void;
}) {
  return (
    <Sheet>
      <SectionHeader title="Recent documents" link="See all" onLink={onSeeAll} />
      {items && items.length === 0 && <Text style={h.empty}>No documents found</Text>}
      {items?.slice(0, 5).map((d) => (
        <View key={d.id} style={h.act}>
          <View style={h.actChip}>
            <TypeChip code={d.code} />
          </View>
          <View style={h.actMain}>
            <Text style={[h.actText, d.cancelled && h.void]} numberOfLines={1}>
              {d.number}
            </Text>
            <Text style={h.sub}>{formatDmy(d.date)}</Text>
          </View>
          <View style={[h.actAmt, h.actGap]}>
            <Text style={h.actFig}>{formatInr(d.total)}</Text>
            <StatusBadge badge={statusBadge(d.status, d.dueOn, today)} />
          </View>
        </View>
      ))}
    </Sheet>
  );
}

function ActivityRow({ l }: { l: LedgerLine }) {
  const credit = toPaise(l.credit) > 0n;
  return (
    <View style={h.act}>
      <View style={h.actChip}>
        <TypeChip code={l.code} />
      </View>
      <View style={h.actMain}>
        <Text style={[h.actText, l.cancelled && h.void]} numberOfLines={1}>
          {ledgerParticulars(l)}
        </Text>
        <Text style={h.sub}>
          {formatDmy(l.date)}
          {l.code ? `, ${l.code} ${l.number}` : ''}
        </Text>
      </View>
      <View style={h.actAmt}>
        <Text style={[h.actFig, credit && h.green]}>{formatInr(credit ? l.credit : l.debit)}</Text>
        <Text style={[h.actDc, credit && h.green]}>{credit ? 'Cr' : 'Dr'}</Text>
      </View>
    </View>
  );
}

/**
 * Home, shop first (Rulings 127, 137): the product search, then the commerce rails (Brand
 * offers, Shop by category, Bundles, New launches, Bought before; each only when it has
 * something), then the compact "Your account" card (total outstanding Dr/Cr, overdue in red
 * when any, "View outstanding"), open bills, this month's documents with the Statement tile
 * (ledger roles), recent activity (ledger roles) or recent documents (the others), the GroNext
 * team, and "From GroNext" (the portal's slides, only when it has some; Ruling 215). The money band with the ageing bar and the four number cards is on
 * Outstanding. No stock, no ordering, no "Pay now".
 */
export function HomeScreen({
  me,
  today,
  go,
  shop,
  report,
  orders,
}: {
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
  const mayLedger = can(me.role, 'ledger.view');
  const fy = thisFinancialYear(today, 'yesterday');
  const q = useAccountQuery('/account/summary', AccountSummaryResponse);
  const qo = useAccountQuery('/account/outstanding', OutstandingResponse);
  const qd = useAccountQuery(
    `/documents/summary?from=${monthStart(today)}&to=${today}`,
    DocumentsSummaryResponse,
  );
  const ql = useAccountQuery(
    mayLedger ? `/ledger?from=${fy.from}&to=${fy.to}` : null,
    LedgerResponse,
  );
  const docsFy = thisFinancialYear(today, 'today');
  const qr = useAccountQuery(
    mayLedger ? null : `/documents?from=${docsFy.from}&to=${docsFy.to}`,
    DocumentsResponse,
  );
  const sum = q.state === 'ok' ? q.data : undefined;
  const o = qo.state === 'ok' ? qo.data : undefined;
  const lines = ql.state === 'ok' ? ql.data?.lines : undefined;
  const ds = qd.state === 'ok' ? qd.data : undefined;
  const owed = o ? owedItems(o.items) : [];
  const counts = ledgerCounts((lines ?? []).filter((l) => l.date >= monthStart(today)));
  // Ruling 385: an open bill opens its document, as an Outstanding row does.
  const mayDetail = can(me.role, 'documents.pdf');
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
            <View style={h.fill}>
              <ScrollView
                style={h.scroll}
                contentContainerStyle={h.body}
                keyboardShouldPersistTaps="handled"
              >
                {/* Ruling 350: the search sits in the top band now; the rails, then the summary cards. */}
                {shop && <CatalogueRails open={shop} />}
                <SummaryCards
                  today={today}
                  orders={orders !== undefined}
                  onOutstanding={() => go('outstanding')}
                  onDeliveries={() => go('documents')}
                  onOrders={() => orders?.()}
                />
                <Notice q={q} />
                {(q.state === 'ok' || q.state === 'loading') && (
                  <>
                    {sum && (
                      <Sheet label="Your account">
                        <SectionHeader title="Your account" />
                        {accountLines(sum).map((l) => (
                          <View key={l.label} style={h.acctLine}>
                            <Text style={[h.acctLabel, l.bad && h.red]}>
                              {l.label}
                              {l.label === 'Total outstanding' && (
                                <Text style={h.figSub}> (incl. cheques in hand)</Text>
                              )}
                            </Text>
                            <Text style={[h.acctFig, l.bad && h.red]}>
                              {l.bad ? formatInr(l.money) : formatDrCr(l.money)}
                            </Text>
                          </View>
                        ))}
                        <Text style={h.sub}>Amounts include GST</Text>
                        <Pressable
                          accessibilityRole="link"
                          onPress={() => go('outstanding')}
                          style={h.count}
                        >
                          <Text style={h.countText}>View outstanding</Text>
                        </Pressable>
                      </Sheet>
                    )}

                    <Sheet>
                      <SectionHeader
                        title="Open bills"
                        link="See all"
                        onLink={() => go('outstanding')}
                      />
                      {o && owed.length === 0 && <Text style={h.empty}>Nothing outstanding</Text>}
                      {o && owed.length > 0 && (
                        <>
                          <View style={h.dueGrid}>
                            {owed.slice(0, 4).map((i) => (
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
                            style={h.count}
                          >
                            <Text style={h.countText}>
                              Show all {owed.length} open {owed.length === 1 ? 'item' : 'items'}
                            </Text>
                          </Pressable>
                        </>
                      )}
                    </Sheet>

                    <Sheet>
                      <SectionHeader
                        title="Your documents this month"
                        link="See all"
                        onLink={() => go('documents')}
                      />
                      <View style={h.tiles}>
                        {(['IN', 'CN', 'GR'] as const).map((code) => (
                          <Pressable
                            key={code}
                            accessibilityRole="link"
                            onPress={() => go('documents')}
                            style={h.tile}
                          >
                            <View style={h.tileArt}>
                              <View style={h.tileChip}>
                                <TypeChip code={code} />
                              </View>
                              <Icon
                                name={DOC_GLYPH[code] ?? 'documents'}
                                size={30}
                                color={t.ink700}
                              />
                            </View>
                            <Text style={h.tileLabel} numberOfLines={1}>
                              {code === 'IN'
                                ? 'Invoices'
                                : code === 'CN'
                                  ? 'Credit notes'
                                  : 'Goods returns'}
                            </Text>
                            <Text style={h.sub}>
                              {ds ? `${ds.byType[code].count} this month` : ' '}
                            </Text>
                          </Pressable>
                        ))}
                        {mayLedger &&
                          (['RCT', 'JE'] as const).map((code) => (
                            <Pressable
                              key={code}
                              accessibilityRole="link"
                              onPress={() => go('ledger')}
                              style={h.tile}
                            >
                              <View style={h.tileArt}>
                                <View style={h.tileChip}>
                                  <TypeChip code={code} />
                                </View>
                                <Icon
                                  name={DOC_GLYPH[code] ?? 'documents'}
                                  size={30}
                                  color={t.ink700}
                                />
                              </View>
                              <Text style={h.tileLabel}>
                                {code === 'RCT' ? 'Receipts' : 'Journals'}
                              </Text>
                              <Text style={h.sub}>
                                {lines ? `${counts[code]} to yesterday` : ' '}
                              </Text>
                            </Pressable>
                          ))}
                        {mayLedger && (
                          <Pressable
                            accessibilityRole="link"
                            accessibilityLabel={`Statement, ${formatDmy(fy.from)} to ${formatDmy(fy.to)}`}
                            onPress={() => go('ledger')}
                            style={h.tile}
                          >
                            <View style={h.tileArt}>
                              <Icon name="statement" size={30} color={t.ink700} />
                            </View>
                            <Text style={h.tileLabel}>Statement</Text>
                            <Text style={h.sub}>
                              {formatDmy(fy.from).slice(0, 5)} to {formatDmy(fy.to).slice(0, 5)}
                            </Text>
                          </Pressable>
                        )}
                      </View>
                    </Sheet>

                    {mayLedger ? (
                      <Sheet>
                        <SectionHeader
                          title="Recent activity"
                          link="See all"
                          onLink={() => go('ledger')}
                        />
                        {lines && lines.length === 0 && (
                          <Text style={h.empty}>No transactions this year</Text>
                        )}
                        {lines &&
                          lines
                            .slice(-5)
                            .reverse()
                            .map((l, i) => (
                              <ActivityRow key={`${l.date}-${l.number}-${i}`} l={l} />
                            ))}
                        {lines && lines.length > 0 && (
                          <Pressable
                            accessibilityRole="link"
                            onPress={() => go('ledger')}
                            style={h.count}
                          >
                            <Text style={h.countText}>
                              See full ledger ({lines.length} entries)
                            </Text>
                          </Pressable>
                        )}
                      </Sheet>
                    ) : (
                      <RecentDocuments
                        items={qr.state === 'ok' ? qr.data?.items : undefined}
                        today={today}
                        onSeeAll={() => go('documents')}
                      />
                    )}
                  </>
                )}
                {/* Always shown, also when the account figures cannot be (never an empty Home). */}
                <TeamSheet onReport={report} />
                <GroNextSlides />
                {q.asOf && <AsOf asOf={q.asOf} />}
              </ScrollView>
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
  body: { gap: 8, paddingBottom: 16 },
  moneyLabel: { fontFamily: fontFamily.regular, fontSize: 15, color: t.ink700 },
  figSub: { fontSize: 13, color: t.ink600 },
  sub: { fontFamily: fontFamily.regular, fontSize: 12, lineHeight: 16, color: t.ink600 },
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
  cardNote: { fontFamily: fontFamily.regular, fontSize: 12, color: t.amber800 },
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
  green: { color: t.green700 },
  empty: { fontFamily: fontFamily.regular, fontSize: 15, color: t.ink700 },
  dueGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  fill: { flex: 1 },
  hidden: { display: 'none' },
  due: {
    width: '48.5%',
    flexGrow: 1,
    flexBasis: '45%',
    padding: 12,
    gap: 4,
    borderRadius: r.tile,
    backgroundColor: t.tile,
  },
  dueDoc: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dueNo: { flexShrink: 1, fontFamily: fontFamily.medium, fontSize: 13, color: t.ink700 },
  dueAmt: { marginTop: 4, fontFamily: fontFamily.semibold, fontSize: 17, color: t.ink900 },
  count: { minHeight: 44, justifyContent: 'center', marginTop: 4 },
  countText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.amber800 },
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
  actDc: { fontFamily: fontFamily.semibold, fontSize: 11, color: t.ink600 },
});

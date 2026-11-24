import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  AccountSummaryResponse,
  DocumentsResponse,
  DocumentsSummaryResponse,
  OutstandingResponse,
  can,
  dueBadge,
  formatDmy,
  formatDrCr,
  formatInr,
  monthStart,
  openItemOpens,
  openSplit,
  owedItems,
  statusBadge,
  toPaise,
  type DocumentRow,
  type Me,
  type OpenItem,
} from '@mygronext/shared';
import { CatalogueRails } from '../shop/HomeRails';
import { RecentRows } from '../shop/RecentRows';
import type { ShopRoute } from '../shop/model';
import { HomeHero } from '../home/HomeHero';
import { cardGap, fontFamily, home, lift, r, t } from '../theme';
import { StackView } from '../nav/StackView';
import { DocumentDetailScreen } from './DocumentDetail';
import { GroNextSlides } from './GroNextSlides';
import { DOC_GLYPH, Icon } from './icons';
import { lookUpDocument } from './lookUpDocument';
import { accountLines, thisFinancialYear, type Dest } from './model';
import { useAccountQuery } from './useAccountQuery';
import { TeamSheet } from './Team';
import { AsOf, Notice, SectionHeader, Sheet, StatusBadge, TypeChip } from './ui';
import { LettersStrip } from './LettersScreen';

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
  const badge = dueBadge(item.dueOn, today);
  const edge = badge.tone === 'overdue' ? home.bad : badge.tone === 'soon' ? home.soon : t.line300;
  return (
    <Pressable
      accessibilityRole={onOpen ? 'button' : 'link'}
      accessibilityLabel={onOpen ? `Open ${item.code ?? ''} ${item.number}` : undefined}
      accessibilityState={onOpen ? { busy: !!busy } : undefined}
      disabled={busy}
      onPress={onOpen ?? onPress}
      style={[h.due, { borderLeftColor: edge }]}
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
      <StatusBadge badge={badge} soft />
      {busy && <Text style={h.sub}>Opening…</Text>}
      {note !== undefined && (
        <Text style={h.sub} accessibilityLiveRegion="polite">
          {note}
        </Text>
      )}
    </Pressable>
  );
}

/** "Recent documents" (Ruling 215; every role since Ruling 399): the latest five. Pure. */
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
      <SectionHeader accent title="Recent documents" link="See all" onLink={onSeeAll} />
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
            <StatusBadge badge={statusBadge(d.status, d.dueOn, today)} soft />
          </View>
        </View>
      ))}
    </Sheet>
  );
}

/**
 * Home, shop first (Rulings 127, 137): the product search, then the commerce rails (Brand
 * offers, Shop by category, Bundles, New launches, Bought before; each only when it has
 * something), then the compact "Your account" card (total outstanding Dr/Cr, overdue in red
 * when any, "View outstanding"), open bills, this month's documents, recent documents (Ruling
 * 399: no Receipts, Journals or Statement tiles and no ledger activity, for any role), the GroNext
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
  letter,
}: {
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
  const q = useAccountQuery('/account/summary', AccountSummaryResponse);
  const qo = useAccountQuery('/account/outstanding', OutstandingResponse);
  const qd = useAccountQuery(
    `/documents/summary?from=${monthStart(today)}&to=${today}`,
    DocumentsSummaryResponse,
  );
  const docsFy = thisFinancialYear(today, 'today');
  const qr = useAccountQuery(`/documents?from=${docsFy.from}&to=${docsFy.to}`, DocumentsResponse);
  const sum = q.state === 'ok' ? q.data : undefined;
  const o = qo.state === 'ok' ? qo.data : undefined;
  const split = o ? openSplit(o.items, today) : null;
  const ds = qd.state === 'ok' ? qd.data : undefined;
  const owed = o ? owedItems(o.items) : [];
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
                {shop && <CatalogueRails open={shop} />}
                <LettersStrip
                  may={letter !== undefined}
                  onAll={() => go('letters')}
                  onOpen={(id) => letter?.(id)}
                />
                {/* Ruling 406: Keep shopping for, then Your recently viewed items. */}
                {shop && <RecentRows open={shop} />}
                <Notice q={q} />
                {(q.state === 'ok' || q.state === 'loading') && (
                  <>
                    {sum && (
                      <Sheet label="Your account">
                        <SectionHeader accent title="Your account" />
                        <View
                          style={[
                            h.acctEdge,
                            {
                              borderLeftColor: accountLines(sum, split).some((l) => l.bad)
                                ? home.bad
                                : home.ok,
                            },
                          ]}
                        >
                          {accountLines(sum, split).map((l, n) => (
                            <View key={l.label} style={[h.acctLine, n === 0 && h.acctFirst]}>
                              <Text style={[h.acctLabel, l.bad && h.red]}>
                                {l.label}
                                {l.label === 'Total outstanding' && (
                                  <Text style={h.figSub}> (incl. cheques in hand)</Text>
                                )}
                              </Text>
                              <Text style={[h.acctFig, n === 0 && h.acctBig, l.bad && h.red]}>
                                {l.credit
                                  ? `−${formatInr(l.money)}`
                                  : l.bad
                                    ? formatInr(l.money)
                                    : formatDrCr(l.money)}
                              </Text>
                            </View>
                          ))}
                        </View>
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
                        accent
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
                        accent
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
                      </View>
                    </Sheet>

                    <RecentDocuments
                      items={qr.state === 'ok' ? qr.data?.items : undefined}
                      today={today}
                      onSeeAll={() => go('documents')}
                    />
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
  body: { gap: cardGap, paddingBottom: 16 },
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
  acctEdge: { gap: 6, paddingLeft: 12, borderLeftWidth: 4, marginBottom: 6 },
  acctFirst: { flexDirection: 'column', alignItems: 'flex-start', gap: 2 },
  acctBig: { fontSize: 30, lineHeight: 36 },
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
    // Ruling 428: a white card with a 4 px status edge
    borderWidth: 1,
    borderLeftWidth: 4,
    borderColor: t.line300,
    backgroundColor: t.cardBg,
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
});

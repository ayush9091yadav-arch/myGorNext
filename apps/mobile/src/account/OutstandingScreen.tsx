import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  LedgerResponse,
  OutstandingResponse,
  ageingOf,
  dueBadge,
  formatDmy,
  formatDrCr,
  formatInr,
  ledgerBalanceOf,
  shortInr,
  sumMoney,
  toPaise,
  type Badge,
  type OpenGroup,
  type OpenItem,
} from '@mygronext/shared';
import { fontFamily, t } from '../theme';
import { Icon } from './icons';
import { glanceCards, openGroups, thisFinancialYear, type Tab } from './model';
import { useAccountQuery } from './useAccountQuery';
import {
  AgeingBar,
  AsOf,
  BigAmount,
  Chip,
  GroupHead,
  HelpCard,
  Notice,
  Sheet,
  StatusBadge,
  TypeChip,
} from './ui';
import { h } from './HomeScreen';

/** "₹1,000.00" when owed, "₹1,000.00 Cr" in the partner's favour. */
export const amount = (m: string) => (toPaise(m) < 0n ? formatDrCr(m) : formatInr(m));

function badgeOf(i: OpenItem, g: OpenGroup, today: string): Badge {
  if (g === 'cheque') return { tone: 'neutral', text: 'In hand' };
  if (g === 'credit') return { tone: 'credit', text: 'Credit' };
  return dueBadge(i.dueOn, today);
}

/**
 * Outstanding: the total and its ageing, the four number cards (moved from Home, Ruling 127), chips to narrow the list, every open item grouped
 * overdue first with a badge, then the buckets and the one line that ties the total to the
 * ledger (Ruling R15).
 */
export function OutstandingScreen({
  today,
  mayLedger,
  go,
}: {
  today: string;
  mayLedger: boolean;
  go: (t: Tab) => void;
}) {
  const q = useAccountQuery('/account/outstanding', OutstandingResponse);
  const o = q.state === 'ok' ? q.data : undefined;
  const fy = thisFinancialYear(today, 'yesterday');
  const ql = useAccountQuery(
    mayLedger ? `/ledger?from=${fy.from}&to=${fy.to}` : null,
    LedgerResponse,
  );
  const lines = ql.state === 'ok' ? ql.data?.lines : undefined;
  const [show, setShow] = useState<OpenGroup | 'all'>('all');
  const groups = o ? openGroups(o.items, today) : [];
  const visible = show === 'all' ? groups : groups.filter((g) => g.key === show);

  return (
    <ScrollView style={h.scroll} contentContainerStyle={h.body}>
      <View style={o_.head}>
        <Text style={o_.title} accessibilityRole="header">
          Outstanding
        </Text>
      </View>
      <Notice q={q} />
      {o && o.items.length === 0 && <Text style={o_.emptyBig}>Nothing outstanding</Text>}
      {o && o.items.length > 0 && (
        <>
          <View style={o_.band}>
            <View style={o_.money} accessibilityLabel="Total outstanding">
              <Text style={h.moneyLabel}>
                Total outstanding <Text style={h.figSub}>(incl. cheques in hand)</Text>
              </Text>
              <BigAmount value={o.total} />
              <Text style={h.sub}>Amounts include GST</Text>
              <AgeingBar ageing={ageingOf(o.items, today)} />
            </View>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={h.rail}
              accessibilityLabel="At a glance"
            >
              {glanceCards(o, lines, mayLedger, today).map((c) => (
                <Pressable
                  key={c.title}
                  accessibilityRole="link"
                  onPress={() => go(c.to)}
                  style={h.card}
                >
                  <Text style={h.cardTitle}>{c.title}</Text>
                  <Text style={[h.cardValue, c.bad && h.red]}>
                    {c.value === null
                      ? '—'
                      : 'money' in c.value
                        ? shortInr(c.value.money)
                        : String(c.value.count)}
                  </Text>
                  <Text style={h.cardNote}>{c.note}</Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>

          <ScrollView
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
          </ScrollView>

          <Sheet label="Open items">
            {visible.map((g) => (
              <View key={g.key}>
                <GroupHead
                  name={g.label}
                  meta={`${g.rows.length} ${g.rows.length === 1 ? 'item' : 'items'}, ${amount(sumMoney(g.rows.map((r) => r.open)))}`}
                />
                {g.rows.map((i) => {
                  const part =
                    i.kind === 'document' &&
                    toPaise(i.amount) > toPaise(i.open) &&
                    toPaise(i.open) > 0n;
                  return (
                    <View key={i.id} style={o_.row}>
                      <View style={o_.line}>
                        <View style={o_.doc}>
                          {i.kind === 'cheque' ? (
                            <Icon name="cheque" size={20} color={t.ink700} />
                          ) : (
                            <TypeChip code={i.code} />
                          )}
                          <Text style={o_.no} numberOfLines={1}>
                            {i.kind === 'cheque'
                              ? `Cheque ${i.cheque?.number ?? i.number}`
                              : i.number}
                            {i.kind === 'cheque' && i.cheque?.bank ? (
                              <Text style={o_.bank}> {i.cheque.bank}</Text>
                            ) : null}
                          </Text>
                        </View>
                        <Text style={o_.open}>{amount(i.open)}</Text>
                      </View>
                      <View style={o_.line}>
                        <StatusBadge badge={badgeOf(i, g.key, today)} />
                        <Text style={h.sub}>
                          {part
                            ? `of ${amount(i.amount)}`
                            : i.kind === 'cheque' && i.cheque?.date
                              ? formatDmy(i.cheque.date)
                              : formatDmy(i.postedOn)}
                        </Text>
                      </View>
                    </View>
                  );
                })}
              </View>
            ))}
          </Sheet>

          <Sheet label="Outstanding by due date">
            <Text style={o_.cardTitle} accessibilityRole="header">
              By due date
            </Text>
            {(
              [
                ['Overdue', o.overdue],
                ['Due in 7 days', o.dueIn7],
                ['Due later', o.dueLater],
                ['Cheques in hand', o.chequesInHand],
              ] as const
            ).map(([label, v]) => (
              <View key={label} style={o_.bucket}>
                <Text style={o_.bucketLabel}>{label}</Text>
                <Text style={[o_.bucketFig, label === 'Overdue' && toPaise(v) > 0n && h.red]}>
                  {amount(v)}
                </Text>
              </View>
            ))}
            <View style={[o_.bucket, o_.total]}>
              <Text style={[o_.bucketLabel, o_.strong]}>
                Total outstanding <Text style={h.figSub}>(incl. cheques in hand)</Text>
              </Text>
              <Text style={[o_.bucketFig, o_.strong]}>{formatDrCr(o.total)}</Text>
            </View>
            <View style={o_.recon}>
              <Icon name="check" size={18} color={t.green700} />
              <Text style={o_.reconText}>
                Less cheques in hand, already credited in ledger: {amount(o.chequesInHand)} = Ledger
                balance {formatDrCr(ledgerBalanceOf(o))}
              </Text>
            </View>
          </Sheet>
          <View style={o_.pad}>
            <HelpCard />
          </View>
        </>
      )}
      {o && q.asOf && <AsOf asOf={q.asOf} />}
    </ScrollView>
  );
}

export const o_ = StyleSheet.create({
  head: { backgroundColor: t.surface, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 14 },
  title: { fontFamily: fontFamily.bold, fontSize: 22, lineHeight: 28, color: t.ink900 },
  emptyBig: {
    padding: 40,
    textAlign: 'center',
    fontFamily: fontFamily.regular,
    fontSize: 17,
    color: t.ink700,
    backgroundColor: t.surface,
  },
  band: { backgroundColor: t.band },
  money: { backgroundColor: t.band, paddingHorizontal: 16, paddingVertical: 18, gap: 2 },
  chipsWrap: { backgroundColor: t.surface },
  chips: { gap: 8, paddingHorizontal: 16, paddingVertical: 12 },
  row: {
    gap: 6,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
  },
  line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  doc: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  no: { flexShrink: 1, fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
  bank: { fontFamily: fontFamily.regular, fontSize: 13, color: t.ink600 },
  open: { fontFamily: fontFamily.semibold, fontSize: 16, color: t.ink900 },
  cardTitle: { fontFamily: fontFamily.bold, fontSize: 17, marginBottom: 8, color: t.ink900 },
  bucket: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
  },
  bucketLabel: { flexShrink: 1, fontFamily: fontFamily.regular, fontSize: 15, color: t.ink700 },
  bucketFig: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
  total: { borderBottomWidth: 0 },
  strong: { fontFamily: fontFamily.bold, color: t.ink900 },
  recon: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 6,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: t.line200,
  },
  reconText: { flex: 1, fontFamily: fontFamily.regular, fontSize: 13, color: t.ink700 },
  pad: { paddingHorizontal: 16 },
});

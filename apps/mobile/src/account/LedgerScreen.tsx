import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  LedgerResponse,
  formatDmy,
  formatDrCr,
  formatInr,
  ledgerParticulars,
  toPaise,
} from '@mygronext/shared';
import { fontFamily, t } from '../theme';
import { ledgerRows, PHONE_LINES, thisFinancialYear, type LedgerRow, type Range } from './model';
import { PeriodPicker } from './PeriodSheet';
import { useAccountQuery } from './useAccountQuery';
import { AsOf, BigAmount, GroupHead, HelpCard, Notice, Sheet, TypeChip } from './ui';
import { h } from './HomeScreen';
import { PdfButton } from './PdfButton';
import { o_ } from './OutstandingScreen';

const zero = (m: string) => toPaise(m) === 0n;

function Row({ row, onMore }: { row: LedgerRow; onMore: () => void }) {
  switch (row.kind) {
    case 'opening':
    case 'closing':
      return (
        <View style={[l.row, l.edge]}>
          <View style={o_.line}>
            <Text style={l.edgeText}>
              {row.kind === 'opening' ? 'Opening balance' : 'Closing balance'}
            </Text>
            <Text style={l.edgeText}>{formatDrCr(row.balance)}</Text>
          </View>
          <Text style={h.sub}>{formatDmy(row.date)}</Text>
        </View>
      );
    case 'more':
      return (
        <Pressable accessibilityRole="button" onPress={onMore} style={l.more}>
          <Text style={l.moreText}>Load more ({row.hidden} earlier)</Text>
        </Pressable>
      );
    case 'month':
      return (
        <GroupHead
          name={row.label}
          meta={`${row.n} ${row.n === 1 ? 'entry' : 'entries'}, debit ${formatInr(row.debit)}, credit ${formatInr(row.credit)}`}
        />
      );
    case 'line': {
      const x = row.line;
      const cr = !zero(x.credit);
      return (
        <View style={l.row}>
          <View style={o_.line}>
            <View style={o_.doc}>
              <TypeChip code={x.code} />
              <Text style={l.no}>{x.number}</Text>
              <Text style={[l.text, x.cancelled && h.void]} numberOfLines={1}>
                {ledgerParticulars(x)}
              </Text>
            </View>
            {!(zero(x.debit) && zero(x.credit)) && (
              <Text style={[l.amt, cr && h.green]}>{formatInr(cr ? x.credit : x.debit)}</Text>
            )}
          </View>
          <View style={o_.line}>
            <Text style={h.sub}>{formatDmy(x.date)}</Text>
            <Text style={h.sub}>Balance {formatDrCr(x.balance)}</Text>
          </View>
        </View>
      );
    }
    case 'total':
      return (
        <View style={[l.row, l.edge]}>
          <View style={o_.line}>
            <Text style={l.edgeText}>Total</Text>
            <Text style={l.amt}>{formatInr(row.debit)}</Text>
            <Text style={[l.amt, h.green]}>{formatInr(row.credit)}</Text>
          </View>
        </View>
      );
  }
}

/** The ledger's type codes, as the web's "What the codes mean" card (Ruling 214). */
export const LEDGER_CODES: readonly (readonly [string, string])[] = [
  ['IN', 'Invoice'],
  ['CN', 'Credit note'],
  ['GR', 'Goods return'],
  ['RCT', 'Receipt (your payment)'],
  ['JE', 'Journal entry'],
];

/** "What the codes mean": each code chip with its name. */
export function CodesLegend() {
  return (
    <Sheet label="What the codes mean">
      <Text style={o_.cardTitle} accessibilityRole="header">
        What the codes mean
      </Text>
      {LEDGER_CODES.map(([code, name]) => (
        <View key={code} style={l.legendRow}>
          <View style={l.legendChip}>
            <TypeChip code={code} />
          </View>
          <Text style={l.text}>{name}</Text>
        </View>
      ))}
    </Sheet>
  );
}

/**
 * Ledger (Ruling R16, design 22-11-2026): the closing balance first, the period (Ruling 212:
 * presets or typed days, up to yesterday), the four totals, then Opening balance, the lines by
 * month with their running balance (the latest 25 on a phone, earlier ones on request), Total
 * and Closing, and what the codes mean. It runs up to yesterday.
 */
export function LedgerScreen({ today, mayPdf }: { today: string; mayPdf: boolean }) {
  const [range, setRange] = useState<Range>(() => thisFinancialYear(today, 'yesterday'));
  const [all, setAll] = useState(false);
  const q = useAccountQuery(`/ledger?from=${range.from}&to=${range.to}`, LedgerResponse);
  const st = q.state === 'ok' ? q.data : undefined;

  return (
    <ScrollView style={h.scroll} contentContainerStyle={h.body}>
      <View style={o_.head}>
        <Text style={o_.title} accessibilityRole="header">
          Ledger
        </Text>
      </View>
      {st && (
        <View style={o_.money} accessibilityLabel="Closing balance">
          <Text style={h.moneyLabel}>Closing balance</Text>
          <BigAmount value={st.closing} />
          <Text style={h.sub}>On {formatDmy(st.to)}. The ledger runs up to yesterday.</Text>
          {mayPdf && (
            <PdfButton
              path={`/ledger/pdf?from=${range.from}&to=${range.to}`}
              name={`ledger-${range.from}-${range.to}.pdf`}
              label="Ledger PDF"
              a11y={`Open the ledger PDF, ${formatDmy(range.from)} to ${formatDmy(range.to)}`}
            />
          )}
        </View>
      )}
      <PeriodPicker
        value={range}
        today={today}
        until="yesterday"
        onChange={(x) => {
          setRange(x);
          setAll(false);
        }}
      />
      <Notice q={q} />
      {st && (
        <>
          <Sheet label="Statement totals">
            <View style={l.stat4}>
              {(
                [
                  ['Opening', formatDrCr(st.opening)],
                  ['Debit', formatInr(st.debit)],
                  ['Credit', formatInr(st.credit)],
                  ['Closing', formatDrCr(st.closing)],
                ] as const
              ).map(([k, v]) => (
                <View key={k} style={l.stat}>
                  <Text style={h.sub}>{k}</Text>
                  <Text style={[l.statFig, k === 'Credit' && h.green]}>{v}</Text>
                </View>
              ))}
            </View>
          </Sheet>
          <Sheet label="Transactions">
            <Text style={o_.cardTitle}>Transactions</Text>
            {st.lines.length === 0 ? (
              <Text style={h.empty}>No transactions in this period</Text>
            ) : (
              ledgerRows(st, all ? null : PHONE_LINES).map((row, i) => (
                <Row key={i} row={row} onMore={() => setAll(true)} />
              ))
            )}
          </Sheet>
          <CodesLegend />
          <View style={o_.pad}>
            <HelpCard />
          </View>
        </>
      )}
      {st && q.asOf && <AsOf asOf={q.asOf} />}
    </ScrollView>
  );
}

const l = StyleSheet.create({
  row: { gap: 4, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: t.line200 },
  edge: { backgroundColor: t.tile, marginHorizontal: -16, paddingHorizontal: 16 },
  edgeText: { fontFamily: fontFamily.bold, fontSize: 15, color: t.ink900 },
  no: { fontFamily: fontFamily.medium, fontSize: 14, color: t.ink900 },
  text: { flexShrink: 1, fontFamily: fontFamily.regular, fontSize: 14, color: t.ink700 },
  amt: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
  more: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  moreText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.amber800 },
  legendRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 32 },
  legendChip: { width: 40 },
  stat4: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 12 },
  stat: { width: '50%', gap: 2 },
  statFig: { fontFamily: fontFamily.semibold, fontSize: 17, color: t.ink900 },
});

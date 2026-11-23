import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  LedgerResponse,
  formatDmy,
  formatDrCr,
  formatInr,
  ledgerParticulars,
  toPaise,
  type DocumentRow,
  type LedgerLine,
  type Role,
} from '@mygronext/shared';
import { fontFamily, t, TARGET } from '../theme';
import { StackView } from '../nav/StackView';
import { DocumentDetailScreen } from './DocumentDetail';
import { Icon } from './icons';
import { lookUpDocument } from './lookUpDocument';
import {
  ledgerRowOpens,
  ledgerRows,
  PHONE_LINES,
  thisFinancialYear,
  type LedgerRow,
  type Range,
} from './model';
import { PeriodPicker } from './PeriodSheet';
import { useAccountQuery } from './useAccountQuery';
import { AsOf, BigAmount, GroupHead, HelpCard, Notice, PageHead, Sheet, TypeChip } from './ui';
import { h } from './HomeScreen';
import { PdfButton } from './PdfButton';
import { o_ } from './OutstandingScreen';
import { useUsageView } from '../usage';

const zero = (m: string) => toPaise(m) === 0n;

/**
 * One ledger row. Ruling 349: an IN, CN or GR line with `onOpen` is a button with a subtle
 * chevron that opens the document; `note` is the small line under it (the document is not in the
 * portal, or could not be read). Pure, for tests.
 */
export function LedgerRowView({
  row,
  onMore,
  onOpen,
  note,
  busy,
}: {
  row: LedgerRow;
  onMore: () => void;
  onOpen?: () => void;
  note?: string;
  busy?: boolean;
}) {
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
      const body = (
        <>
          <View style={o_.line}>
            <View style={o_.doc}>
              <TypeChip code={x.code} />
              <Text style={l.no}>{x.number}</Text>
              <Text style={[l.text, x.cancelled && h.void]} numberOfLines={1}>
                {ledgerParticulars(x)}
              </Text>
            </View>
            <View style={l.right}>
              {!(zero(x.debit) && zero(x.credit)) && (
                <Text style={[l.amt, cr && h.green]}>{formatInr(cr ? x.credit : x.debit)}</Text>
              )}
              {onOpen && <Icon name="chevron" size={14} color={t.ink500} />}
            </View>
          </View>
          <View style={o_.line}>
            <Text style={o_.meta}>{formatDmy(x.date)}</Text>
            <Text style={o_.meta}>Balance {formatDrCr(x.balance)}</Text>
          </View>
          {busy && <Text style={o_.meta}>Opening…</Text>}
          {note !== undefined && (
            <Text style={l.note} accessibilityLiveRegion="polite">
              {note}
            </Text>
          )}
        </>
      );
      return onOpen ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Open ${x.code ?? ''} ${x.number}`}
          accessibilityState={{ busy: !!busy }}
          disabled={busy}
          onPress={onOpen}
          style={[l.row, l.tap]}
        >
          {body}
        </Pressable>
      ) : (
        <View style={l.row}>{body}</View>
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

/** Ruling 349: the document of a ledger row (the same look-up as Outstanding, Ruling 385). */
export const lookUpLedgerDocument = lookUpDocument;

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
    <Sheet label="What the codes mean" dense>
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
export function LedgerScreen({
  today,
  mayPdf,
  mayDetail = false,
  onBack,
  openProduct,
  role,
  firmName,
}: {
  today: string;
  mayPdf: boolean;
  /** documents.pdf (the detail's own permission): IN / CN / GR rows open the document. */
  mayDetail?: boolean;
  /** Back to the You page (Ruling 348). */
  onBack?: () => void;
  openProduct?: (id: string) => void;
  /** Ruling 351: passed to the document detail. */
  role?: Role;
  firmName?: string;
}) {
  const [range, setRange] = useState<Range>(() => thisFinancialYear(today, 'yesterday'));
  const [all, setAll] = useState(false);
  const q = useAccountQuery(`/ledger?from=${range.from}&to=${range.to}`, LedgerResponse);
  useUsageView('ledger_view');
  const st = q.state === 'ok' ? q.data : undefined;
  // Ruling 349: the document a row opened, the row being looked up, and a row's note.
  const [doc, setDoc] = useState<DocumentRow | null>(null);
  const [finding, setFinding] = useState<number | null>(null);
  const [note, setNote] = useState<{ at: number; text: string } | null>(null);
  const openLine = async (x: LedgerLine, at: number) => {
    if (finding !== null) return;
    setNote(null);
    setFinding(at);
    const r = await lookUpLedgerDocument(x);
    setFinding(null);
    if ('doc' in r) setDoc(r.doc);
    else setNote({ at, text: r.note });
  };

  return (
    <StackView
      onBack={() => setDoc(null)}
      layers={[
        // Kept mounted under the document, so Back returns to the same scroll position.
        {
          key: 'list',
          node: (
            <View style={l.fill}>
              <ScrollView style={h.scroll} contentContainerStyle={h.body}>
                <PageHead title="Ledger" onBack={onBack} />
                {st && (
                  <View style={o_.money} accessibilityLabel="Closing balance">
                    <Text style={h.moneyLabel}>Closing balance</Text>
                    <BigAmount value={st.closing} />
                    <Text style={h.sub}>
                      On {formatDmy(st.to)}. The ledger runs up to yesterday.
                    </Text>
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
                    <Sheet label="Statement totals" dense>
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
                    <Sheet label="Transactions" dense>
                      <Text style={o_.cardTitle}>Transactions</Text>
                      {st.lines.length === 0 ? (
                        <Text style={h.empty}>No transactions in this period</Text>
                      ) : (
                        ledgerRows(st, all ? null : PHONE_LINES).map((row, i) => (
                          <LedgerRowView
                            key={i}
                            row={row}
                            onMore={() => setAll(true)}
                            onOpen={
                              row.kind === 'line' && ledgerRowOpens(row.line, mayDetail)
                                ? () => void openLine(row.line, i)
                                : undefined
                            }
                            busy={finding === i}
                            note={note?.at === i ? note.text : undefined}
                          />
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
                    backLabel="Ledger"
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

const l = StyleSheet.create({
  fill: { flex: 1 },
  hidden: { display: 'none' },
  row: { gap: 3, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: t.line200 },
  tap: { minHeight: TARGET },
  right: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  note: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 17, color: t.ink700 },
  edge: { backgroundColor: t.tile, marginHorizontal: -16, paddingHorizontal: 16 },
  edgeText: { fontFamily: fontFamily.bold, fontSize: 15, color: t.ink900 },
  no: { fontFamily: fontFamily.medium, fontSize: 14, color: t.ink900 },
  text: { flexShrink: 1, fontFamily: fontFamily.regular, fontSize: 14, color: t.ink700 },
  amt: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
  more: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  moreText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.amber800 },
  legendRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 28 },
  legendChip: { width: 40 },
  stat4: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 8 },
  stat: { width: '50%', gap: 1 },
  statFig: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
});

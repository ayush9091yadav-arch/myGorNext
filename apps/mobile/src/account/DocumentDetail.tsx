import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  deliveryChip,
  deliverySteps,
  dispatchDetails,
  DocumentDetailResponse,
  formatDmy,
  lineFacts,
  statusBadge,
  totalsRows,
  type DocumentLine,
  type DocumentRow,
  type InvoiceDelivery,
} from '@mygronext/shared';
import { fontFamily, t, TARGET } from '../theme';
import { Icon } from './icons';
import { h } from './HomeScreen';
import { amount, o_ } from './OutstandingScreen';
import { PdfButton } from './PdfButton';
import { useAccountQuery } from './useAccountQuery';
import { AsOf, Notice, Sheet, StatusBadge, TypeChip } from './ui';

const TITLE: Readonly<Record<DocumentRow['code'], string>> = {
  IN: 'Invoice',
  CN: 'Credit note',
  GR: 'Goods return',
};

/**
 * The delivery chip on a document row (Ruling 345): "Dispatched 21-11", "Out for delivery",
 * "Delivered 22-11", with a truck. Nothing for an invoice that has not left. Pure, for tests.
 */
export function DeliveryChip({ delivery }: { delivery: InvoiceDelivery | null | undefined }) {
  const chip = deliveryChip(delivery);
  if (!chip) return null;
  const done = chip.tone === 'paid';
  return (
    <View style={x.chip} accessibilityLabel={chip.text}>
      <Icon name="truck" size={16} color={done ? t.green700 : t.amber800} />
      <Text style={[x.chipText, done && x.green]}>{chip.text}</Text>
    </View>
  );
}

/** The timeline and the "Dispatch details" block of an invoice (Ruling 345). Pure, for tests. */
export function DeliveryBlock({ date, delivery }: { date: string; delivery: InvoiceDelivery }) {
  const steps = deliverySteps(date, delivery);
  const facts = dispatchDetails(delivery);
  return (
    <Sheet label="Delivery">
      <Text style={o_.cardTitle} accessibilityRole="header">
        Delivery
      </Text>
      <View style={x.steps}>
        {steps.map((s, i) => {
          const last = i === steps.length - 1;
          return (
            <View key={s.label} style={x.step}>
              <View style={x.rail}>
                <View style={[x.dot, last && x.dotNow]} />
                {!last && <View style={x.bar} />}
              </View>
              <View style={x.stepBody}>
                <Text style={[x.stepLabel, last && x.stepNow]}>
                  {s.label}
                  {s.on ? <Text style={x.stepOn}>{`  ${s.on}`}</Text> : null}
                </Text>
                {s.note && <Text style={h.sub}>{s.note}</Text>}
              </View>
            </View>
          );
        })}
      </View>
      {steps.length === 1 && (
        <Text style={h.sub}>Dispatch details show here once the goods leave our warehouse.</Text>
      )}
      {facts.length > 0 && (
        <View style={x.facts} accessibilityLabel="Dispatch details">
          <Text style={x.factsTitle} accessibilityRole="header">
            Dispatch details
          </Text>
          {facts.map((f) => (
            <View key={f.label} style={x.fact}>
              <Text style={x.factLabel}>{f.label}</Text>
              <Text style={x.factValue} selectable>
                {f.value}
              </Text>
            </View>
          ))}
        </View>
      )}
    </Sheet>
  );
}

/** One product line, Amazon order-detail style. Pure, for tests. */
export function LineRow({
  line,
  openProduct,
}: {
  line: DocumentLine;
  openProduct?: (id: string) => void;
}) {
  const f = lineFacts(line);
  const code = [line.model ? `Model ${line.model}` : null, line.itemCode]
    .filter(Boolean)
    .join(' · ');
  const link = line.productId !== null && openProduct !== undefined;
  const name = (
    <Text style={[x.lineName, link && x.link]} numberOfLines={3}>
      {line.name}
    </Text>
  );
  return (
    <View style={x.line}>
      <View style={o_.line}>
        <View style={x.lineMain}>
          {link ? (
            <Pressable
              accessibilityRole="link"
              accessibilityHint="Opens the product page"
              onPress={() => openProduct(line.productId ?? '')}
              hitSlop={6}
            >
              {name}
            </Pressable>
          ) : (
            name
          )}
          {code !== '' && <Text style={h.sub}>{code}</Text>}
        </View>
        <Text style={x.lineTotal}>{amount(line.lineTotal)}</Text>
      </View>
      <Text style={x.lineFact}>{f.price}</Text>
      <Text style={h.sub}>{f.gst}</Text>
    </View>
  );
}

/**
 * A document's detail (Rulings 345, 346): the summary, the delivery timeline and dispatch
 * details of an invoice, the product lines and the totals. The lines are read for the roles that
 * may open the PDF (they show what the PDF shows); a viewer sees the summary and the delivery.
 */
export function DocumentDetailScreen({
  row,
  today,
  mayPdf,
  onBack,
  openProduct,
  backLabel = 'Documents',
}: {
  row: DocumentRow;
  today: string;
  mayPdf: boolean;
  onBack: () => void;
  openProduct?: (id: string) => void;
  /** The screen the back arrow returns to (Documents, the Ledger or You, Rulings 348-349). */
  backLabel?: string;
}) {
  const q = useAccountQuery(mayPdf ? `/documents/${row.id}` : null, DocumentDetailResponse);
  const d = q.state === 'ok' ? q.data : undefined;
  const doc = d?.document ?? row;
  const delivery = doc.code === 'IN' ? doc.delivery : null;
  return (
    <ScrollView style={h.scroll} contentContainerStyle={h.body}>
      <View style={o_.head}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Back to ${backLabel.toLowerCase()}`}
          onPress={onBack}
          style={x.back}
          hitSlop={6}
        >
          <Icon name="back" size={18} color={t.amber800} />
          <Text style={x.backText}>{backLabel}</Text>
        </Pressable>
        <View style={o_.doc}>
          <TypeChip code={doc.code} />
          <Text style={o_.title} accessibilityRole="header">
            {`${TITLE[doc.code]} ${doc.number}`}
          </Text>
        </View>
        <Text style={h.sub}>
          {formatDmy(doc.date)}
          {doc.code === 'IN' && doc.dueOn !== null ? ` · Due ${formatDmy(doc.dueOn)}` : ''}
        </Text>
        <View style={x.sumRow}>
          <StatusBadge badge={statusBadge(doc.status, doc.dueOn, today)} />
          <Text style={x.sumTotal}>{amount(doc.total)}</Text>
        </View>
        {mayPdf && doc.pdf && (
          <View style={x.pdf}>
            <PdfButton
              path={`/documents/${doc.id}/pdf`}
              name={`${doc.code}-${doc.number}.pdf`}
              label="Download PDF"
              a11y={`Download ${doc.code} ${doc.number} PDF`}
            />
          </View>
        )}
      </View>
      {delivery && !doc.cancelled && <DeliveryBlock date={doc.date} delivery={delivery} />}
      {mayPdf && <Notice q={q} />}
      {d && d.lines.length > 0 && (
        <Sheet label="Items">
          <Text style={o_.cardTitle} accessibilityRole="header">
            {d.lines.length === 1 ? '1 item' : `${d.lines.length} items`}
          </Text>
          {d.lines.map((l, i) => (
            <LineRow key={`${i}-${l.itemCode ?? ''}`} line={l} openProduct={openProduct} />
          ))}
        </Sheet>
      )}
      {d?.totals && (
        <Sheet label="Totals">
          <Text style={o_.cardTitle} accessibilityRole="header">
            Summary
          </Text>
          {totalsRows(d.totals).map((tr) => (
            <View key={tr.label} style={[o_.bucket, tr.strong && o_.total]}>
              <Text style={[o_.bucketLabel, tr.strong && o_.strong]}>{tr.label}</Text>
              <Text style={[o_.bucketFig, tr.strong && o_.strong]}>{tr.value}</Text>
            </View>
          ))}
          <Text style={h.sub}>Amounts as on the document in SAP.</Text>
        </Sheet>
      )}
      {d && d.lines.length === 0 && (
        <Text style={[h.sub, x.pad]}>
          Item details for this document will show after the next update.
        </Text>
      )}
      {q.asOf && <AsOf asOf={q.asOf} />}
    </ScrollView>
  );
}

const x = StyleSheet.create({
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  chipText: { fontFamily: fontFamily.semibold, fontSize: 13, color: t.amber800 },
  green: { color: t.green700 },
  back: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: TARGET, marginTop: -8 },
  backText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.amber800 },
  sumRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 10,
  },
  sumTotal: { fontFamily: fontFamily.bold, fontSize: 20, color: t.ink900 },
  pdf: { marginTop: 12, alignItems: 'flex-start' },
  steps: { gap: 0 },
  step: { flexDirection: 'row', gap: 12 },
  rail: { width: 14, alignItems: 'center' },
  dot: {
    width: 12,
    height: 12,
    marginTop: 3,
    borderRadius: 6,
    backgroundColor: t.green700,
  },
  dotNow: {
    width: 14,
    height: 14,
    borderRadius: 7,
    marginTop: 2,
    borderWidth: 3,
    borderColor: t.green50,
  },
  bar: { flex: 1, width: 2, minHeight: 18, backgroundColor: t.green700 },
  stepBody: { flex: 1, paddingBottom: 14, gap: 2 },
  stepLabel: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink700 },
  stepNow: { color: t.green700 },
  stepOn: { fontFamily: fontFamily.regular, fontSize: 13, color: t.ink600 },
  facts: { marginTop: 6, paddingTop: 12, borderTopWidth: 1, borderTopColor: t.line200, gap: 8 },
  factsTitle: { fontFamily: fontFamily.bold, fontSize: 15, color: t.ink900 },
  fact: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  factLabel: { fontFamily: fontFamily.regular, fontSize: 14, color: t.ink600 },
  factValue: {
    flexShrink: 1,
    textAlign: 'right',
    fontFamily: fontFamily.medium,
    fontSize: 14,
    color: t.ink900,
  },
  line: { gap: 3, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: t.line200 },
  lineMain: { flex: 1, gap: 2 },
  lineName: { fontFamily: fontFamily.semibold, fontSize: 15, lineHeight: 20, color: t.ink900 },
  link: { color: t.amber800, textDecorationLine: 'underline' },
  lineTotal: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
  lineFact: { fontFamily: fontFamily.regular, fontSize: 14, color: t.ink700 },
  pad: { paddingHorizontal: 16 },
});

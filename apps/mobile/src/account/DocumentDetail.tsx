import { useContext, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  buyAgainUnits,
  can,
  deliveryChip,
  deliveryProgress,
  dispatchFacts,
  dispatchNote,
  DOCUMENT_TITLES,
  DocumentDetailResponse,
  formatDmy,
  formatPhone,
  lineFacts,
  openItemOf,
  OutstandingResponse,
  paymentFacts,
  reportPrefill,
  shipToTitle,
  statusBadge,
  TeamResponse,
  teamCardLabel,
  totalsRows,
  type DocumentLine,
  type DocumentRow,
  type DocumentShipTo,
  type InvoiceDelivery,
  type PaymentFacts,
  type RelatedDocument,
  type Role,
  type TeamCard,
  modelText,
} from '@mygronext/shared';
import { OrderingContext } from '../ordering/context';
import { BuyAgainButton } from '../ordering/BuyAgain';
import { tap, warning } from '../haptics';
import { Photo } from '../shop/ui';
import { fontFamily, r, t, TARGET } from '../theme';
import { Icon } from './icons';
import { h } from './HomeScreen';
import { amount, o_ } from './OutstandingScreen';
import { PdfButton } from './PdfButton';
import { ReportScreen } from './ReportScreen';
import { useAccountQuery } from './useAccountQuery';
import { AsOf, Notice, Sheet, StatusBadge, TypeChip } from './ui';
import { useUsageView } from '../usage';
import { StackView } from '../nav/StackView';

const TITLE = DOCUMENT_TITLES;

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

/**
 * The status of an invoice (Ruling 351, Amazon order-details style): a big headline
 * ("Delivered 05-11-2026"), a compact horizontal stepper Invoiced → Dispatched → Out for
 * delivery → Delivered (stages not reached in grey, never with a date), and every dispatch fact
 * SAP and Xcelerate hold. A delivered day alone is said by the headline. Pure, for tests.
 */
export function DeliveryBlock({ date, delivery }: { date: string; delivery: InvoiceDelivery }) {
  const p = deliveryProgress(date, delivery);
  const facts = dispatchFacts(delivery);
  const note = dispatchNote(delivery);
  const tone = p.tone === 'done' ? t.green700 : t.ink900;
  return (
    <Sheet label="Delivery" dense>
      <View style={x.headRow}>
        <Icon
          name={p.tone === 'done' ? 'check' : 'truck'}
          size={22}
          color={p.tone === 'done' ? t.green700 : t.amber800}
        />
        <Text style={[x.headline, { color: tone }]} accessibilityRole="header">
          {p.headline}
        </Text>
      </View>
      <View style={x.bar} accessibilityLabel="Delivery progress">
        {p.stages.map((s, i) => (
          <View
            key={s.label}
            style={x.stage}
            accessibilityLabel={`${s.label}${s.on ? ` ${s.on}` : ''}${s.reached ? '' : ', not yet'}`}
          >
            <View style={x.track}>
              <View style={[x.seg, i === 0 && x.segHidden, s.reached && x.segOn]} />
              <View style={[x.dot, s.reached && x.dotOn, i === p.at && x.dotNow]} />
              <View
                style={[x.seg, i === p.stages.length - 1 && x.segHidden, i < p.at && x.segOn]}
              />
            </View>
            <Text
              style={[x.stageLabel, s.reached && x.stageReached, i === p.at && x.stageNow]}
              numberOfLines={2}
            >
              {s.label}
            </Text>
            {s.on ? <Text style={x.stageOn}>{s.on}</Text> : null}
          </View>
        ))}
      </View>
      {note && <Text style={x.note}>{note}</Text>}
      {p.at === 0 && (
        <Text style={x.note}>Dispatch details show here once the goods leave our warehouse.</Text>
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

/**
 * One product line, Amazon shipment-row style: the catalogue photo (a neutral box when the item
 * has none), the name (a link to the product), its facts and total, and "Buy it again" when
 * `onBuy` is given (a role that may order, the item still in the catalogue). Pure, for tests.
 */
export function LineRow({
  line,
  openProduct,
  onBuy,
  buyMsg,
  buying,
}: {
  line: DocumentLine;
  openProduct?: (id: string) => void;
  onBuy?: (line: DocumentLine) => void;
  buyMsg?: { ok: boolean; text: string } | null;
  buying?: boolean;
}) {
  const f = lineFacts(line);
  const code = [modelText(line.model) ? `Model ${modelText(line.model)}` : null, line.itemCode]
    .filter(Boolean)
    .join(' · ');
  const link = line.productId !== null && openProduct !== undefined;
  const mayBuy =
    onBuy !== undefined && line.productId !== null && buyAgainUnits(line.units) !== null;
  const name = (
    <Text style={[x.lineName, link && x.link]} numberOfLines={3}>
      {line.name}
    </Text>
  );
  return (
    <View style={x.line}>
      <View style={x.thumb}>
        <Photo id={line.photoId ?? null} />
      </View>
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
        {code !== '' && <Text style={x.sub}>{code}</Text>}
        <View style={x.priceRow}>
          <Text style={x.lineFact}>{f.price}</Text>
          <Text style={x.lineTotal}>{amount(line.lineTotal)}</Text>
        </View>
        <Text style={x.sub}>{f.gst}</Text>
        {mayBuy && (
          <View style={x.buyRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Buy ${line.name} again`}
              accessibilityState={{ busy: buying === true, disabled: buying === true }}
              disabled={buying === true}
              onPress={() => onBuy(line)}
              style={x.buyBtn}
            >
              <Icon name="cart" size={16} color={t.ink900} />
              <Text style={x.buyText}>{buying ? 'Adding…' : 'Buy it again'}</Text>
            </Pressable>
            {buyMsg ? (
              <Text
                style={[x.buyMsg, !buyMsg.ok && x.bad]}
                accessibilityRole={buyMsg.ok ? undefined : 'alert'}
                accessibilityLiveRegion="polite"
              >
                {buyMsg.text}
              </Text>
            ) : null}
          </View>
        )}
      </View>
    </View>
  );
}

/**
 * The address box (Ruling 351): "Delivered to" an invoice's own ship-to, else "Your delivery
 * address"; "Pickup address" on a goods return and "Your address" on a credit note (Ruling 412).
 * Pure, for tests.
 */
export function ShipToBox({
  shipTo,
  firmName,
  code,
}: {
  shipTo: DocumentShipTo;
  firmName: string;
  code: DocumentRow['code'];
}) {
  const title = shipToTitle(code, shipTo.source);
  return (
    <Sheet label={title} dense>
      <Text style={x.boxTitle} accessibilityRole="header">
        {title}
      </Text>
      <Text style={x.firm}>{firmName}</Text>
      {shipTo.lines.map((l, i) => (
        <Text key={i} style={x.addr} selectable>
          {l}
        </Text>
      ))}
      {shipTo.source === 'default' && <Text style={x.note}>Your default address in SAP.</Text>}
    </Sheet>
  );
}

/** Payment (an invoice) or Credit (a CN or GR), Ruling 351. Pure, for tests. */
export function PaymentBox({ pay }: { pay: PaymentFacts }) {
  return (
    <Sheet label={pay.title} dense>
      <View style={x.boxHead}>
        <Text style={x.boxTitle} accessibilityRole="header">
          {pay.title}
        </Text>
        <StatusBadge badge={pay.badge} />
      </View>
      {pay.rows.map((row) => (
        <View key={row.label} style={[o_.bucket, row.strong && o_.total]}>
          <Text style={[o_.bucketLabel, row.strong && o_.strong]}>{row.label}</Text>
          <Text style={[o_.bucketFig, row.strong && o_.strong]}>{row.value}</Text>
        </View>
      ))}
    </Sheet>
  );
}

/** Related documents: CNs/GRs against an invoice, or a CN's invoices. Pure, for tests. */
export function RelatedList({
  related,
  onOpen,
}: {
  related: readonly RelatedDocument[];
  onOpen: (r: RelatedDocument) => void;
}) {
  if (related.length === 0) return null;
  return (
    <Sheet label="Related documents" dense>
      <Text style={x.boxTitle} accessibilityRole="header">
        Related documents
      </Text>
      {related.map((d) => (
        <Pressable
          key={d.id}
          accessibilityRole="button"
          accessibilityLabel={`Open ${TITLE[d.code]} ${d.number}`}
          onPress={() => onOpen(d)}
          style={x.rel}
        >
          <TypeChip code={d.code} />
          <View style={x.relMain}>
            <Text style={x.relName}>{`${TITLE[d.code]} ${d.number}`}</Text>
            <Text style={x.sub}>
              {formatDmy(d.date)}
              {d.cancelled ? ' · Cancelled' : ''}
            </Text>
          </View>
          <Text style={x.relAmt}>{amount(d.total)}</Text>
          <Icon name="chevron" size={16} color={t.ink500} />
        </Pressable>
      ))}
    </Sheet>
  );
}

/** Help: report a problem with this document, and call the GroNext team. Pure, for tests. */
export function HelpBox({
  title,
  onReport,
  cards,
}: {
  title: string;
  onReport?: () => void;
  cards: readonly TeamCard[];
}) {
  if (!onReport && cards.length === 0) return null;
  return (
    <Sheet label="Need help?" dense>
      <Text style={x.boxTitle} accessibilityRole="header">
        Need help?
      </Text>
      {onReport && (
        <Pressable accessibilityRole="button" onPress={onReport} style={x.helpRow}>
          <Icon name="help" size={20} color={t.amber800} />
          <Text style={x.helpText}>{`Report a problem with this ${title.toLowerCase()}`}</Text>
          <Icon name="chevron" size={16} color={t.ink500} />
        </Pressable>
      )}
      {cards.map((c) => (
        <Pressable
          key={c.name + c.line.phone}
          accessibilityRole="link"
          accessibilityLabel={`Call ${c.name}, ${c.line.label}`}
          onPress={() => void Linking.openURL(`tel:${c.line.phone}`)}
          style={x.helpRow}
        >
          <Icon name="phone" size={20} color={t.amber800} />
          <View style={x.relMain}>
            <Text style={x.helpText}>{`Call ${c.name}`}</Text>
            <Text style={x.sub}>{`${teamCardLabel(c)} · ${formatPhone(c.line.phone)}`}</Text>
          </View>
        </Pressable>
      ))}
    </Sheet>
  );
}

/** A placeholder row for a related document until its own detail loads. */
const rowOf = (d: RelatedDocument): DocumentRow => ({
  id: d.id,
  code: d.code,
  number: d.number,
  date: d.date,
  dueOn: null,
  total: d.total,
  cancelled: d.cancelled,
  pdf: false,
  status: d.cancelled ? 'cancelled' : d.code === 'IN' ? 'due' : 'credit',
});

interface DetailProps {
  row: DocumentRow;
  today: string;
  mayPdf: boolean;
  onBack: () => void;
  openProduct?: (id: string) => void;
  /** The screen the back arrow returns to (Documents, Outstanding or You, Ruling 348). */
  backLabel?: string;
  /** Ruling 351: what the person may do here (payment, help); never shown as a word. */
  role?: Role;
  /** Ruling 351: the firm's name over the delivery address. */
  firmName?: string;
}

/**
 * A document's detail (Rulings 345, 346, 351), Amazon "Order details" style, stacked for the
 * phone: the status with a horizontal stepper and dispatch facts, the items with photos and
 * "Buy it again", Delivered to, Payment, Summary, related documents, help, and a bottom bar with
 * Download PDF and Share. The lines, totals, address and related documents are read for the
 * roles that may open the PDF; a viewer sees the summary, the payment and the delivery.
 *
 * Ruling 412: a related document opens as a screen of its own on a stack (Ruling 388), so a swipe
 * from the left edge or Android Back returns to the previous document, as its back arrow does;
 * on the first document they close it as before.
 */
export function DocumentDetailScreen(props: DetailProps) {
  const { row, onBack } = props;
  const [stack, setStack] = useState<DocumentRow[]>([row]);
  return (
    <StackView
      onBack={() => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s))}
      layers={stack.map((d, i) => ({
        key: `${i}-${d.id}`,
        node: (
          <DocumentPage
            {...props}
            row={d}
            prev={stack[i - 1]}
            onBack={i > 0 ? () => setStack((s) => s.slice(0, i)) : onBack}
            onRelated={(rel) => setStack((s) => [...s.slice(0, i + 1), rowOf(rel)])}
          />
        ),
      }))}
    />
  );
}

/** One document on the stack; `prev` is the document under it, when one is. */
function DocumentPage({
  row,
  prev,
  today,
  mayPdf,
  onBack,
  onRelated,
  openProduct,
  backLabel = 'Documents',
  role = 'viewer',
  firmName = '',
}: DetailProps & { prev?: DocumentRow; onRelated: (rel: RelatedDocument) => void }) {
  const ordering = useContext(OrderingContext);
  const [reporting, setReporting] = useState(false);
  const [buy, setBuy] = useState<{ i: number; busy: boolean; ok: boolean; text: string } | null>(
    null,
  );
  const current = row;
  useUsageView('document_view', current.id);
  const q = useAccountQuery(mayPdf ? `/documents/${current.id}` : null, DocumentDetailResponse);
  const os = useAccountQuery(
    can(role, 'credit.view') ? '/account/outstanding' : null,
    OutstandingResponse,
  );
  const team = useAccountQuery(can(role, 'team.view') ? '/team' : null, TeamResponse);
  const d = q.state === 'ok' ? q.data : undefined;
  const doc = d?.document ?? current;
  const delivery = doc.code === 'IN' && !doc.cancelled ? doc.delivery : null;
  const title = TITLE[doc.code];
  const docTitle = `${title} ${doc.number}`;
  const back = () => {
    setBuy(null);
    onBack();
  };

  const open = os.state === 'ok' ? openItemOf(os.data?.items ?? [], doc) : undefined;
  const pay = paymentFacts(doc, open, today);
  const mayBuy = ordering !== null && doc.code === 'IN' && !doc.cancelled;
  const cards = team.state === 'ok' ? (team.data?.home ?? []) : [];
  const pdf = mayPdf && doc.pdf;

  const buyLine = async (i: number, line: DocumentLine) => {
    const units = buyAgainUnits(line.units);
    if (!ordering || line.productId === null || units === null || buy?.busy) return;
    tap();
    setBuy({ i, busy: true, ok: true, text: '' });
    const problem = await ordering.add(line.productId, units);
    if (problem !== null) warning();
    setBuy({
      i,
      busy: false,
      ok: problem === null,
      text: problem ?? `${units} added to your cart`,
    });
  };

  const page = (
    <View style={x.fill}>
      <ScrollView style={h.scroll} contentContainerStyle={[h.body, pdf && x.roomForBar]}>
        <View style={o_.head}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Back to ${(prev ? `${TITLE[prev.code]} ${prev.number}` : backLabel).toLowerCase()}`}
            onPress={back}
            style={x.back}
            hitSlop={6}
          >
            <Icon name="back" size={18} color={t.amber800} />
            <Text style={x.backText}>
              {prev ? `${TITLE[prev.code]} ${prev.number}` : backLabel}
            </Text>
          </Pressable>
          <View style={o_.doc}>
            <TypeChip code={doc.code} />
            <Text style={o_.title} accessibilityRole="header">
              {docTitle}
            </Text>
          </View>
          <View style={x.sumRow}>
            <View style={x.sumLeft}>
              <Text style={x.sub}>
                {`Dated ${formatDmy(doc.date)}`}
                {doc.code === 'IN' && doc.dueOn !== null ? ` · Due ${formatDmy(doc.dueOn)}` : ''}
              </Text>
              <StatusBadge badge={statusBadge(doc.status, doc.dueOn, today)} />
            </View>
            <Text style={x.sumTotal}>{amount(doc.total)}</Text>
          </View>
        </View>
        {delivery && <DeliveryBlock date={doc.date} delivery={delivery} />}
        {doc.cancelled && (
          <Sheet label="Cancelled" dense>
            <Text style={x.headline} accessibilityRole="header">
              Cancelled
            </Text>
            <Text style={x.note}>This document was cancelled in SAP. It is not due.</Text>
          </Sheet>
        )}
        {mayPdf && <Notice q={q} />}
        {d && d.lines.length > 0 && (
          <Sheet label="Items" dense>
            <Text style={x.boxTitle} accessibilityRole="header">
              {d.lines.length === 1 ? '1 item' : `${d.lines.length} items`}
            </Text>
            {mayBuy && d.lines.some((l) => l.productId !== null) && (
              // Ruling 406: every line of the invoice still in the catalogue, in one go.
              <View style={x.buyAll}>
                <BuyAgainButton
                  body={{ documentId: doc.id }}
                  a11y={`Buy the items of ${docTitle} again`}
                />
              </View>
            )}
            {d.lines.map((l, i) => (
              <LineRow
                key={`${i}-${l.itemCode ?? ''}`}
                line={l}
                openProduct={openProduct}
                onBuy={mayBuy ? (line) => void buyLine(i, line) : undefined}
                buying={buy?.i === i && buy.busy}
                buyMsg={buy?.i === i && !buy.busy ? { ok: buy.ok, text: buy.text } : null}
              />
            ))}
            {mayBuy && buy && !buy.busy && buy.ok && ordering && (
              <Pressable
                accessibilityRole="button"
                onPress={() => ordering.open({ name: 'cart' })}
                style={x.cartLink}
              >
                <Text style={x.cartLinkText}>Go to cart</Text>
              </Pressable>
            )}
          </Sheet>
        )}
        {d && d.lines.length === 0 && (
          <Text style={[x.sub, x.pad]}>
            Item details for this document will show after the next update.
          </Text>
        )}
        {d?.shipTo && <ShipToBox shipTo={d.shipTo} firmName={firmName} code={doc.code} />}
        <PaymentBox pay={pay} />
        {d?.totals && (
          <Sheet label="Summary" dense>
            <Text style={x.boxTitle} accessibilityRole="header">
              Summary
            </Text>
            {totalsRows(d.totals).map((tr) => (
              <View key={tr.label} style={[o_.bucket, tr.strong && o_.total]}>
                <Text style={[o_.bucketLabel, tr.strong && o_.strong]}>{tr.label}</Text>
                <Text style={[o_.bucketFig, tr.strong && o_.strong]}>{tr.value}</Text>
              </View>
            ))}
            <Text style={x.sub}>Amounts as on the document in SAP.</Text>
          </Sheet>
        )}
        {d?.related && (
          <RelatedList
            related={d.related}
            onOpen={(rel) => {
              setBuy(null);
              onRelated(rel);
            }}
          />
        )}
        <HelpBox
          title={title}
          onReport={can(role, 'issues.report') ? () => setReporting(true) : undefined}
          cards={cards}
        />
        {q.asOf && <AsOf asOf={q.asOf} />}
      </ScrollView>
      {pdf && (
        <View style={x.bottomBar}>
          <PdfButton
            path={`/documents/${doc.id}/pdf`}
            name={`${doc.code}-${doc.number}.pdf`}
            label="Download PDF"
            a11y={`Download ${doc.code} ${doc.number} PDF`}
            compact
          />
        </View>
      )}
    </View>
  );

  // Ruling 449: "Report a problem" is a screen of its own over the document (was swapped in its
  // place), so a swipe from the left edge or Android Back returns to the document, as its back
  // arrow does, instead of closing the document.
  return (
    <StackView
      onBack={() => setReporting(false)}
      layers={[
        { key: 'doc', node: page },
        ...(reporting
          ? [
              {
                key: 'report',
                node: (
                  <ReportScreen
                    onBack={() => setReporting(false)}
                    initialText={reportPrefill(doc)}
                    backLabel={docTitle}
                  />
                ),
              },
            ]
          : []),
      ]}
    />
  );
}

const x = StyleSheet.create({
  buyAll: { marginBottom: 8 },
  fill: { flex: 1, backgroundColor: t.floor },
  roomForBar: { paddingBottom: 76 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  chipText: { fontFamily: fontFamily.semibold, fontSize: 13, color: t.amber800 },
  green: { color: t.green700 },
  bad: { color: t.red700 },
  back: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: TARGET, marginTop: -8 },
  backText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.amber800 },
  sub: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: t.ink600 },
  sumRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: 12,
    marginTop: 6,
  },
  sumLeft: { flexShrink: 1, gap: 6, alignItems: 'flex-start' },
  sumTotal: { fontFamily: fontFamily.bold, fontSize: 22, color: t.ink900 },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
  headline: {
    flexShrink: 1,
    fontFamily: fontFamily.bold,
    fontSize: 20,
    lineHeight: 26,
    color: t.ink900,
  },
  bar: { flexDirection: 'row' },
  stage: { flex: 1, alignItems: 'center', gap: 4 },
  track: { flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch', height: 18 },
  seg: { flex: 1, height: 4, backgroundColor: t.line200 },
  segOn: { backgroundColor: t.green700 },
  segHidden: { opacity: 0 },
  dot: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: t.line300,
    backgroundColor: t.surface,
  },
  dotOn: { borderColor: t.green700, backgroundColor: t.green700 },
  dotNow: { width: 18, height: 18, borderRadius: 9, borderWidth: 4, borderColor: t.green50 },
  stageLabel: {
    textAlign: 'center',
    fontFamily: fontFamily.semibold,
    fontSize: 13,
    lineHeight: 16,
    color: t.ink600,
  },
  stageReached: { color: t.ink900 },
  stageNow: { color: t.green700 },
  stageOn: { fontFamily: fontFamily.regular, fontSize: 13, color: t.ink600 },
  note: { marginTop: 10, fontFamily: fontFamily.regular, fontSize: 13, color: t.ink600 },
  facts: { marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: t.line200, gap: 6 },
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
  boxTitle: { fontFamily: fontFamily.bold, fontSize: 16, color: t.ink900, marginBottom: 6 },
  boxHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  firm: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
  addr: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 20, color: t.ink700 },
  line: {
    flexDirection: 'row',
    gap: 12,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
  },
  thumb: { width: 60, height: 60, borderRadius: r.tile, overflow: 'hidden' },
  lineMain: { flex: 1, gap: 2 },
  lineName: { fontFamily: fontFamily.semibold, fontSize: 15, lineHeight: 20, color: t.ink900 },
  link: { color: t.amber800, textDecorationLine: 'underline' },
  priceRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  lineFact: { flexShrink: 1, fontFamily: fontFamily.regular, fontSize: 14, color: t.ink700 },
  lineTotal: { fontFamily: fontFamily.bold, fontSize: 15, color: t.ink900 },
  buyRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 6 },
  buyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: TARGET,
    paddingHorizontal: 14,
    borderRadius: r.pill,
    backgroundColor: t.btnBuy,
  },
  buyText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.ink900 },
  buyMsg: { flexShrink: 1, fontFamily: fontFamily.medium, fontSize: 13, color: t.green700 },
  cartLink: { minHeight: TARGET, justifyContent: 'center' },
  cartLinkText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.amber800 },
  rel: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 52,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
  },
  relMain: { flex: 1, gap: 1 },
  relName: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
  relAmt: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.ink900 },
  helpRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52 },
  helpText: { flexShrink: 1, fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
  pad: { paddingHorizontal: 16 },
  bottomBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: t.surface,
    borderTopWidth: 1,
    borderTopColor: t.line200,
  },
});

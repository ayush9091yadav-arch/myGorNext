import { Turn } from '../ui/Turn';
import { foldNext } from '../ui/motion';
import { useContext, useState, type ReactNode } from 'react';
import { useReadable } from '../ui/Readable';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { backIcon } from '../ui/platform';
import { Pressable } from '../ui/Press';
import { EdgeScroll } from '../ui/Bleed';
import {
  buyAgainUnits,
  can,
  deliveryChip,
  deliveryProgress,
  dispatchFacts,
  dispatchNote,
  DOCUMENT_TITLES,
  DocumentDetailResponse,
  documentHeading,
  documentMeta,
  formatDmy,
  lineFacts,
  mergePicks,
  openItemOf,
  OutstandingResponse,
  paymentFacts,
  paymentStatus,
  reportPrefill,
  shipmentHead,
  shipToTitle,
  SimilarResponse,
  summaryRows,
  type DocumentLine,
  type DocumentRow,
  type DocumentShipTo,
  type DocumentTotals,
  type InvoiceDelivery,
  type PaymentFacts,
  type RelatedDocument,
  type Role,
  type ShipmentHead,
  modelText,
  boughtName,
} from '@mygronext/shared';
import { useCallUrl } from '../contact';
import { OrderingContext, keptOnPhone } from '../ordering/context';
import { BuyAgainButton } from '../ordering/BuyAgain';
import { RailSheet } from '../ordering/OrdersExtras';
import { tap, warning } from '../haptics';
import { Photo } from '../shop/ui';
import { useCatalogueHome } from '../shop/ShopScreens';
import { fontFamily, r, t, TARGET } from '../theme';
import { Icon } from './icons';
import { h } from './HomeScreen';
import { amount, o_ } from './OutstandingScreen';
import { PdfButton } from './PdfButton';
import { ReportScreen } from './ReportScreen';
import { useAccountQuery } from './useAccountQuery';
import { AsOf, Notice, Sheet, TypeChip } from './ui';
import { useUsageView } from '../usage';
import { StackView } from '../nav/StackView';
import { pressedFx } from '../ui/ds';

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
 * "Track delivery" (owner 27-11, Amazon's Track package): a compact horizontal stepper
 * Invoiced → Dispatched → Out for delivery → Delivered (stages not reached in grey, never with a
 * date, Ruling 351) and every dispatch fact SAP and Xcelerate hold. The heading above it says
 * the stage reached. Pure, for tests.
 */
export function DeliveryTrack({ date, delivery }: { date: string; delivery: InvoiceDelivery }) {
  const p = deliveryProgress(date, delivery);
  const facts = dispatchFacts(delivery);
  const note = dispatchNote(delivery);
  return (
    <View style={x.track}>
      <View style={x.bar} accessibilityLabel="Delivery progress">
        {p.stages.map((s, i) => (
          <View
            key={s.label}
            style={x.stage}
            accessibilityLabel={`${s.label}${s.on ? ` ${s.on}` : ''}${s.reached ? '' : ', not yet'}`}
          >
            <View style={x.trackLine}>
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
    </View>
  );
}

/** The items box's heading: "Delivered 21 November" and its one line. Pure, for tests. */
export function ShipmentHeader({ head }: { head: ShipmentHead }) {
  return (
    <View style={x.shipHead}>
      <Text style={[x.shipTitle, head.tone === 'done' && x.green]} accessibilityRole="header">
        {head.title}
      </Text>
      <Text style={x.shipNote}>{head.note}</Text>
    </View>
  );
}

/**
 * One product line, Amazon's item row: the catalogue photo (a neutral box when the item has
 * none), the name as a teal link to the product, the model, units × rate, the line's total and
 * the GST line, and "Buy it again" when `onBuy` is given (a role that may buy, the item still in
 * the catalogue). Pure, for tests.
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
              style={({ pressed }) => [x.buyBtn, pressed && pressedFx]}
            >
              <Icon name="cart" size={16} color={t.ink900} />
              <Text style={x.buyText}>{buying ? 'Adding…' : 'Buy again'}</Text>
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
 * One section of the first box as Amazon's phone list row: the title, one line of what is in it
 * and a chevron; a tap opens it. Without `onToggle` it is always open (Payment). Pure, for tests.
 */
export function FoldRow({
  title,
  glance,
  open = true,
  onToggle,
  children,
}: {
  title: string;
  glance?: string;
  open?: boolean;
  onToggle?: () => void;
  children: ReactNode;
}) {
  const shown = onToggle === undefined || open;
  return (
    <View style={x.sec} accessibilityLabel={title}>
      {onToggle ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          accessibilityLabel={title}
          onPress={onToggle}
          style={({ pressed }) => [x.secRow, pressed && pressedFx]}
        >
          <View style={x.secLead}>
            <Text style={x.secTitle} accessibilityRole="header">
              {title}
            </Text>
            {glance && !open ? (
              <Text style={x.glance} numberOfLines={1}>
                {glance}
              </Text>
            ) : null}
          </View>
          <Turn open={open === true} closed="0deg" opened="90deg">
            <Icon name="chevron" size={18} color={t.ink600} />
          </Turn>
        </Pressable>
      ) : (
        <Text style={[x.secTitle, x.secTitlePad]} accessibilityRole="header">
          {title}
        </Text>
      )}
      {shown && <View style={x.secBody}>{children}</View>}
    </View>
  );
}

/**
 * The address (Ruling 351): "Delivered to" an invoice's own ship-to, else "Your delivery
 * address"; "Pickup address" on a goods return and "Your address" on a credit note (Ruling 412).
 * A row that opens when `onToggle` is given. Pure, for tests.
 */
export function ShipToBox({
  shipTo,
  firmName,
  code,
  open,
  onToggle,
}: {
  shipTo: DocumentShipTo;
  firmName: string;
  code: DocumentRow['code'];
  open?: boolean;
  onToggle?: () => void;
}) {
  const title = shipToTitle(code, shipTo.source);
  return (
    <FoldRow title={title} glance={firmName} open={open} onToggle={onToggle}>
      <Text style={x.firm}>{firmName}</Text>
      {shipTo.lines.map((l, i) => (
        <Text key={i} style={x.addr} selectable>
          {l}
        </Text>
      ))}
      {shipTo.source === 'default' && (
        <Text style={x.note}>Your registered address with GroNext.</Text>
      )}
    </FoldRow>
  );
}

/**
 * Payment (an invoice) or Credit (a CN or GR), Ruling 351: what is due, and the status as one
 * line of small text ("Overdue by 6 days" in red; no chip). Pure, for tests.
 */
export function PaymentBox({
  pay,
  hideAmount = false,
  onOutstanding,
  cancelled = false,
}: {
  pay: PaymentFacts;
  /** The amount is the summary's Grand total when the summary shows. */
  hideAmount?: boolean;
  onOutstanding?: () => void;
  cancelled?: boolean;
}) {
  const status = paymentStatus(pay.badge);
  const rows = pay.rows.filter((row) => !(hideAmount && row.label === 'Invoice amount'));
  return (
    <FoldRow title={pay.title}>
      {rows.map((row) => (
        <View key={row.label} style={[o_.bucket, row.strong && o_.total]}>
          <Text style={[o_.bucketLabel, row.strong && o_.strong]}>{row.label}</Text>
          <Text style={[o_.bucketFig, row.strong && o_.strong]}>{row.value}</Text>
        </View>
      ))}
      {!cancelled && (
        <Text
          style={[
            x.status,
            status.tone === 'overdue' && x.bad,
            (status.tone === 'paid' || status.tone === 'credit') && x.green,
          ]}
        >
          {status.text}
        </Text>
      )}
      {onOutstanding && (
        <Pressable
          accessibilityRole="link"
          onPress={onOutstanding}
          style={({ pressed }) => [x.linkRow, pressed && pressedFx]}
          hitSlop={4}
        >
          <Text style={x.linkText}>See Total Receivable</Text>
        </Pressable>
      )}
    </FoldRow>
  );
}

/** "Invoice summary": the totals as SAP holds them, ending in Grand total. Pure, for tests. */
export function SummaryBox({
  title,
  totals,
  open,
  onToggle,
}: {
  title: string;
  totals: DocumentTotals;
  open?: boolean;
  onToggle?: () => void;
}) {
  const rows = summaryRows(totals);
  const grand = rows.at(-1);
  return (
    <FoldRow
      title={`${title} summary`}
      glance={grand ? `${grand.label} ${grand.value}` : undefined}
      open={open}
      onToggle={onToggle}
    >
      {rows.map((tr) => (
        <View key={tr.label} style={[o_.bucket, tr.strong && o_.total]}>
          <Text style={[o_.bucketLabel, tr.strong && o_.strong]}>{tr.label}</Text>
          <Text style={[o_.bucketFig, tr.strong && o_.strong]}>{tr.value}</Text>
        </View>
      ))}
    </FoldRow>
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
          style={({ pressed }) => [x.rel, pressed && pressedFx]}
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

/**
 * The actions under the items, full width (Amazon's phone order details): Track delivery, the
 * PDF (with Share), Report a problem with this document, and a call to the GroNext desk that
 * matches the items. Nothing when there is none. Pure, for tests.
 */
export function DocActions({
  title,
  tracking,
  onTrack,
  track,
  pdf,
  onReport,
  callUrl,
}: {
  title: string;
  tracking?: boolean;
  onTrack?: () => void;
  /** The tracker, shown right under its button while open. */
  track?: ReactNode;
  pdf?: ReactNode;
  onReport?: () => void;
  /** The `tel:` URL of GroNext's one number, or null while none is known (no call row). */
  callUrl: string | null;
}) {
  if (!onTrack && !pdf && !onReport && callUrl === null) return null;
  return (
    <View style={x.actions} accessibilityLabel="Actions">
      {onTrack && (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: tracking === true }}
          onPress={onTrack}
          style={({ pressed }) => [x.track1, tracking === true && x.actOn, pressed && pressedFx]}
        >
          <Text style={x.track1Text}>{tracking ? 'Hide tracking' : 'Track delivery'}</Text>
        </Pressable>
      )}
      {tracking ? track : null}
      {pdf}
      {/* owner 28-11 ("not looking good"): help as one list of rows (Amazon's "Need help?"),
          not a stack of same-weight buttons */}
      {(onReport || callUrl !== null) && (
        <View style={x.list}>
          {onReport && (
            <Pressable
              accessibilityRole="button"
              onPress={onReport}
              style={({ pressed }) => [x.listRow, pressed && pressedFx]}
            >
              <Icon name="alert" size={20} color={t.ink700} />
              <Text style={x.listText}>{`Report a problem with this ${title.toLowerCase()}`}</Text>
              <Icon name="chevron" size={16} color={t.ink500} />
            </Pressable>
          )}
          {callUrl !== null && (
            <Pressable
              accessibilityRole="link"
              accessibilityLabel="Call GroNext"
              onPress={() => void Linking.openURL(callUrl)}
              style={({ pressed }) => [x.listRow, x.listSep, pressed && pressedFx]}
            >
              <Icon name="phone" size={20} color={t.ink700} />
              <View style={x.listMain}>
                <Text style={x.listText}>Call GroNext</Text>
              </View>
              <Icon name="chevron" size={16} color={t.ink500} />
            </Pressable>
          )}
        </View>
      )}
    </View>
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
  /** Opens Outstanding ("See Outstanding" under Payment), when the screen offers it. */
  openOutstanding?: () => void;
  /** Ruling 481: shown in the detail pane of a wide window: the first document has no back row. */
  inPane?: boolean;
}

/**
 * A document's detail (Rulings 345, 346, 351; owner 27-11-2026 "look at amazon"), as Amazon's
 * phone order details, stacked: "Invoice details" with the date and number; one box of
 * Delivered to, Payment and the summary as list rows; a box headed by the stage reached
 * ("Delivered 21 November") with the items, "Buy it again" and the full-width actions (Track
 * delivery opens the stepper); related documents; then catalogue rails. The lines, totals,
 * address and related documents are read for the roles that may open the PDF; a viewer sees
 * the payment and the delivery.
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

/**
 * The rails under the document (owner 27-11, "no empty grey screen"): Buy it again, Related to
 * items in this document and New launches, from the catalogue the partner already sees.
 */
function DocRails({
  lines,
  title,
  onProduct,
}: {
  lines: readonly DocumentLine[];
  title: string;
  onProduct: (id: string) => void;
}) {
  const home = useCatalogueHome();
  const hd = home.state === 'ok' ? home.data : undefined;
  const ordering = useContext(OrderingContext);
  const ids = [...new Set(lines.map((l) => l.productId).filter((v): v is string => !!v))];
  const sim = (id: string | undefined) => (id ? `/catalogue/products/${id}/similar` : null);
  const s1 = useAccountQuery(sim(ids[0]), SimilarResponse);
  const s2 = useAccountQuery(sim(ids[1]), SimilarResponse);
  const s3 = useAccountQuery(sim(ids[2]), SimilarResponse);
  const related = mergePicks(
    [s1, s2, s3].map((q) => (q.state === 'ok' ? (q.data?.items ?? []) : [])),
    ids,
  );
  return (
    <>
      <RailSheet
        title={boughtName(ordering !== null)}
        items={hd?.boughtBefore ?? []}
        onProduct={onProduct}
      />
      <RailSheet
        title={`Related to items in this ${title.toLowerCase()}`}
        items={related}
        onProduct={onProduct}
      />
      <RailSheet title="New launches" items={hd?.newLaunches ?? []} onProduct={onProduct} />
    </>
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
  openOutstanding,
  backLabel = 'Documents',
  inPane = false,
  role = 'viewer',
  firmName = '',
}: DetailProps & { prev?: DocumentRow; onRelated: (rel: RelatedDocument) => void }) {
  const readable = useReadable();
  const ordering = useContext(OrderingContext);
  const [reporting, setReporting] = useState(false);
  const [openTo, setOpenTo] = useState(false);
  const [openSum, setOpenSum] = useState(false);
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
  const callUrl = useCallUrl();
  const d = q.state === 'ok' ? q.data : undefined;
  const doc = d?.document ?? current;
  const lines = d?.lines ?? [];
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
  const pdf = mayPdf && doc.pdf;
  const head = delivery ? shipmentHead(doc.date, delivery) : null;

  const buyLine = async (i: number, line: DocumentLine) => {
    const units = buyAgainUnits(line.units);
    if (!ordering || line.productId === null || units === null || buy?.busy) return;
    tap();
    setBuy({ i, busy: true, ok: true, text: '' });
    const problem = await ordering.add(line.productId, units);
    const kept = keptOnPhone(problem);
    if (problem !== null && !kept) warning();
    setBuy({
      i,
      busy: false,
      ok: problem === null || kept,
      text: problem ?? `${units} added to your cart`,
    });
  };

  const page = (
    <View style={x.fill}>
      <EdgeScroll style={h.scroll} contentContainerStyle={readable(h.body)}>
        <View style={x.head}>
          {(prev || !inPane) && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Back to ${(prev ? `${TITLE[prev.code]} ${prev.number}` : backLabel).toLowerCase()}`}
              onPress={back}
              style={({ pressed }) => [x.back, pressed && pressedFx]}
              hitSlop={6}
            >
              <Icon name={backIcon()} size={18} color={t.link} />
              <Text style={x.backText}>
                {prev ? `${TITLE[prev.code]} ${prev.number}` : backLabel}
              </Text>
            </Pressable>
          )}
          <Text style={x.h1} accessibilityRole="header">
            {documentHeading(doc.code)}
          </Text>
          {documentMeta(doc).map((m) => (
            <Text key={m} style={x.meta}>
              {m}
            </Text>
          ))}
        </View>
        {mayPdf && <Notice q={q} />}
        <Sheet label={`${title} facts`} dense>
          <View style={x.box}>
            {d?.shipTo && (
              <ShipToBox
                shipTo={d.shipTo}
                firmName={firmName}
                code={doc.code}
                open={openTo}
                onToggle={() => {
                  foldNext();
                  setOpenTo((v) => !v);
                }}
              />
            )}
            <View style={d?.shipTo ? x.divider : undefined}>
              <PaymentBox
                pay={pay}
                hideAmount={doc.code === 'IN' && !!d?.totals}
                cancelled={doc.cancelled}
                onOutstanding={
                  os.state === 'ok' && doc.code === 'IN' && open ? openOutstanding : undefined
                }
              />
            </View>
            {d?.totals && (
              <View style={x.divider}>
                <SummaryBox
                  title={title}
                  totals={d.totals}
                  open={openSum}
                  onToggle={() => {
                    foldNext();
                    setOpenSum((v) => !v);
                  }}
                />
              </View>
            )}
          </View>
        </Sheet>
        <Sheet label="Items" dense>
          {doc.cancelled ? (
            <ShipmentHeader
              head={{
                title: 'Cancelled',
                note: 'GroNext cancelled this document. It is not due.',
                tone: 'waiting',
              }}
            />
          ) : head ? (
            <ShipmentHeader head={head} />
          ) : lines.length > 0 ? (
            <Text style={x.boxTitle} accessibilityRole="header">
              {lines.length === 1 ? '1 item' : `${lines.length} items`}
            </Text>
          ) : null}
          {/* owner 28-11 ("where is order dispatch etc status?"): the stepper Invoiced → Dispatched
              → Out for delivery → Delivered and the dispatch facts always shown, under the stage */}
          {!doc.cancelled && delivery && <DeliveryTrack date={doc.date} delivery={delivery} />}
          {d && d.lines.length > 0 && (
            <>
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
              {mayBuy && d.lines.some((l) => l.productId !== null) && (
                // Ruling 406: every line of the invoice still in the catalogue, in one go.
                <View style={x.buyAll}>
                  <BuyAgainButton
                    body={{ documentId: doc.id }}
                    a11y={`Buy the items of ${docTitle} again`}
                  />
                </View>
              )}
            </>
          )}
          {d && d.lines.length === 0 && (
            <Text style={x.sub}>
              Item details for this document will show after the next update.
            </Text>
          )}
          <DocActions
            title={title}
            pdf={
              pdf ? (
                <PdfButton
                  path={`/documents/${doc.id}/pdf`}
                  name={`${doc.code}-${doc.number}.pdf`}
                  label="View PDF"
                  a11y={`${doc.code} ${doc.number} PDF`}
                  full
                />
              ) : undefined
            }
            onReport={can(role, 'issues.report') ? () => setReporting(true) : undefined}
            callUrl={callUrl}
          />
        </Sheet>
        {d?.related && (
          <RelatedList
            related={d.related}
            onOpen={(rel) => {
              setBuy(null);
              onRelated(rel);
            }}
          />
        )}
        {openProduct && <DocRails lines={lines} title={title} onProduct={openProduct} />}
        {q.asOf && <AsOf asOf={q.asOf} />}
      </EdgeScroll>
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
  buyAll: { marginTop: 10 },
  fill: { flex: 1, backgroundColor: t.floor },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  chipText: { fontFamily: fontFamily.semibold, fontSize: 13, color: t.amber800 },
  green: { color: t.green700 },
  bad: { color: t.red700 },
  head: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 12, gap: 2 },
  back: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: TARGET, marginTop: -4 },
  backText: { fontFamily: fontFamily.medium, fontSize: 14, color: t.link },
  h1: {
    fontFamily: fontFamily.regular,
    fontSize: 24,
    lineHeight: 30,
    color: t.ink900,
    marginBottom: 4,
  },
  meta: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 20, color: t.ink700 },
  sub: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: t.ink600 },
  // redesign 09-12: the section already sits in a card, so no second box inside it
  box: { borderWidth: 0, borderRadius: 0, overflow: 'hidden' },
  divider: { borderTopWidth: 1, borderTopColor: t.line200 },
  sec: {},
  secRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    minHeight: 56,
    paddingHorizontal: 0,
    paddingVertical: 8,
  },
  secLead: { flex: 1, gap: 2 },
  secTitle: { fontFamily: fontFamily.bold, fontSize: 16, lineHeight: 22, color: t.ink900 },
  secTitlePad: { paddingHorizontal: 0, paddingTop: 12, paddingBottom: 4 },
  glance: { fontFamily: fontFamily.regular, fontSize: 15, color: t.ink700 },
  secBody: { paddingHorizontal: 0, paddingBottom: 8 },
  status: { marginTop: 6, fontFamily: fontFamily.semibold, fontSize: 13, color: t.ink700 },
  linkRow: { minHeight: TARGET, justifyContent: 'center' },
  linkText: { fontFamily: fontFamily.medium, fontSize: 14, color: t.link },
  shipHead: { gap: 2, marginBottom: 4 },
  shipTitle: { fontFamily: fontFamily.bold, fontSize: 18, lineHeight: 24, color: t.ink900 },
  shipNote: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 20, color: t.ink700 },
  track: {
    marginBottom: 4,
    // Ruling 511: 8 pt at the sides gives each stage 4 pt more, so two dates never touch
    paddingHorizontal: 8,
    paddingVertical: 12,
    // home-hero redesign (owner 11-12-2026): the delivery track sits on the white card (no grey box)
  },
  bar: { flexDirection: 'row' },
  stage: { flex: 1, alignItems: 'center', gap: 4 },
  trackLine: { flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch', height: 18 },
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
  stageOn: { fontFamily: fontFamily.regular, fontSize: 12, color: t.ink600 },
  note: { marginTop: 10, fontFamily: fontFamily.regular, fontSize: 13, color: t.ink600 },
  facts: { marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: t.line200, gap: 6 },
  factsTitle: { fontFamily: fontFamily.bold, fontSize: 16, color: t.ink900 },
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
  firm: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
  addr: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 20, color: t.ink700 },
  line: {
    flexDirection: 'row',
    gap: 12,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
  },
  thumb: { width: 64, height: 64, borderRadius: r.tile, overflow: 'hidden' },
  lineMain: { flex: 1, gap: 2 },
  lineName: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 20, color: t.ink900 },
  link: { color: t.link },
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
  actions: { gap: 8, marginTop: 14 },
  act: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: TARGET,
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: r.tile,
    backgroundColor: t.surface,
  },
  actOn: { backgroundColor: t.floor },
  track1: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
    borderRadius: 999,
    backgroundColor: t.btnPrimary,
  },
  track1Text: { fontFamily: fontFamily.semibold, fontSize: 16, color: t.ink900 },
  list: {
    marginTop: 6,
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: r.tile,
    backgroundColor: t.surface,
    overflow: 'hidden',
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  listSep: { borderTopWidth: 1, borderTopColor: t.line200 },
  listMain: { flex: 1, gap: 2 },
  listText: { flex: 1, fontFamily: fontFamily.medium, fontSize: 15, color: t.ink900 },
  actText: { fontFamily: fontFamily.medium, fontSize: 15, color: t.ink900, textAlign: 'center' },
  actSub: { fontFamily: fontFamily.regular, fontSize: 12, color: t.ink600 },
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
});

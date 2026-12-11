import { useEffect, useState } from 'react';
import { useReadable } from '../ui/Readable';
import { PaneWidthContext } from '../ui/PaneWidth';
import { listDetailSplit, listDetailWidths, paneTotal } from '../ui/panes';
import { EdgeInsetContext, useWindow } from '../ui/useLayout';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { Pressable } from '../ui/Press';
import { EdgeList, EdgeScroll, Band } from '../ui/Bleed';
import {
  DocumentsResponse,
  DocumentsSummaryResponse,
  formatDmy,
  groupByMonth,
  statusBadge,
  sumMoney,
  type DocumentRow,
  type DocumentStatusFilter,
  type Role,
} from '@mygronext/shared';
import { apiGet } from '../api/client';
import { fontFamily, r, t, TARGET } from '../theme';
import { Icon } from './icons';
import {
  DOC_TYPES,
  STATUS_CHIPS,
  docTermOk,
  documentsPath,
  statusChipsShown,
  statusCount,
  thisFinancialYear,
  typeCount,
  type Range,
} from './model';
import { PeriodPicker } from './PeriodSheet';
import { useAccountQuery } from './useAccountQuery';
import {
  AsOf,
  Chip,
  GroupHead,
  HelpCard,
  Notice,
  PageHead,
  SheetPart,
  listPage,
  StatusBadge,
  TypeChip,
} from './ui';
import { h } from './HomeScreen';
import { amount, o_ } from './OutstandingScreen';
import { PdfButton } from './PdfButton';
import { StackView } from '../nav/StackView';
import { DeliveryChip, DocumentDetailScreen } from './DocumentDetail';
import { SkeletonListRows } from '../ui/Skeleton';
import { Photo } from '../shop/ui';
import { pressedFx } from '../ui/ds';

/** One item of the virtualised Documents list (F9): a month's head or a document. */
export type DocListItem =
  | { kind: 'head'; key: string; name: string; meta: string }
  | { kind: 'row'; key: string; x: DocumentRow };

/** The documents by month, flat: each month's head, then its rows (pure, for tests). */
export function docListItems(items: readonly DocumentRow[]): DocListItem[] {
  const out: DocListItem[] = [];
  for (const g of groupByMonth([...items], (x) => x.date)) {
    const inv = g.rows.filter((x) => x.code === 'IN' && !x.cancelled);
    out.push({
      kind: 'head',
      key: `m-${g.key}`,
      name: g.label,
      meta: `${g.rows.length} ${g.rows.length === 1 ? 'document' : 'documents'}${
        inv.length ? `, invoices ${amount(sumMoney(inv.map((x) => x.total)))}` : ''
      }`,
    });
    for (const x of g.rows) out.push({ kind: 'row', key: x.id, x });
  }
  return out;
}

/** The words under the search field when the term cannot be sent (Ruling 213). */
export const DOC_TERM_PROBLEM = 'Use letters, numbers, / or - only.';
/** How long after the last key the search is sent. */
export const DOC_SEARCH_MS = 300;

/**
 * One document row: type and number, total, status badge and date, the due date on an invoice
 * that has one, and for documents.pdf roles the PDF control, or "PDF not available yet" as plain
 * text (not a control) on a row without one (Ruling 213). Pure, for tests.
 */
export function DocRow({
  x,
  today,
  mayPdf,
  onOpen,
  selected,
}: {
  x: DocumentRow;
  today: string;
  mayPdf: boolean;
  onOpen?: (x: DocumentRow) => void;
  /** Ruling 481: the document open in the detail pane of a wide window. */
  selected?: boolean;
}) {
  return (
    <View style={[o_.row, selected === true && d.selected]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Open ${x.code} ${x.number}`}
        accessibilityState={selected === undefined ? undefined : { selected }}
        disabled={onOpen === undefined}
        onPress={() => onOpen?.(x)}
        style={({ pressed }) => [d.open, pressed && pressedFx]}
      >
        <View style={o_.line}>
          <View style={o_.doc}>
            <TypeChip code={x.code} />
            <Text style={[o_.no, x.cancelled && h.void]}>{x.number}</Text>
          </View>
          <Text style={o_.open}>{amount(x.total)}</Text>
        </View>
        {/* Ruling 433 (review point 50): Outstanding's row: the date left, one status chip
            right; Documents' own part is the PDF below */}
        <View style={o_.line}>
          <Text style={[o_.meta, o_.fill]} numberOfLines={1}>
            {formatDmy(x.date)}
          </Text>
          <View style={o_.right}>
            <StatusBadge badge={statusBadge(x.status, x.dueOn, today)} soft />
            {onOpen && <Icon name="chevron" size={14} color={t.ink500} />}
          </View>
        </View>
        {/* owner 27-11 ("looks empty"): what was on it, the first line with its photo */}
        {x.preview && (
          <View style={d.pv}>
            <Photo id={x.preview.photoId} style={d.pvPhoto} glyph="box" />
            <Text style={[h.sub, d.pvName]} numberOfLines={1}>
              {x.preview.name}
              {x.preview.lines > 1 ? ` +${x.preview.lines - 1} more` : ''}
            </Text>
          </View>
        )}
        {x.code === 'IN' && !x.cancelled && <DeliveryChip delivery={x.delivery} />}
      </Pressable>
      {mayPdf && x.pdf && (
        <View style={d.acts}>
          <PdfButton
            compact
            path={`/documents/${x.id}/pdf`}
            name={`${x.code}-${x.number}.pdf`}
            label="PDF"
            a11y={`Open ${x.code} ${x.number} PDF`}
          />
        </View>
      )}
      {mayPdf && !x.pdf && <Text style={[h.sub, d.none]}>PDF not available yet</Text>}
    </View>
  );
}

/** The search by number: the field, a clear control and the problem line. Pure, for tests. */
export function DocSearch({ text, onText }: { text: string; onText: (v: string) => void }) {
  const ok = docTermOk(text.trim());
  return (
    <Band style={d.searchWrap}>
      <View style={[d.search, !ok && d.searchBad]}>
        <Icon name="search" size={20} color={t.ink700} />
        <TextInput
          value={text}
          onChangeText={onText}
          placeholder="Search by number"
          placeholderTextColor={t.ink600}
          autoCorrect={false}
          autoCapitalize="characters"
          spellCheck={false}
          returnKeyType="search"
          maxLength={20}
          accessibilityLabel="Search by number"
          style={d.searchInput}
        />
        {text !== '' && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clear search"
            onPress={() => onText('')}
            style={({ pressed }) => [d.clear, pressed && pressedFx]}
          >
            <Icon name="close" size={18} color={t.ink700} />
          </Pressable>
        )}
      </View>
      {!ok && (
        <Text style={[h.sub, h.red]} accessibilityRole="alert">
          {DOC_TERM_PROBLEM}
        </Text>
      )}
    </Band>
  );
}

/**
 * Documents (design 22-11-2026): the search by number (Ruling 213, sent 300 ms after the last
 * key), the period (Ruling 212, up to today), type chips with counts, status chips for invoices,
 * the list by month with each month's count and invoice total, and a status badge on every row
 * (decision 90). Never an open amount (Ruling 80). A row's PDF opens in the phone's viewer for
 * roles with documents.pdf (Ruling 135). `initialQuery` is the number a notice or "Find
 * document" opened it with (Ruling 214).
 */
export function DocumentsScreen({
  today,
  mayPdf,
  initialQuery = '',
  openProduct,
  initialOpen = null,
  initialNote = '',
  onCloseOpen,
  onBack,
  role,
  firmName,
  openOutstanding,
}: {
  today: string;
  mayPdf: boolean;
  initialQuery?: string;
  /** A document opened straight from the You page's Recent invoices (Ruling 348). */
  initialOpen?: DocumentRow | null;
  /** A short line above the list (a notice's document is not synced yet). */
  initialNote?: string;
  /** Back from that document: to the You page, not the list. */
  onCloseOpen?: () => void;
  /** Back to the You page (Ruling 348). */
  onBack?: () => void;
  /** Opens a product page in Shop (Ruling 346: an item line links to its product). */
  openProduct?: (id: string) => void;
  /** Ruling 351: passed to the document detail. */
  role?: Role;
  firmName?: string;
  /** Owner 27-11: "See Outstanding" under the document's Payment. */
  openOutstanding?: () => void;
}) {
  const readable = useReadable();
  // Ruling 481: expanded windows show the open document beside the list. `opened` is the one
  // state for both: a pushed page on a narrower window, the detail pane here, so a fold or
  // unfold keeps the same document.
  const win = useWindow();
  const split = listDetailSplit(win.width);
  const widths = listDetailWidths(paneTotal(win.width));
  const [opened, setOpened] = useState<DocumentRow | null>(initialOpen);
  const [outside, setOutside] = useState(initialOpen !== null);
  const [range, setRange] = useState<Range>(() => thisFinancialYear(today, 'today'));
  const [type, setType] = useState<'IN' | 'CN' | 'GR' | null>(null);
  const [status, setStatus] = useState<DocumentStatusFilter | null>(null);
  const [text, setText] = useState(initialQuery);
  const [search, setSearch] = useState(initialQuery.trim());
  const term = text.trim();
  const termOk = docTermOk(term);
  // Searched 300 ms after the last key; a term that cannot be sent is not.
  useEffect(() => {
    if (!termOk) return;
    const id = setTimeout(() => setSearch(term), DOC_SEARCH_MS);
    return () => clearTimeout(id);
  }, [term, termOk]);

  const path = documentsPath(type, range, status, undefined, search);
  const q = useAccountQuery(path, DocumentsResponse);
  const qs = useAccountQuery(
    `/documents/summary?from=${range.from}&to=${range.to}`,
    DocumentsSummaryResponse,
  );
  const sum = qs.state === 'ok' ? qs.data : undefined;
  const first = q.state === 'ok' ? q.data : undefined;

  const [more, setMore] = useState<{
    path: string;
    items: DocumentRow[];
    next: string | null;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    setMore(null);
    setError('');
  }, [first]);
  // Pages of another filter (an answer that came in after a change) are not shown.
  const extra = more?.path === path ? more : null;
  const items = first ? [...first.items, ...(extra?.items ?? [])] : [];
  const next = extra ? extra.next : (first?.nextCursor ?? null);
  const loadMore = async () => {
    if (!next || busy) return;
    setBusy(true);
    setError('');
    const at = path;
    try {
      const r = await apiGet(documentsPath(type, range, status, next, search), DocumentsResponse);
      setMore((m) => ({
        path: at,
        items: [...(m?.path === at ? m.items : []), ...r.data.items],
        next: r.data.nextCursor,
      }));
    } catch {
      setError('More documents could not be loaded. Try again.');
    } finally {
      setBusy(false);
    }
  };

  // "N documents" when the list is narrowed by a type, a status or a search.
  const narrowed = type !== null || search !== '' || (statusChipsShown(type) && status !== null);
  const countLine = next
    ? `${items.length} documents shown, more to load`
    : items.length === 1
      ? '1 document'
      : `${items.length} documents`;

  // Ruling 489 (owner 02-12-2026): on a two-pane window the first document in the list opens on
  // the right, so the document pane is never an empty "Select a document"
  const paneDoc =
    opened ?? (split ? (groupByMonth(items, (x) => x.date)[0]?.rows[0] ?? null) : null);
  const closeOpen = () => {
    if (outside && onCloseOpen) onCloseOpen();
    else setOpened(null);
    setOutside(false);
  };
  const detail = opened && (
    <DocumentDetailScreen
      row={opened}
      today={today}
      mayPdf={mayPdf}
      onBack={closeOpen}
      backLabel={outside && onCloseOpen ? 'You' : 'Documents'}
      openProduct={openProduct}
      role={role}
      firmName={firmName}
      openOutstanding={openOutstanding}
    />
  );

  // Deep review F9: the months and their rows as one virtualised list (FlatList); only the rows
  // near the screen are drawn, however many pages "Load more" has added.
  const rows: DocListItem[] = first && items.length > 0 ? docListItems(items) : [];
  const list = (
    <EdgeList
      style={h.scroll}
      contentContainerStyle={readable(listPage.body)}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
      data={rows}
      keyExtractor={(i) => i.key}
      initialNumToRender={24}
      windowSize={9}
      renderItem={({ item, index }) => (
        <SheetPart first={index === 0}>
          {item.kind === 'head' ? (
            <GroupHead name={item.name} meta={item.meta} />
          ) : (
            <DocRow
              x={item.x}
              today={today}
              mayPdf={mayPdf}
              onOpen={setOpened}
              selected={split ? paneDoc?.id === item.x.id : undefined}
            />
          )}
        </SheetPart>
      )}
      ListHeaderComponent={
        <View style={[listPage.head, rows.length > 0 && listPage.headGap]}>
          <PageHead title="Documents" sub="Totals include GST" onBack={onBack} />
          {initialNote !== '' && (
            <Text style={d.note} accessibilityRole="alert">
              {initialNote}
            </Text>
          )}
          <Band style={d.filters}>
            <DocSearch text={text} onText={setText} />
            <PeriodPicker value={range} onChange={setRange} today={today} until="today" />
            <EdgeScroll
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={o_.chips}
            >
              {DOC_TYPES.map((x) => (
                <Chip
                  key={x.label}
                  label={x.label}
                  count={typeCount(sum, x.value)}
                  on={type === x.value}
                  onPress={() => setType(x.value)}
                />
              ))}
            </EdgeScroll>
            {statusChipsShown(type) && (
              <EdgeScroll
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={[o_.chips, d.statusRow]}
              >
                {STATUS_CHIPS.map((x) => (
                  <Chip
                    key={x.label}
                    label={x.label}
                    count={statusCount(sum, x.value)}
                    on={status === x.value}
                    onPress={() => setStatus(x.value)}
                  />
                ))}
              </EdgeScroll>
            )}
          </Band>
          <Notice q={q} loading={<SkeletonListRows rows={6} thumb={false} />} />
          {first && items.length === 0 && <Text style={o_.emptyBig}>No documents found</Text>}
          {first && narrowed && items.length > 0 && (
            <Text style={[h.sub, d.count]} accessibilityLiveRegion="polite">
              {countLine}
            </Text>
          )}
        </View>
      }
      ListFooterComponent={
        <>
          {rows.length > 0 && (
            <SheetPart last>
              {next && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ busy }}
                  disabled={busy}
                  onPress={() => void loadMore()}
                  style={({ pressed }) => [d.more, pressed && pressedFx]}
                >
                  <Text style={d.moreText}>{busy ? 'Loading…' : 'Load more'}</Text>
                </Pressable>
              )}
              {error !== '' && <Text style={[h.sub, h.red]}>{error}</Text>}
            </SheetPart>
          )}
          <View style={listPage.foot}>
            {first && q.asOf && <AsOf asOf={q.asOf} />}
            <View style={o_.pad}>
              <HelpCard />
            </View>
          </View>
        </>
      }
    />
  );

  // Ruling 388: the list stays mounted under a document opened from it (its scroll and "Load
  // more" pages are kept); a document opened from the You page has no list under it.
  // On a wide window the list is the only layer (and stays when the document was opened from
  // the You page); the document goes in the right pane.
  return (
    <View style={[d.fill, split && d.row]}>
      {/* Ruling 478: the list pane is not at the screen edge; the document pane (right) is */}
      <EdgeInsetContext.Provider value={split ? 0 : null}>
        <PaneWidthContext.Provider value={split ? widths.list : null}>
          <View style={split ? [d.listPane, { width: widths.list }] : d.fill}>
            <StackView
              onBack={closeOpen}
              layers={[
                ...(!split && outside && opened ? [] : [{ key: 'list', node: list }]),
                ...(!split && opened ? [{ key: `doc-${opened.id}`, node: detail }] : []),
              ]}
            />
          </View>
        </PaneWidthContext.Provider>
      </EdgeInsetContext.Provider>
      {split && (
        <PaneWidthContext.Provider value={widths.detail}>
          <View style={[d.detailPane, { width: widths.detail }]} accessibilityLabel="Document">
            {paneDoc ? (
              <DocumentDetailScreen
                key={paneDoc.id}
                row={paneDoc}
                today={today}
                mayPdf={mayPdf}
                onBack={closeOpen}
                backLabel={outside && onCloseOpen ? 'You' : 'Documents'}
                inPane
                openProduct={openProduct}
                role={role}
                firmName={firmName}
                openOutstanding={openOutstanding}
              />
            ) : (
              <View style={d.prompt}>
                <Text style={h.sub}>Select a document</Text>
              </View>
            )}
          </View>
        </PaneWidthContext.Provider>
      )}
    </View>
  );
}

const d = StyleSheet.create({
  note: {
    fontFamily: fontFamily.regular,
    fontSize: 14,
    color: t.ink700,
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
  fill: { flex: 1 },
  row: { flexDirection: 'row' },
  listPane: { flexGrow: 0, flexShrink: 0, flexBasis: 'auto', overflow: 'hidden' },
  detailPane: {
    flexGrow: 0,
    flexShrink: 0,
    overflow: 'hidden',
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: t.line300,
    backgroundColor: t.floor,
  },
  prompt: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  selected: { backgroundColor: t.btnSecondaryPressed },
  pv: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 },
  pvPhoto: { width: 40, height: 40, borderRadius: 6 },
  pvName: { flex: 1, color: t.ink700 },
  when: { flexShrink: 1 },
  open: { gap: 4 },
  acts: { alignItems: 'flex-end', marginTop: -6, marginBottom: -6 },
  filters: { backgroundColor: t.surface },
  statusRow: { paddingTop: 0 },
  left: { justifyContent: 'flex-start', gap: 10 },
  more: { minHeight: 44, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  moreText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.link },
  none: { flexShrink: 1, textAlign: 'right' },
  count: { paddingHorizontal: 16 },
  searchWrap: {
    gap: 6,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 8,
    backgroundColor: t.surface,
  },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: TARGET,
    paddingLeft: 12,
    borderWidth: 1,
    borderColor: t.btnSecondaryEdge,
    borderRadius: r.tile,
    backgroundColor: t.surface,
  },
  searchBad: { borderColor: t.red700 },
  searchInput: {
    flex: 1,
    minHeight: TARGET,
    fontFamily: fontFamily.regular,
    fontSize: 16,
    color: t.ink900,
  },
  clear: { minWidth: TARGET, minHeight: TARGET, alignItems: 'center', justifyContent: 'center' },
});

import { useEffect, useState } from 'react';
import { useReadable } from '../ui/Readable';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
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
  Sheet,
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
}: {
  x: DocumentRow;
  today: string;
  mayPdf: boolean;
  onOpen?: (x: DocumentRow) => void;
}) {
  return (
    <View style={o_.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Open ${x.code} ${x.number}`}
        disabled={onOpen === undefined}
        onPress={() => onOpen?.(x)}
        style={d.open}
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
    <View style={d.searchWrap}>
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
            style={d.clear}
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
    </View>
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

  const list = (
    <ScrollView
      style={h.scroll}
      contentContainerStyle={readable(h.body)}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
    >
      <PageHead title="Documents" sub="Totals include GST" onBack={onBack} />
      <View style={d.filters}>
        <DocSearch text={text} onText={setText} />
        <PeriodPicker value={range} onChange={setRange} today={today} until="today" />
        <ScrollView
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
        </ScrollView>
        {statusChipsShown(type) && (
          <ScrollView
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
          </ScrollView>
        )}
      </View>
      <Notice q={q} loading={<SkeletonListRows rows={6} thumb={false} />} />
      {first && items.length === 0 && <Text style={o_.emptyBig}>No documents found</Text>}
      {first && narrowed && items.length > 0 && (
        <Text style={[h.sub, d.count]} accessibilityLiveRegion="polite">
          {countLine}
        </Text>
      )}
      {first && items.length > 0 && (
        <Sheet label="Documents" dense>
          {groupByMonth(items, (x) => x.date).map((g) => {
            const inv = g.rows.filter((x) => x.code === 'IN' && !x.cancelled);
            return (
              <View key={g.key}>
                <GroupHead
                  name={g.label}
                  meta={`${g.rows.length} ${g.rows.length === 1 ? 'document' : 'documents'}${
                    inv.length ? `, invoices ${amount(sumMoney(inv.map((x) => x.total)))}` : ''
                  }`}
                />
                {g.rows.map((x) => (
                  <DocRow key={x.id} x={x} today={today} mayPdf={mayPdf} onOpen={setOpened} />
                ))}
              </View>
            );
          })}
          {next && (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ busy }}
              disabled={busy}
              onPress={() => void loadMore()}
              style={d.more}
            >
              <Text style={d.moreText}>{busy ? 'Loading…' : 'Load more'}</Text>
            </Pressable>
          )}
          {error !== '' && <Text style={[h.sub, h.red]}>{error}</Text>}
        </Sheet>
      )}
      {first && q.asOf && <AsOf asOf={q.asOf} />}
      <View style={o_.pad}>
        <HelpCard />
      </View>
    </ScrollView>
  );

  // Ruling 388: the list stays mounted under a document opened from it (its scroll and "Load
  // more" pages are kept); a document opened from the You page has no list under it.
  return (
    <StackView
      onBack={closeOpen}
      layers={[
        ...(outside && opened ? [] : [{ key: 'list', node: list }]),
        ...(opened ? [{ key: `doc-${opened.id}`, node: detail }] : []),
      ]}
    />
  );
}

const d = StyleSheet.create({
  pv: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 },
  pvPhoto: { width: 40, height: 40, borderRadius: 6 },
  pvName: { flex: 1, color: t.ink700 },
  when: { flexShrink: 1 },
  open: { gap: 4 },
  acts: { alignItems: 'flex-end', marginTop: 6 },
  filters: { backgroundColor: t.surface },
  statusRow: { paddingTop: 0 },
  left: { justifyContent: 'flex-start', gap: 10 },
  more: { minHeight: 44, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  moreText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.link },
  none: { flexShrink: 1, textAlign: 'right' },
  count: { paddingHorizontal: 16 },
  searchWrap: { gap: 6, paddingHorizontal: 16, paddingBottom: 8, backgroundColor: t.surface },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: TARGET,
    paddingLeft: 12,
    borderWidth: 1,
    borderColor: t.ink500,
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

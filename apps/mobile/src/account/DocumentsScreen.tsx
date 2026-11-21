import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  DocumentsResponse,
  DocumentsSummaryResponse,
  formatDmy,
  groupByMonth,
  statusBadge,
  sumMoney,
  type DocumentRow,
  type DocumentStatusFilter,
} from '@mygronext/shared';
import { apiGet } from '../api/client';
import { fontFamily, t } from '../theme';
import {
  DOC_TYPES,
  STATUS_CHIPS,
  documentsPath,
  statusChipsShown,
  statusCount,
  thisFinancialYear,
  typeCount,
} from './model';
import { useAccountQuery } from './useAccountQuery';
import { AsOf, Chip, GroupHead, HelpCard, Notice, Sheet, StatusBadge, TypeChip } from './ui';
import { h } from './HomeScreen';
import { amount, o_ } from './OutstandingScreen';
import { PdfButton } from './PdfButton';

/**
 * Documents (design 22-11-2026): type chips with counts, status chips for invoices, the list by
 * month with each month's count and invoice total, and a status badge on every row (decision
 * 90). Never an open amount (Ruling 80). A row's PDF opens in the phone's viewer for roles
 * with documents.pdf (Ruling 135); a row without one shows no control.
 */
export function DocumentsScreen({ today, mayPdf }: { today: string; mayPdf: boolean }) {
  const range = thisFinancialYear(today, 'today');
  const [type, setType] = useState<'IN' | 'CN' | 'GR' | null>(null);
  const [status, setStatus] = useState<DocumentStatusFilter | null>(null);
  const path = documentsPath(type, range, status);
  const q = useAccountQuery(path, DocumentsResponse);
  const qs = useAccountQuery(
    `/documents/summary?from=${range.from}&to=${range.to}`,
    DocumentsSummaryResponse,
  );
  const sum = qs.state === 'ok' ? qs.data : undefined;
  const first = q.state === 'ok' ? q.data : undefined;

  const [more, setMore] = useState<{ items: DocumentRow[]; next: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    setMore(null);
    setError('');
  }, [first]);
  const items = first ? [...first.items, ...(more?.items ?? [])] : [];
  const next = more ? more.next : (first?.nextCursor ?? null);
  const loadMore = async () => {
    if (!next || busy) return;
    setBusy(true);
    setError('');
    try {
      const r = await apiGet(documentsPath(type, range, status, next), DocumentsResponse);
      setMore((m) => ({ items: [...(m?.items ?? []), ...r.data.items], next: r.data.nextCursor }));
    } catch {
      setError('More documents could not be loaded. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView style={h.scroll} contentContainerStyle={h.body}>
      <View style={o_.head}>
        <Text style={o_.title} accessibilityRole="header">
          Documents
        </Text>
        <Text style={h.sub}>
          {formatDmy(range.from)} to {formatDmy(range.to)}, totals include GST
        </Text>
      </View>
      <View style={d.filters}>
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
      <Notice q={q} />
      {first && items.length === 0 && <Text style={o_.emptyBig}>No documents found</Text>}
      {first && items.length > 0 && (
        <Sheet label="Documents">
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
                  <View key={x.id} style={o_.row}>
                    <View style={o_.line}>
                      <View style={o_.doc}>
                        <TypeChip code={x.code} />
                        <Text style={[o_.no, x.cancelled && h.void]}>{x.number}</Text>
                      </View>
                      <Text style={o_.open}>{amount(x.total)}</Text>
                    </View>
                    <View style={o_.line}>
                      <View style={[o_.doc, d.left]}>
                        <StatusBadge badge={statusBadge(x.status, x.dueOn, today)} />
                        <Text style={h.sub}>{formatDmy(x.date)}</Text>
                      </View>
                      {mayPdf && x.pdf && (
                        <PdfButton
                          compact
                          path={`/documents/${x.id}/pdf`}
                          name={`${x.code}-${x.number}.pdf`}
                          label="PDF"
                          a11y={`Open ${x.code} ${x.number} PDF`}
                        />
                      )}
                    </View>
                  </View>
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
}

const d = StyleSheet.create({
  filters: { backgroundColor: t.surface },
  statusRow: { paddingTop: 0 },
  left: { justifyContent: 'flex-start', gap: 10 },
  more: { minHeight: 44, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  moreText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.amber800 },
});

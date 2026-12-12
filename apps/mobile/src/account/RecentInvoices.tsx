import { StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../ui/Press';
import { DocumentsResponse, formatDmy, formatInr, type DocumentRow } from '@mygronext/shared';
import { fontFamily, t } from '../theme';
import { Photo } from '../shop/ui';
import { Icon } from './icons';
import { documentsPath, thisFinancialYear } from './model';
import { SectionHeader, Sheet } from './ui';
import { useAccountQuery } from './useAccountQuery';

/** The rows, pure for tests: number and amount, what it was for, its date. */
export function RecentInvoicesView({
  items,
  onOpen,
  onAll,
}: {
  items: readonly DocumentRow[];
  onOpen?: (d: DocumentRow) => void;
  onAll: () => void;
}) {
  const shown = items.filter((d) => !d.cancelled).slice(0, 4);
  if (shown.length === 0) return null;
  return (
    <Sheet label="Recent invoices">
      <SectionHeader title="Recent invoices" link="See all" onLink={onAll} quiet />
      {shown.map((d, i) => (
        <Pressable
          key={d.id}
          accessibilityRole="button"
          accessibilityLabel={`Open IN ${d.number}`}
          disabled={onOpen === undefined}
          onPress={() => onOpen?.(d)}
          style={({ pressed }) => [k.row, i > 0 && k.hair, pressed && k.pressed]}
        >
          <Photo id={d.preview?.photoId} glyph="invoice" style={k.photo} />
          <View style={k.grow}>
            <View style={k.top}>
              <Text style={k.no} numberOfLines={1}>
                IN {d.number}
              </Text>
              <Text style={k.amt}>{formatInr(d.total)}</Text>
            </View>
            {d.preview && (
              <Text style={k.sub} numberOfLines={1}>
                {d.preview.name}
                {d.preview.lines > 1 ? ` +${d.preview.lines - 1} more` : ''}
              </Text>
            )}
            <Text style={k.sub}>{formatDmy(d.date)}</Text>
          </View>
          {onOpen && <Icon name="chevron" size={14} color={t.ink500} />}
        </Pressable>
      ))}
    </Sheet>
  );
}

/**
 * Owner 27-11 ("looks empty"; as on the web): under How to pay on Outstanding, the firm's latest
 * invoices this financial year with what they were for. Nothing when there are none.
 */
export function RecentInvoices({
  today,
  onOpen,
  onAll,
}: {
  today: string;
  onOpen?: (d: DocumentRow) => void;
  onAll: () => void;
}) {
  const q = useAccountQuery(
    documentsPath('IN', thisFinancialYear(today, 'today'), null),
    DocumentsResponse,
  );
  const items = q.state === 'ok' ? (q.data?.items ?? []) : [];
  return <RecentInvoicesView items={items} onOpen={onOpen} onAll={onAll} />;
}

const k = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  hair: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line200 },
  // owner 12-12-2026: no grey press tint
  pressed: {},
  photo: { width: 48, height: 48, borderRadius: 6 },
  grow: { flex: 1, minWidth: 0, gap: 2 },
  top: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  no: { flexShrink: 1, fontFamily: fontFamily.semibold, fontSize: 14, color: t.ink900 },
  amt: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.ink900 },
  sub: { fontFamily: fontFamily.regular, fontSize: 12, color: t.ink600 },
});

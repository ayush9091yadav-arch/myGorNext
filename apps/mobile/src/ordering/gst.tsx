import { StyleSheet, Text, View } from 'react-native';
import {
  GstRatesResponse,
  formatInr,
  gstPctText,
  totalGstSplit,
  type CartLine,
} from '@mygronext/shared';
import { useAccountQuery } from '../account/useAccountQuery';
import { fontFamily, t } from '../theme';

export type GstSplit = NonNullable<ReturnType<typeof totalGstSplit>>;

/** The rates' path for the priced lines' products (null: nothing to ask). */
export function gstRatesPath(lines: readonly CartLine[]): string | null {
  const ids = [
    ...new Set(lines.filter((l) => l.lineTotalInclGst !== null).map((l) => l.product.id)),
  ].sort();
  return ids.length > 0 ? `/catalogue/gst-rates?ids=${ids.join(',')}` : null;
}

/**
 * Review P1 point 39 (phone): the GST rate the firm was last billed for each priced line's
 * product, and the total split into the taxable value and GST; null (no rows) until every priced
 * line has a rate. Nothing here changes an amount.
 */
export function useGstSplit(lines: readonly CartLine[], totalInclGst: string): GstSplit | null {
  const q = useAccountQuery(gstRatesPath(lines), GstRatesResponse);
  if (q.state !== 'ok' || !q.data) return null;
  const rates = new Map(q.data.items.map((x) => [x.productId, x.gstPct]));
  return totalGstSplit(
    lines.map((l) => ({ lineTotalInclGst: l.lineTotalInclGst, gstPct: rates.get(l.product.id) })),
    totalInclGst,
  );
}

/** "Taxable value ₹X" and "GST (18%) ₹Y" as two rows under a total, exact to the paisa. */
export function GstRows({ split }: { split: GstSplit }) {
  return (
    <View style={g.rows} accessibilityLabel="Of which">
      <View style={g.row}>
        <Text style={g.k}>Taxable value</Text>
        <Text style={g.v}>{formatInr(split.taxable)}</Text>
      </View>
      <View style={g.row}>
        <Text style={g.k}>GST{split.pct === null ? '' : ` (${gstPctText(split.pct)}%)`}</Text>
        <Text style={g.v}>{formatInr(split.gst)}</Text>
      </View>
    </View>
  );
}

const g = StyleSheet.create({
  rows: { gap: 2, marginTop: 4 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  k: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: t.ink700 },
  v: {
    fontFamily: fontFamily.medium,
    fontSize: 13,
    lineHeight: 18,
    color: t.ink700,
    fontVariant: ['tabular-nums'],
  },
});

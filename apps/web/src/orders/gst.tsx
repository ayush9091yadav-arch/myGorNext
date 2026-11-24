import {
  GstRatesResponse,
  formatInr,
  gstPctText,
  totalGstSplit,
  type CartLine,
} from '@mygronext/shared';
import { useAccountQuery } from '../account/useAccountQuery';

/**
 * Review P1 point 39: the GST rate the firm was last billed for each priced line's product
 * (GET /catalogue/gst-rates), and the total split into the taxable value and GST. Null (no rows)
 * until every priced line has a rate: the total then stays one "incl. GST" figure. Nothing here
 * changes an amount; the split is only how the same total is shown.
 */
export function useGstSplit(
  lines: readonly CartLine[],
  totalInclGst: string,
): ReturnType<typeof totalGstSplit> {
  const ids = [
    ...new Set(lines.filter((l) => l.lineTotalInclGst !== null).map((l) => l.product.id)),
  ].sort();
  const q = useAccountQuery(
    ids.length > 0 ? `/catalogue/gst-rates?ids=${ids.join(',')}` : null,
    GstRatesResponse,
  );
  if (q.state !== 'ok' || !q.data) return null;
  const rates = new Map(q.data.items.map((x) => [x.productId, x.gstPct]));
  return totalGstSplit(
    lines.map((l) => ({ lineTotalInclGst: l.lineTotalInclGst, gstPct: rates.get(l.product.id) })),
    totalInclGst,
  );
}

/** The two rows under a total: "Taxable value ₹X" and "GST (18%) ₹Y", exact to the paisa. */
export function GstRows({ split }: { split: NonNullable<ReturnType<typeof totalGstSplit>> }) {
  return (
    <dl className="sum-gst" aria-label="Of which">
      <div>
        <dt>Taxable value</dt>
        <dd>{formatInr(split.taxable)}</dd>
      </div>
      <div>
        <dt>GST{split.pct === null ? '' : ` (${gstPctText(split.pct)}%)`}</dt>
        <dd>{formatInr(split.gst)}</dd>
      </div>
    </dl>
  );
}

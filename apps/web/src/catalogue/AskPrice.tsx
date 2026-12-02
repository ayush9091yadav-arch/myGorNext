import {
  TeamResponse,
  askPriceLine,
  can,
  type ProductPrice,
  type PriceWithheld,
} from '@mygronext/shared';
import { Icon } from '../account/icons';
import { cx } from '../account/ui';
import { useAccountQuery } from '../account/useAccountQuery';
import { useMe } from '../session';

/** True when the product's price is "Price on request" (NLC 0, decision 7). */
export const onRequest = (price: ProductPrice | undefined, withheld?: PriceWithheld) =>
  !withheld && price !== undefined && price.amountInclGst === null;

/**
 * Ruling 433 (review point 30): a white "Ask the price" button under "Price on request" that
 * calls the team line for the product's category (`askPriceLine`: the category's desk line from
 * /team, else the firm's one GroNext line). No line in the data, no button.
 */
export function AskPrice({
  name,
  category,
  className,
}: {
  name: string;
  category: string | undefined;
  className?: string;
}) {
  const role = useMe().role;
  // the same read (and copy) as Home's team card; a role without the team reads nothing
  const q = useAccountQuery(can(role, 'team.view') ? '/team' : null, TeamResponse);
  const line = askPriceLine(q.state === 'ok' ? q.data : undefined, category);
  if (!line) return null;
  return (
    <a
      className={cx('ask-price', className)}
      href={`tel:${line.phone}`}
      aria-label={`Ask the price of ${name}: call ${line.name}, ${line.label}`}
    >
      <Icon name="phone" size={16} />
      <span>Ask the price</span>
    </a>
  );
}

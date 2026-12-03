import { type ProductPrice, type PriceWithheld } from '@mygronext/shared';
import { Icon } from '../account/icons';
import { cx } from '../account/ui';
import { useCallHref } from '../contact';

/** True when the product's price is "Price on request" (NLC 0, decision 7). */
export const onRequest = (price: ProductPrice | undefined, withheld?: PriceWithheld) =>
  !withheld && price !== undefined && price.amountInclGst === null;

/**
 * Ruling 433 (review point 30): a white "Ask the price" button under "Price on request" that
 * calls GroNext's one number (owner 03-12-2026). No number known, no button.
 */
export function AskPrice({
  name,
  className,
}: {
  name: string;
  className?: string;
}) {
  const href = useCallHref();
  if (!href) return null;
  return (
    <a
      className={cx('ask-price', className)}
      href={href}
      aria-label={`Ask the price of ${name}: call GroNext`}
    >
      <Icon name="phone" size={16} />
      <span>Ask the price</span>
    </a>
  );
}

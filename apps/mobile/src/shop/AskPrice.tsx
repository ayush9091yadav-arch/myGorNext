import { Linking, StyleSheet, Text } from 'react-native';
import { Pressable } from '../ui/Press';
import { type PriceWithheld, type ProductPrice } from '@mygronext/shared';
import { Icon } from '../account/icons';
import { useCallUrl } from '../contact';
import { fontFamily, r, t, TARGET } from '../theme';

/** True when the product's price is "Price on request" (NLC 0, decision 7). */
export const onRequest = (p: { price?: ProductPrice; priceWithheld?: PriceWithheld }) =>
  !p.priceWithheld && p.price !== undefined && p.price.amountInclGst === null;

/** M3 (UX review 09-12-2026): said when GroNext's number is not set (never a dead end). */
export const ASK_SALESPERSON_TEXT = 'Ask your GroNext salesperson for the price';

/**
 * Ruling 433 (review point 30), as on the web: a white "Ask the price" button under "Price on
 * request" that calls GroNext's one number (owner 03-12-2026). No number known: one plain line,
 * "Ask your GroNext salesperson for the price" (M3).
 */
export function AskPrice({ name }: { name: string }) {
  const callUrl = useCallUrl();
  if (!callUrl) return <Text style={a.plain}>{ASK_SALESPERSON_TEXT}</Text>;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`Ask the price of ${name}: call GroNext`}
      onPress={() => void Linking.openURL(callUrl)}
      style={({ pressed }) => [a.btn, pressed && a.pressed]}
    >
      <Icon name="phone" size={16} />
      <Text style={a.text}>Ask the price</Text>
    </Pressable>
  );
}

const a = StyleSheet.create({
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    minHeight: TARGET,
    marginTop: 6,
    paddingHorizontal: 16,
    borderWidth: 1,
    borderColor: t.btnSecondaryEdge,
    borderRadius: r.pill,
    backgroundColor: t.btnSecondary,
  },
  pressed: { backgroundColor: t.btnSecondaryPressed },
  text: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.btnText },
  plain: { marginTop: 6, fontFamily: fontFamily.regular, fontSize: 14, color: t.ink700 },
});

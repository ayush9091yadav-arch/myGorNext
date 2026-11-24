import { Linking, Pressable, StyleSheet, Text } from 'react-native';
import { askPriceLine, type PriceWithheld, type ProductPrice } from '@mygronext/shared';
import { useTeam } from '../account/Team';
import { Icon } from '../account/icons';
import { fontFamily, r, t, TARGET } from '../theme';

/** True when the product's price is "Price on request" (NLC 0, decision 7). */
export const onRequest = (p: { price?: ProductPrice; priceWithheld?: PriceWithheld }) =>
  !p.priceWithheld && p.price !== undefined && p.price.amountInclGst === null;

/**
 * Ruling 433 (review point 30), as on the web: a white "Ask the price" button under "Price on
 * request" that calls the team line for the product's category (`askPriceLine`: the category's
 * desk line from /team, else the firm's one GroNext line). No line in the data, no button.
 */
export function AskPrice({ name, category }: { name: string; category: string | undefined }) {
  const q = useTeam();
  const line = askPriceLine(q.state === 'ok' ? q.data : undefined, category);
  if (!line) return null;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`Ask the price of ${name}: call ${line.name}, ${line.label}`}
      onPress={() => void Linking.openURL(`tel:${line.phone}`)}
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
});

import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { Pressable } from '../ui/Press';
import {
  SCHEME_WORDS,
  SchemeCartHintResponse,
  SchemesForItemResponse,
  cartHintFor,
  cartHintView,
  daysLeftText,
  maySeeSchemes,
  productSchemeLines,
  type Role,
  type SchemeCartHint,
  type SchemeChip,
} from '@mygronext/shared';
import { useAccountQuery } from '../account/useAccountQuery';
import { apiPost } from '../api/client';
import { SchemeProgress } from '../shop/SchemeProgress';
import { fontFamily, t, TARGET } from '../theme';
import { pressedFx } from '../ui/ds';

/** The product page: the live schemes naming this product, as the slot's line (Amazon's bar). */
export function ProductSchemes({
  id,
  role,
  onOpen,
}: {
  id: string;
  role: Role;
  /** A scheme's code; null opens the schemes list ("+N more schemes"). */
  onOpen: (code: string | null) => void;
}) {
  const may = maySeeSchemes(role);
  const q = useAccountQuery(may ? `/schemes/for-item/${id}` : null, SchemesForItemResponse);
  if (!may || q.state !== 'ok' || !q.data) return null;
  return <ProductSchemeLines chips={q.data.schemes} onOpen={onOpen} />;
}

/**
 * The lines themselves, hook-free: the first two in the server's order (biggest reward first)
 * and "+N more schemes" to the list (ruling 07-12-2026).
 */
export function ProductSchemeLines({
  chips,
  onOpen,
}: {
  chips: readonly SchemeChip[];
  onOpen: (code: string | null) => void;
}) {
  const lines = productSchemeLines(chips);
  if (lines.shown.length === 0) return null;
  return (
    <View style={{ gap: 8, marginTop: 8 }}>
      {lines.shown.map((c) => (
        <SchemeProgress
          key={c.code}
          scheme={{
            title: `${SCHEME_WORDS.chipPrefix}: ${c.chipText}`,
            progress: c.fraction,
            sub: [c.title, daysLeftText(c.daysLeft, 'active')].filter(Boolean).join(' · '),
          }}
          onOpen={() => onOpen(c.code)}
        />
      ))}
      {lines.more && (
        <Pressable
          accessibilityRole="link"
          onPress={() => onOpen(null)}
          hitSlop={8}
          style={({ pressed }) => [
            { alignSelf: 'flex-start', minHeight: TARGET, justifyContent: 'center' },
            pressed && pressedFx,
          ]}
        >
          <Text style={{ color: t.link, fontFamily: fontFamily.regular, fontSize: 14 }}>
            {lines.more}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

/**
 * The cart's scheme banner (Amazon's "Shop for ₹X more"): the best hint of the stored cart, with
 * the bar. Asked again when the cart changes; a failed or empty answer shows nothing.
 */
export function CartSchemeBanner({
  signature,
  onOpen,
}: {
  signature: string;
  onOpen?: (code: string) => void;
}) {
  const [hint, setHint] = useState<SchemeCartHint | null>(null);
  useEffect(() => {
    let live = true;
    apiPost('/schemes/cart-hint', {}, SchemeCartHintResponse).then(
      (r) => live && setHint(cartHintFor(r.data.hints)),
      () => live && setHint(null),
    );
    return () => {
      live = false;
    };
  }, [signature]);
  if (hint === null) return null;
  return (
    <View style={{ marginTop: 10 }}>
      <SchemeProgress
        scheme={{
          title: cartHintView(hint).title,
          progress: hint.fraction,
          sub: cartHintView(hint).sub,
        }}
        onOpen={onOpen ? () => onOpen(hint.schemeCode) : undefined}
      />
    </View>
  );
}

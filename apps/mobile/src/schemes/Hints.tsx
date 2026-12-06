import { useEffect, useState } from 'react';
import { View } from 'react-native';
import {
  SCHEME_WORDS,
  SchemeCartHintResponse,
  SchemesForItemResponse,
  cartHintFor,
  cartHintView,
  daysLeftText,
  maySeeSchemes,
  type Role,
  type SchemeCartHint,
} from '@mygronext/shared';
import { useAccountQuery } from '../account/useAccountQuery';
import { apiPost } from '../api/client';
import { SchemeProgress } from '../shop/SchemeProgress';

/** The product page: the live schemes naming this product, as the slot's line (Amazon's bar). */
export function ProductSchemes({
  id,
  role,
  onOpen,
}: {
  id: string;
  role: Role;
  onOpen: (code: string) => void;
}) {
  const may = maySeeSchemes(role);
  const q = useAccountQuery(may ? `/schemes/for-item/${id}` : null, SchemesForItemResponse);
  const chips = q.state === 'ok' && q.data ? q.data.schemes.slice(0, 2) : [];
  if (!may || chips.length === 0) return null;
  return (
    <View style={{ gap: 8, marginTop: 8 }}>
      {chips.map((c) => (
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

import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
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
import { Icon } from '../account/icons';
import { apiPost } from '../api/client';
import { SchemeProgress } from '../shop/SchemeProgress';
import { fontFamily, t, TARGET } from '../theme';
import { pressedFx } from '../ui/ds';

/** The product page: the live schemes naming this product, as the slot's line (Amazon's bar). */
export function ProductSchemes({
  id,
  role,
  onOpen,
  compact = false,
}: {
  id: string;
  role: Role;
  /** A scheme's code; null opens the schemes list ("+N more schemes"). */
  onOpen: (code: string | null) => void;
  /** Product page redesign (owner 11-12-2026): one text line a scheme, under the price. */
  compact?: boolean;
}) {
  const may = maySeeSchemes(role);
  const q = useAccountQuery(may ? `/schemes/for-item/${id}` : null, SchemesForItemResponse);
  if (!may || q.state !== 'ok' || !q.data) return null;
  if (compact) return <ProductSchemeShort chips={q.data.schemes} onOpen={onOpen} />;
  return <ProductSchemeLines chips={q.data.schemes} onOpen={onOpen} />;
}

/** "Scheme: Special support ₹1,000 / unit · 18 days left" (the chevron says it opens). */
export const schemeShortText = (c: Pick<SchemeChip, 'chipText' | 'daysLeft'>): string =>
  [`${SCHEME_WORDS.chipPrefix}: ${c.chipText}`, daysLeftText(c.daysLeft, 'active')]
    .filter(Boolean)
    .join(' · ');

/**
 * Product page redesign (owner 11-12-2026): the schemes under the price as one compact line each
 * (no box, no bar), the first two, then "+N more schemes". Each opens its scheme.
 */
export function ProductSchemeShort({
  chips,
  onOpen,
}: {
  chips: readonly SchemeChip[];
  onOpen: (code: string | null) => void;
}) {
  const lines = productSchemeLines(chips);
  if (lines.shown.length === 0) return null;
  return (
    <View style={{ marginTop: 6 }}>
      {lines.shown.map((c) => (
        <Pressable
          key={c.code}
          accessibilityRole="link"
          accessibilityLabel={`${schemeShortText(c)}. Opens the scheme`}
          onPress={() => onOpen(c.code)}
          style={({ pressed }) => [
            { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 32 },
            pressed && pressedFx,
          ]}
        >
          {/* owner 11-12-2026: always one line; the scheme's words give way, never the days left */}
          <Text numberOfLines={1} style={[sl.line, { flexShrink: 1 }]}>
            {`${SCHEME_WORDS.chipPrefix}: ${c.chipText}`}
          </Text>
          {daysLeftText(c.daysLeft, 'active') && (
            <Text numberOfLines={1} style={[sl.line, { flexShrink: 0 }]}>
              {`· ${daysLeftText(c.daysLeft, 'active')}`}
            </Text>
          )}
          <Icon name="chevron" size={14} color={t.green700} />
        </Pressable>
      ))}
      {lines.more && (
        <Pressable
          accessibilityRole="link"
          onPress={() => onOpen(null)}
          hitSlop={8}
          style={({ pressed }) => [
            { alignSelf: 'flex-start', minHeight: 32, justifyContent: 'center' },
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

const sl = StyleSheet.create({
  line: { fontFamily: fontFamily.medium, fontSize: 14, lineHeight: 19, color: t.green700 },
  cart: { marginTop: 12, gap: 6 },
  cartRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  track: { height: 4, borderRadius: 2, backgroundColor: t.line200, overflow: 'hidden' },
  fill: { height: 4, backgroundColor: t.green700 },
  sub: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: t.ink600 },
});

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
  const v = cartHintView(hint);
  const pct = Math.max(0, Math.min(1, hint.fraction ?? 0));
  // cart redesign (owner 11-12-2026): no box; a green line, a slim bar and its grey note, as the
  // product page's scheme line
  const body = (
    <>
      <View style={sl.cartRow}>
        <Text style={[sl.line, { flex: 1 }]} numberOfLines={2}>
          {v.title}
        </Text>
        {onOpen && <Icon name="chevron" size={14} color={t.green700} />}
      </View>
      {hint.fraction !== null && (
        <View style={sl.track}>
          <View style={[sl.fill, { width: `${Math.round(pct * 100)}%` }]} />
        </View>
      )}
      {v.sub ? (
        <Text style={sl.sub} numberOfLines={2}>
          {v.sub}
        </Text>
      ) : null}
    </>
  );
  return onOpen ? (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${v.title}. Opens the scheme`}
      onPress={() => onOpen(hint.schemeCode)}
      style={({ pressed }) => [sl.cart, pressed && pressedFx]}
    >
      {body}
    </Pressable>
  ) : (
    <View style={sl.cart}>{body}</View>
  );
}

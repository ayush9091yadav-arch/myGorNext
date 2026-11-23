import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import Svg, { Circle, Image as SvgImage, Rect, Text as SvgText } from 'react-native-svg';
import {
  EXPLAIN_STRINGS,
  OfferResponse,
  ProductResponse,
  customerOffers,
  explainImageBlocks,
  explainOffers,
  explainShareText,
  offerPath,
  productPath,
  wrapWords,
  type ExplainBlockRole,
  type ExplainOffer,
  type ExplainView,
} from '@mygronext/shared';
import { Icon } from '../account/icons';
import { shareImage } from '../account/pdf';
import { useAccountQuery } from '../account/useAccountQuery';
import { requestBytes } from '../api/client';
import { fontFamily, r, t } from '../theme';
import { recordUsage } from '../usage';
import { base64ToBytes, bytesToBase64 } from './base64';
import { m_ } from './ShopScreens';
import { BackRow, CatalogueNotice, Photo } from './ui';
import type { ShopNav, ShopRoute } from './model';

/*
 * Ruling 416 (owner 23-11-2026): "Explain to customer" on the phone. A screen on the Shop stack
 * with the dealer's own controls (selling price, "Show my price", "Add my shop name") above a
 * clean customer card built by @mygronext/shared explainOffers. "Share image" draws the card as
 * an SVG (react-native-svg, already in the app), turns it into a PNG on the phone and hands it
 * to the share sheet; "Share text" sends the WhatsApp text. The typed price stays in this
 * screen's memory: never sent, never saved. No GroNext price: only the product's name and photo
 * go in.
 */

const S = EXPLAIN_STRINGS.en;

/** What react-native-svg's Svg ref offers for the picture. */
interface SvgShot {
  toDataURL: (cb: (b64: string) => void, o?: object) => void;
}

type ExplainRoute = Extract<ShopRoute, { name: 'explain' }>;

/** The route's offers and product, then the explainer. */
export function ExplainScreen({
  route,
  nav,
  firmName,
}: {
  route: ExplainRoute;
  nav: ShopNav;
  firmName: string;
}) {
  const qp = useAccountQuery(route.product ? productPath(route.product) : null, ProductResponse);
  const qo = useAccountQuery(route.offer ? offerPath(route.offer) : null, OfferResponse);
  const q = route.product ? qp : qo;
  const p = qp.state === 'ok' ? qp.data : undefined;
  const o = qo.state === 'ok' ? qo.data : undefined;
  const offers: ExplainOffer[] | undefined = p ? p.offers : o ? [o] : undefined;
  return (
    <ScrollView
      style={m_.scroll}
      contentContainerStyle={m_.body}
      keyboardShouldPersistTaps="handled"
    >
      <BackRow label={nav.backLabel} onPress={nav.back} />
      <CatalogueNotice q={q} notFound="This offer is not running now." />
      {offers && (
        <Explainer
          offers={offers}
          product={p ? { name: p.name, photo: p.photo } : null}
          firmName={firmName}
        />
      )}
    </ScrollView>
  );
}

export const recordExplain = (
  kind: 'offer_explain_view' | 'offer_explain_share',
  ids: readonly string[],
) => {
  for (const id of ids) recordUsage(kind, id);
};

function Explainer({
  offers,
  product,
  firmName,
}: {
  offers: ExplainOffer[];
  product: { name: string; photo: { id: string } | null } | null;
  firmName: string;
}) {
  const [price, setPrice] = useState('');
  const [showPrice, setShowPrice] = useState(false);
  const [showFirm, setShowFirm] = useState(true);
  const [msg, setMsg] = useState('');
  const [card, setCard] = useState<{ photo: string | null } | null>(null);
  const svg = useRef<SvgShot | null>(null);
  const v = useMemo(
    () =>
      explainOffers({
        offers: customerOffers(offers),
        product,
        sellingPrice: price,
        showPrice,
        firmName,
        showFirm,
      }),
    [offers, product, price, showPrice, showFirm, firmName],
  );
  const ids = v.offerIds.join(',');
  useEffect(() => {
    if (ids !== '') recordExplain('offer_explain_view', ids.split(','));
  }, [ids]);

  const shareText = useCallback(async () => {
    try {
      const r = await Share.share({ message: explainShareText(v) });
      if (r.action !== 'dismissedAction') recordExplain('offer_explain_share', v.offerIds);
    } catch {
      // the sheet did not open: nothing was shared
    }
  }, [v]);

  const shareImg = useCallback(async () => {
    setMsg('');
    let photo: string | null = null;
    if (v.product?.photoId) {
      const b = await requestBytes(
        `/catalogue/photos/${encodeURIComponent(v.product.photoId)}?size=thumb`,
        'image/*',
      );
      if (b.ok) photo = `data:image/jpeg;base64,${bytesToBase64(b.bytes)}`;
    }
    setCard({ photo }); // mounts the SVG; onLayout below takes the picture
  }, [v]);

  const snap = useCallback(() => {
    const s = svg.current;
    if (!s) return;
    s.toDataURL((b64) => {
      setCard(null);
      void shareImage(base64ToBytes(b64), v.product?.name ?? v.heading).then((res) => {
        if (res === 'ok') recordExplain('offer_explain_share', v.offerIds);
        else setMsg(S.imageFailed);
      });
    });
  }, [v]);

  return (
    <ExplainBody
      v={v}
      price={price}
      showPrice={showPrice}
      showFirm={showFirm}
      msg={msg}
      onPrice={setPrice}
      onShowPrice={() => setShowPrice((x) => !x)}
      onShowFirm={() => setShowFirm((x) => !x)}
      onShareImage={() => void shareImg()}
      onShareText={() => void shareText()}
      card={
        card && (
          <View style={x_.offscreen} pointerEvents="none" onLayout={snap}>
            <ExplainCardSvg v={v} photo={card.photo} innerRef={svg} />
          </View>
        )
      }
    />
  );
}

/** The screen, hook-free: the dealer's part, the customer card, the two share buttons. */
export function ExplainBody({
  v,
  price,
  showPrice,
  showFirm,
  msg,
  onPrice,
  onShowPrice,
  onShowFirm,
  onShareImage,
  onShareText,
  card,
}: {
  v: ExplainView;
  price: string;
  showPrice: boolean;
  showFirm: boolean;
  msg: string;
  onPrice: (s: string) => void;
  onShowPrice: () => void;
  onShowFirm: () => void;
  onShareImage: () => void;
  onShareText: () => void;
  card?: React.ReactNode;
}) {
  return (
    <View style={x_.wrap}>
      <Text style={x_.title} accessibilityRole="header">
        {S.dialogTitle}
      </Text>
      <View style={x_.dealer} accessibilityLabel={S.dealerOnly}>
        <Text style={x_.only}>{S.dealerOnly}</Text>
        <View style={x_.priceRow}>
          <Text style={x_.priceLabel}>{S.priceLabel}</Text>
          <TextInput
            style={x_.input}
            value={price}
            onChangeText={onPrice}
            keyboardType="decimal-pad"
            maxLength={14}
            accessibilityLabel={S.priceLabel}
            autoComplete="off"
            autoCorrect={false}
          />
        </View>
        <Text style={x_.hint}>{S.priceHint}</Text>
        {v.dealerNote.map((n) => (
          <Text key={n} style={x_.note}>
            {n}
          </Text>
        ))}
        <Tick label={S.showPrice} on={showPrice} onPress={onShowPrice} />
        <Tick label={S.showFirm} on={showFirm} onPress={onShowFirm} />
      </View>
      <Text style={x_.only}>{S.customerView}</Text>
      <CustomerCard v={v} />
      {msg !== '' && (
        <Text style={x_.msg} accessibilityLiveRegion="polite">
          {msg}
        </Text>
      )}
      <View style={x_.actions}>
        <Pressable
          accessibilityRole="button"
          onPress={onShareImage}
          style={({ pressed }) => [x_.btn, x_.btnMain, pressed && x_.btnMainOn]}
        >
          <Text style={x_.btnText}>{S.shareImage}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={onShareText}
          style={({ pressed }) => [x_.btn, pressed && x_.btnOn]}
        >
          <Text style={x_.btnText}>{S.shareText}</Text>
        </Pressable>
      </View>
      {card}
    </View>
  );
}

function Tick({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      accessibilityLabel={label}
      onPress={onPress}
      style={x_.tick}
    >
      <View style={[x_.box, on && x_.boxOn]}>
        {on && <Icon name="check" size={14} color={t.btnText} />}
      </View>
      <Text style={x_.tickText}>{label}</Text>
    </Pressable>
  );
}

/** What the customer sees (the image and the text carry the same). */
export function CustomerCard({ v }: { v: ExplainView }) {
  return (
    <View style={x_.card} accessibilityLabel="Customer view">
      <Text style={x_.brand}>{v.brand}</Text>
      {v.product && (
        <View style={x_.top}>
          <Photo id={v.product.photoId} style={x_.photo} />
          <Text style={x_.name}>{v.product.name}</Text>
        </View>
      )}
      <Text style={x_.heading}>{v.heading}</Text>
      {v.benefits.map((b) => (
        <View key={b.key} style={x_.benefit}>
          <View style={x_.dot}>
            <Icon name="check" size={12} color={t.btnText} />
          </View>
          <View style={x_.benefitBody}>
            <Text style={x_.benefitText}>{b.text}</Text>
            {b.applies && <Text style={x_.applies}>{b.applies}</Text>}
          </View>
        </View>
      ))}
      {v.price && <Text style={x_.ourPrice}>{v.price}</Text>}
      {v.valid && <Text style={x_.valid}>{v.valid}</Text>}
      <Text style={x_.terms}>{v.terms}</Text>
      {v.askAt && <Text style={x_.shop}>{v.askAt}</Text>}
    </View>
  );
}

// ---- the image card: an SVG, turned into a PNG on the phone ----

export const CARD_W = 1080;
const PAD = 64;
const PHOTO = 360;
const ROLE: Record<ExplainBlockRole, { size: number; weight: string; color: string; gap: number }> =
  {
    brand: { size: 40, weight: '800', color: t.btnText, gap: 20 },
    title: { size: 44, weight: '700', color: t.btnText, gap: 16 },
    heading: { size: 30, weight: '600', color: t.ink600, gap: 28 },
    benefit: { size: 34, weight: '500', color: t.btnText, gap: 10 },
    applies: { size: 32, weight: '700', color: t.btnText, gap: 22 },
    price: { size: 34, weight: '700', color: t.btnText, gap: 18 },
    valid: { size: 30, weight: '600', color: t.ink700, gap: 12 },
    terms: { size: 26, weight: '400', color: t.ink600, gap: 22 },
    shop: { size: 34, weight: '700', color: t.btnText, gap: 0 },
  };

export interface CardLine {
  role: ExplainBlockRole;
  text: string;
  x: number;
  y: number;
  size: number;
  weight: string;
  color: string;
}

/**
 * Where every line of the card goes (pure, for the SVG and the tests): wrapped by an average
 * glyph width (an SVG has no text measure), the photo under the brand when there is one.
 */
export function explainCardLayout(
  v: ExplainView,
  hasPhoto: boolean,
): {
  lines: CardLine[];
  marks: { kind: 'dot' | 'band'; y: number; h: number }[];
  photoY: number | null;
  height: number;
} {
  const inner = CARD_W - PAD * 2;
  const lines: CardLine[] = [];
  const marks: { kind: 'dot' | 'band'; y: number; h: number }[] = [];
  let y = PAD + 12;
  let photoY: number | null = null;
  for (const b of explainImageBlocks(v)) {
    const st = ROLE[b.role];
    const indent = b.role === 'benefit' || b.role === 'applies' ? 48 : 0;
    const width = inner - indent - (b.role === 'applies' ? 24 : 0);
    const wrapped = wrapWords(b.text, Math.max(10, Math.floor(width / (st.size * 0.53))));
    const lh = Math.round(st.size * 1.35);
    if (b.role === 'benefit') marks.push({ kind: 'dot', y: y + st.size / 2 + 2, h: 10 });
    if (b.role === 'applies') {
      marks.push({ kind: 'band', y, h: wrapped.length * lh + 16 });
      y += 8;
    }
    for (const text of wrapped) {
      lines.push({
        role: b.role,
        text,
        x: PAD + indent + (b.role === 'applies' ? 12 : 0),
        y: y + st.size, // SVG text sits on its baseline
        size: st.size,
        weight: st.weight,
        color: st.color,
      });
      y += lh;
    }
    y += st.gap + (b.role === 'applies' ? 8 : 0);
    if (b.role === 'brand' && hasPhoto) {
      photoY = y;
      y += PHOTO + 24;
    }
  }
  return { lines, marks, photoY, height: y + PAD };
}

export function ExplainCardSvg({
  v,
  photo,
  innerRef,
}: {
  v: ExplainView;
  photo: string | null;
  innerRef?: React.Ref<SvgShot>;
}) {
  const L = explainCardLayout(v, photo !== null);
  const inner = CARD_W - PAD * 2;
  return (
    <Svg
      ref={innerRef as never}
      width={CARD_W}
      height={L.height}
      viewBox={`0 0 ${CARD_W} ${L.height}`}
    >
      <Rect x={0} y={0} width={CARD_W} height={L.height} fill={t.cardBg} />
      <Rect x={0} y={0} width={CARD_W} height={12} fill={t.btnPrimary} />
      {L.photoY !== null && photo && (
        <>
          <Rect x={PAD} y={L.photoY} width={inner} height={PHOTO} fill={t.photoBg} />
          <SvgImage
            href={photo}
            x={PAD + 20}
            y={L.photoY + 20}
            width={inner - 40}
            height={PHOTO - 40}
            preserveAspectRatio="xMidYMid meet"
          />
        </>
      )}
      {L.marks.map((m, i) =>
        m.kind === 'dot' ? (
          <Circle key={i} cx={PAD + 14} cy={m.y} r={m.h} fill={t.btnBuy} />
        ) : (
          <Rect key={i} x={PAD + 48} y={m.y} width={inner - 48} height={m.h} fill={t.gold400} />
        ),
      )}
      {L.lines.map((l, i) => (
        <SvgText
          key={i}
          x={l.x}
          y={l.y}
          fontSize={l.size}
          fontWeight={l.weight}
          fontFamily={fontFamily.regular}
          fill={l.color}
        >
          {l.text}
        </SvgText>
      ))}
    </Svg>
  );
}

const x_ = StyleSheet.create({
  wrap: { gap: 12, paddingHorizontal: 16, paddingBottom: 24 },
  title: { fontFamily: fontFamily.bold, fontSize: 20, lineHeight: 26, color: t.ink900 },
  dealer: {
    gap: 8,
    padding: 12,
    borderRadius: r.tile,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: t.ink500,
    backgroundColor: t.cardBg,
  },
  only: {
    fontFamily: fontFamily.bold,
    fontSize: 12,
    letterSpacing: 0.4,
    textTransform: 'uppercase',
    color: t.ink600,
  },
  priceRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  priceLabel: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
  input: {
    flex: 1,
    minHeight: 44,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: t.ink500,
    borderRadius: 8,
    fontFamily: fontFamily.regular,
    fontSize: 16,
    color: t.ink900,
    backgroundColor: t.cardBg,
  },
  hint: { fontFamily: fontFamily.regular, fontSize: 12, color: t.ink600 },
  note: {
    padding: 8,
    borderRadius: 8,
    backgroundColor: t.noteBg,
    fontFamily: fontFamily.semibold,
    fontSize: 14,
    color: t.ink900,
  },
  tick: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  box: {
    width: 22,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: t.ink600,
    backgroundColor: t.cardBg,
  },
  boxOn: { borderColor: t.btnPrimaryPressed, backgroundColor: t.btnPrimary },
  tickText: { fontFamily: fontFamily.regular, fontSize: 15, color: t.ink900 },
  card: {
    gap: 10,
    padding: 16,
    paddingTop: 18,
    borderTopWidth: 6,
    borderTopColor: t.btnPrimary,
    borderRadius: r.card,
    backgroundColor: t.cardBg,
  },
  brand: {
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 2,
    borderWidth: 2,
    borderColor: t.ink900,
    borderRadius: 6,
    fontFamily: fontFamily.bold,
    fontSize: 18,
    letterSpacing: 0.6,
    color: t.ink900,
  },
  top: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  photo: { width: 88, height: 88, borderRadius: 8 },
  name: { flex: 1, fontFamily: fontFamily.bold, fontSize: 17, lineHeight: 23, color: t.ink900 },
  heading: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.ink700 },
  benefit: { flexDirection: 'row', gap: 8 },
  dot: {
    width: 22,
    height: 22,
    marginTop: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 11,
    backgroundColor: t.btnBuy,
  },
  benefitBody: { flex: 1, gap: 6 },
  benefitText: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 22, color: t.ink900 },
  applies: {
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    overflow: 'hidden',
    backgroundColor: t.gold400,
    fontFamily: fontFamily.bold,
    fontSize: 14,
    color: t.ink900,
  },
  ourPrice: { fontFamily: fontFamily.bold, fontSize: 17, color: t.ink900 },
  valid: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.ink700 },
  terms: { fontFamily: fontFamily.regular, fontSize: 12, color: t.ink600 },
  shop: {
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: t.line200,
    fontFamily: fontFamily.bold,
    fontSize: 16,
    color: t.ink900,
  },
  msg: { fontFamily: fontFamily.regular, fontSize: 13, color: t.ink700 },
  actions: { flexDirection: 'row', gap: 10 },
  btn: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 999,
    borderWidth: 1,
    borderColor: t.btnSecondaryEdge,
    backgroundColor: t.btnSecondary,
  },
  btnOn: { backgroundColor: t.btnSecondaryPressed },
  btnMain: { borderColor: t.btnPrimary, backgroundColor: t.btnPrimary },
  btnMainOn: { borderColor: t.btnPrimaryPressed, backgroundColor: t.btnPrimaryPressed },
  btnText: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.btnText },
  // The image card is laid out off screen (full size) only while it is being shared.
  offscreen: { position: 'absolute', left: -CARD_W * 2, top: 0, width: CARD_W },
});

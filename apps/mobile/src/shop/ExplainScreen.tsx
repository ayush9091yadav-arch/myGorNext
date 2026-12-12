import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { Pressable } from '../ui/Press';
import { EdgeScroll } from '../ui/Bleed';
import Svg, { Circle, Path, Image as SvgImage, Rect, Text as SvgText } from 'react-native-svg';
import {
  EXPLAIN_STRINGS,
  OfferResponse,
  ProductResponse,
  CARD_W,
  bankLogo,
  brandLogo,
  brandLogoPath,
  customerOffers,
  explainOffers,
  explainShareText,
  layoutExplainCard,
  offerPath,
  productPath,
  upiLogo,
  type CardOp,
  type ExplainBenefit,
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
import { BrandLogo } from './BrandLogo';
import { BackRow, CatalogueNotice, Photo } from './ui';
import type { ShopNav, ShopRoute } from './model';
import { useWindow } from '../ui/useLayout';
import { pressedFx } from '../ui/ds';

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
    <EdgeScroll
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
    </EdgeScroll>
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
  // owner 28-11: the offer may go with the product or on its own
  const [showProduct, setShowProduct] = useState(true);
  const [msg, setMsg] = useState('');
  const [card, setCard] = useState<{ photo: string | null; logo: string | null } | null>(null);
  const svg = useRef<SvgShot | null>(null);
  const v = useMemo(
    () =>
      explainOffers({
        offers: customerOffers(offers),
        product: showProduct ? product : null,
        sellingPrice: price,
        showPrice,
        firmName,
        showFirm,
      }),
    [offers, product, price, showPrice, showFirm, showProduct, firmName],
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
    let logo: string | null = null;
    if (v.product?.photoId) {
      const b = await requestBytes(
        `/catalogue/photos/${encodeURIComponent(v.product.photoId)}?size=full`,
        'image/*',
      );
      if (b.ok) photo = `data:image/jpeg;base64,${bytesToBase64(b.bytes)}`;
    }
    const kit = v.brandSlug ? brandLogo(v.brandSlug) : null;
    if (kit) {
      const b = await requestBytes(brandLogoPath(kit.key, 'png'), 'image/png');
      if (b.ok) logo = `data:image/png;base64,${bytesToBase64(b.bytes)}`;
    }
    setCard({ photo, logo }); // mounts the SVG; onLayout below takes the picture
  }, [v]);

  const snap = useCallback(() => {
    // owner 28-11 (logos blank in the shared picture): the SVG's images draw a moment after
    // layout, so the picture is taken once they have
    setTimeout(() => {
      const s = svg.current;
      if (!s) return;
      s.toDataURL((b64) => {
        setCard(null);
        void shareImage(base64ToBytes(b64), v.product?.name ?? v.heading).then((res) => {
          if (res === 'ok') recordExplain('offer_explain_share', v.offerIds);
          else setMsg(S.imageFailed);
        });
      });
    }, 700);
  }, [v]);

  return (
    <ExplainBody
      v={v}
      price={price}
      showPrice={showPrice}
      showFirm={showFirm}
      showProduct={product ? showProduct : null}
      msg={msg}
      onPrice={setPrice}
      onShowPrice={() => setShowPrice((x) => !x)}
      onShowFirm={() => setShowFirm((x) => !x)}
      onShowProduct={() => setShowProduct((x) => !x)}
      onShareImage={() => void shareImg()}
      onShareText={() => void shareText()}
      card={
        card && (
          <View style={x_.offscreen} pointerEvents="none" onLayout={snap}>
            <ExplainCardSvg v={v} photo={card.photo} logo={card.logo} innerRef={svg} />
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
  showProduct = null,
  msg,
  onPrice,
  onShowPrice,
  onShowFirm,
  onShowProduct,
  onShareImage,
  onShareText,
  card,
}: {
  v: ExplainView;
  price: string;
  showPrice: boolean;
  showFirm: boolean;
  /** null: no product to show (the offer page). */
  showProduct?: boolean | null;
  msg: string;
  onPrice: (s: string) => void;
  onShowPrice: () => void;
  onShowFirm: () => void;
  onShowProduct?: () => void;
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
        {showProduct !== null && onShowProduct && (
          <Tick label={S.showProduct} on={showProduct} onPress={onShowProduct} />
        )}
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
          <Text style={x_.btnText}>{S.share}</Text>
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
      style={({ pressed }) => [x_.tick, pressed && pressedFx]}
    >
      <View style={[x_.box, on && x_.boxOn]}>
        {on && <Icon name="check" size={14} color={t.btnText} />}
      </View>
      <Text style={x_.tickText}>{label}</Text>
    </Pressable>
  );
}

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** One bank (or UPI) as a logo chip (the name is its label); no logo: the name as text. */
function Chip({ name, upi }: { name: string; upi?: boolean }) {
  const logo = upi ? upiLogo() : bankLogo(name);
  if (!logo)
    return (
      <View style={x_.chip}>
        <Text style={x_.chipText}>{name}</Text>
      </View>
    );
  return (
    <View style={x_.chip}>
      <Image
        source={{ uri: logo.uri }}
        accessibilityLabel={name}
        style={{ height: 24, width: Math.round(24 * logo.aspect), maxWidth: 110 }}
        resizeMode="contain"
      />
    </View>
  );
}

function BenefitRow({ b }: { b: ExplainBenefit }) {
  const pt = b.parts;
  if (pt === null)
    return (
      <View style={[x_.row, x_.rowPlain]}>
        <View style={x_.dot}>
          <Icon name="check" size={12} color={t.btnText} />
        </View>
        <Text style={x_.benefitText}>{b.text}</Text>
      </View>
    );
  const chips =
    pt.upi || pt.banks.length > 0 ? (
      <View style={x_.chips} accessibilityLabel={pt.lead}>
        {pt.upi ? <Chip name={S.upiName} upi /> : pt.banks.map((n) => <Chip key={n} name={n} />)}
      </View>
    ) : null;
  if (b.kind === 'emi')
    return (
      <View style={[x_.row, x_.rowEmi]}>
        <View style={x_.emiBadge}>
          <Text style={x_.emiBadgeText}>EMI</Text>
        </View>
        <View style={x_.emiBody}>
          <Text style={x_.emiTitle}>{pt.lead}</Text>
          {pt.months && <Text style={x_.emiMonths}>{pt.months}</Text>}
          {chips ?? (pt.on && <Text style={x_.sub}>{pt.on}</Text>)}
          {pt.till && <Text style={x_.till}>{cap(pt.till)}</Text>}
        </View>
      </View>
    );
  const tag = (
    <View style={x_.tag}>
      <Icon name="check" size={11} color={t.btnText} />
      <Text style={x_.tagText}>{S.appliesAtPrice}</Text>
    </View>
  );
  const multi = pt.slabs.length > 1;
  return (
    <View style={x_.row}>
      <Text style={x_.lead}>{pt.lead}</Text>
      {chips}
      {multi ? (
        <View>
          <View style={x_.slabHead}>
            <Text style={x_.slabHeadText}>{S.billFrom.toUpperCase()}</Text>
            <Text style={x_.slabHeadText}>{S.cashbackHead.toUpperCase()}</Text>
          </View>
          {pt.slabs.map((sl) => (
            <View key={`${sl.bill}|${sl.cashback}`} style={[x_.slab, sl.applies && x_.slabOn]}>
              <Text style={x_.slabBill}>{sl.bill}</Text>
              {sl.applies && tag}
              <Text style={x_.slabAmount}>{sl.cashback}</Text>
            </View>
          ))}
        </View>
      ) : (
        pt.slabs[0] && (
          <View style={x_.one}>
            <Text style={x_.amount}>
              {pt.slabs[0].cashback}{' '}
              <Text style={x_.amountSub}>{S.cashbackHead.toLowerCase()}</Text>
            </Text>
            {pt.slabs[0].bill && <Text style={x_.sub}>{S.onBillsFrom(pt.slabs[0].bill)}</Text>}
            {pt.slabs[0].applies && tag}
          </View>
        )
      )}
      {pt.note && <Text style={x_.sub}>{pt.note}</Text>}
      {pt.till && <Text style={x_.till}>{cap(pt.till)}</Text>}
    </View>
  );
}

/** What the customer sees (the image and the text carry the same). */
export function CustomerCard({ v }: { v: ExplainView }) {
  const wide = useWindow().wide;
  const kit = v.brandSlug ? brandLogo(v.brandSlug) : null;
  return (
    <View style={x_.card} accessibilityLabel="Customer view">
      <View style={x_.brandRow}>
        {kit ? (
          <BrandLogo slug={v.brandSlug!} box={{ w: 150, h: 40 }} fill={0.6} />
        ) : (
          <Text style={x_.brand}>{v.brand}</Text>
        )}
      </View>
      {v.product ? (
        <View style={x_.top}>
          <Photo
            id={v.product.photoId}
            size="full"
            style={wide ? [x_.photo, x_.photoWide] : x_.photo}
          />
          <Text style={x_.name}>{v.product.name}</Text>
        </View>
      ) : (
        <Text style={x_.name}>{v.heading}</Text>
      )}
      {v.product && <Text style={x_.heading}>{v.heading}</Text>}
      {v.benefits.map((b) => (
        <BenefitRow key={b.key} b={b} />
      ))}
      {v.priceBlock && (
        <View style={x_.priceBlock}>
          <Text style={x_.priceLabel2}>{v.priceBlock.label}</Text>
          <Text style={x_.priceAmount}>{v.priceBlock.amount}</Text>
        </View>
      )}
      {v.valid && <Text style={x_.valid}>{v.valid}</Text>}
      <Text style={x_.terms}>{v.terms}</Text>
      {v.askAt && <Text style={x_.shop}>{v.askAt}</Text>}
    </View>
  );
}

// ---- the image card: an SVG (the layout is shared with the web), turned into a PNG ----

export { CARD_W };

/**
 * The phone has no text measure: Inter's glyph widths by kind (owner 28-11: "20%cashback" ran
 * together because digits and "%" are wider than the old flat average).
 */
const glyph = (c: string): number =>
  c === ' '
    ? 0.28
    : c === '%'
      ? 0.86
      : c === '₹'
        ? 0.62
        : /[0-9]/.test(c)
          ? 0.64
          : /[A-Z]/.test(c)
            ? 0.7
            : /[il.,:;'|!]/.test(c)
              ? 0.28
              : /[mwMW]/.test(c)
                ? 0.88
                : 0.56;
const measure = (text: string, size: number, weight: number): number =>
  [...text].reduce((a, c) => a + glyph(c), 0) *
  size *
  (weight >= 700 ? 1.06 : weight >= 600 ? 1.03 : 1);
/** iOS ignores fontWeight on a custom font: each weight is its own family. */
const familyOf = (w: number): string =>
  w >= 700
    ? fontFamily.bold
    : w >= 600
      ? fontFamily.semibold
      : w >= 500
        ? fontFamily.medium
        : fontFamily.regular;

const PALETTE = {
  bg: t.cardBg,
  band: t.btnPrimary,
  text: t.btnText,
  muted: t.ink600,
  border: t.line200,
  rowBg: t.cardBg,
  gold: t.btnPrimary,
  goldSoft: t.noteBg,
  goldText: t.btnText,
  green: t.btnBuy,
  onGreen: t.btnText,
};

/** The card's steps (pure, for the SVG and the tests). */
export function explainCardLayout(
  v: ExplainView,
  hasPhoto: boolean,
  hasLogo = false,
): { ops: CardOp[]; height: number } {
  const kit = v.brandSlug ? brandLogo(v.brandSlug) : null;
  return layoutExplainCard(v, {
    measure,
    palette: PALETTE,
    photoAspect: hasPhoto ? 1 : null,
    brandAspect: hasLogo && kit ? kit.aspect : null,
  });
}

export function ExplainCardSvg({
  v,
  photo,
  logo = null,
  innerRef,
}: {
  v: ExplainView;
  photo: string | null;
  logo?: string | null;
  innerRef?: React.Ref<SvgShot>;
}) {
  const L = explainCardLayout(v, photo !== null, logo !== null);
  return (
    <Svg
      ref={innerRef as never}
      width={CARD_W}
      height={L.height}
      viewBox={`0 0 ${CARD_W} ${L.height}`}
    >
      <Rect x={0} y={0} width={CARD_W} height={L.height} fill={t.cardBg} />
      {L.ops.map((o, i) => {
        if (o.t === 'rect')
          return (
            <Rect
              key={i}
              x={o.x}
              y={o.y}
              width={o.w}
              height={o.h}
              rx={o.r}
              fill={o.fill ?? 'none'}
              stroke={o.stroke ?? 'none'}
              strokeWidth={o.stroke ? 2 : 0}
            />
          );
        if (o.t === 'text')
          return (
            <SvgText
              key={i}
              x={o.x}
              y={o.y}
              fontSize={o.size}
              fontFamily={familyOf(o.weight)}
              fill={o.fill}
              textAnchor={o.anchor}
            >
              {o.text}
            </SvgText>
          );
        if (o.t === 'image') {
          const href = o.slot === 'photo' ? photo : o.slot === 'brand' ? logo : o.href;
          return href ? (
            <SvgImage
              key={i}
              href={href}
              x={o.x}
              y={o.y}
              width={o.w}
              height={o.h}
              preserveAspectRatio="xMidYMid meet"
            />
          ) : null;
        }
        return (
          <Fragment key={i}>
            <Circle cx={o.cx} cy={o.cy} r={o.r} fill={o.fill} />
            <Path
              d={`M ${o.cx - o.r * 0.42} ${o.cy + o.r * 0.02} L ${o.cx - o.r * 0.1} ${o.cy + o.r * 0.36} L ${o.cx + o.r * 0.46} ${o.cy - o.r * 0.3}`}
              stroke={o.stroke}
              strokeWidth={Math.max(2, o.r / 4)}
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />
          </Fragment>
        );
      })}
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
    gap: 12,
    padding: 16,
    paddingTop: 18,
    borderTopWidth: 6,
    borderTopColor: t.btnPrimary,
    borderRadius: r.card,
    backgroundColor: t.cardBg,
  },
  brandRow: { minHeight: 40, justifyContent: 'center' },
  brand: { fontFamily: fontFamily.bold, fontSize: 22, letterSpacing: 0.4, color: t.ink900 },
  top: { gap: 8 },
  photo: { width: '100%', height: 220, backgroundColor: t.cardBg },
  // Ruling 467: on a wide window the photo is held to 480 pt, centred
  photoWide: { maxWidth: 480, alignSelf: 'center' },
  name: { fontFamily: fontFamily.semibold, fontSize: 16, lineHeight: 22, color: t.ink900 },
  heading: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.ink600 },
  row: {
    gap: 8,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: t.line200,
    backgroundColor: t.cardBg,
  },
  rowPlain: { flexDirection: 'row', alignItems: 'flex-start' },
  rowEmi: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  lead: { fontFamily: fontFamily.semibold, fontSize: 13, color: t.ink600 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    height: 40,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: t.line200,
    backgroundColor: '#ffffff',
  },
  chipText: { fontFamily: fontFamily.semibold, fontSize: 13, color: t.ink900 },
  one: { alignItems: 'flex-start', gap: 2 },
  amount: { fontFamily: fontFamily.bold, fontSize: 26, lineHeight: 32, color: t.ink900 },
  amountSub: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink600 },
  sub: { fontFamily: fontFamily.regular, fontSize: 13, color: t.ink600 },
  till: { fontFamily: fontFamily.bold, fontSize: 12, color: t.ink600 },
  slabHead: { flexDirection: 'row', justifyContent: 'space-between', paddingBottom: 4 },
  slabHeadText: { fontFamily: fontFamily.bold, fontSize: 12, letterSpacing: 0.4, color: t.ink600 },
  slab: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 9,
    borderTopWidth: 1,
    borderTopColor: t.line200,
  },
  slabOn: {
    paddingHorizontal: 8,
    borderRadius: 8,
    borderTopColor: 'transparent',
    backgroundColor: t.noteBg,
  },
  slabBill: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
  slabAmount: { fontFamily: fontFamily.bold, fontSize: 20, color: t.ink900 },
  tag: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 999,
    backgroundColor: t.btnPrimary,
  },
  tagText: { fontFamily: fontFamily.bold, fontSize: 12, color: t.btnText },
  emiBadge: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 20,
    backgroundColor: t.btnPrimary,
  },
  emiBadgeText: { fontFamily: fontFamily.bold, fontSize: 12, color: t.btnText },
  emiBody: { flex: 1, gap: 6 },
  emiTitle: { fontFamily: fontFamily.bold, fontSize: 18, color: t.ink900 },
  emiMonths: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.ink600 },
  dot: {
    width: 22,
    height: 22,
    marginTop: 1,
    marginRight: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 11,
    backgroundColor: t.btnBuy,
  },
  benefitText: {
    flex: 1,
    fontFamily: fontFamily.regular,
    fontSize: 15,
    lineHeight: 22,
    color: t.ink900,
  },
  // owner 28-11 ("the color???"): the price on white with a hairline above, no tinted box
  priceBlock: {
    gap: 2,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: t.line200,
  },
  priceLabel2: { fontFamily: fontFamily.medium, fontSize: 14, color: t.ink600 },
  priceAmount: { fontFamily: fontFamily.bold, fontSize: 28, lineHeight: 34, color: t.ink900 },
  valid: { fontFamily: fontFamily.bold, fontSize: 15, color: t.ink900 },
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
  // owner 12-12-2026: no grey press tint
  btnOn: {},
  btnMain: { borderColor: t.btnPrimary, backgroundColor: t.btnPrimary },
  btnMainOn: { borderColor: t.btnPrimaryPressed, backgroundColor: t.btnPrimaryPressed },
  btnText: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.btnText },
  // The image card is laid out off screen (full size) only while it is being shared.
  offscreen: { position: 'absolute', left: -CARD_W * 2, top: 0, width: CARD_W },
});

import { brandKit } from './brand-kit.js';
import { bankLogo, upiLogo } from './bank-match.js';
import { EXPLAIN_STRINGS, type ExplainBenefit, type ExplainView } from './offer-explainer.js';

/*
 * The "Explain to customer" image card, as a list of drawing steps (rectangles, text, pictures)
 * laid out once here for the web (canvas) and the phone (SVG), so both give the same picture:
 * the brand's logo, the product photo on white, one row per offer with the bank logos as chips,
 * the cashback slabs as a small table, the dealer's price as a block. The wording is the view's
 * (explainOffers): nothing is added here that the view does not say.
 */

export const CARD_W = 1080;
const PAD = 56;
const INNER = CARD_W - PAD * 2;

export interface CardPalette {
  bg: string;
  band: string;
  text: string;
  muted: string;
  border: string;
  rowBg: string;
  gold: string;
  goldSoft: string;
  goldText: string;
  green: string;
  onGreen: string;
}

export type CardOp =
  | {
      t: 'rect';
      x: number;
      y: number;
      w: number;
      h: number;
      r: number;
      fill: string | null;
      stroke: string | null;
    }
  | {
      t: 'text';
      x: number;
      /** The text's baseline. */
      y: number;
      size: number;
      weight: number;
      fill: string;
      text: string;
      anchor: 'start' | 'middle' | 'end';
    }
  | {
      t: 'image';
      x: number;
      y: number;
      w: number;
      h: number;
      slot: 'photo' | 'brand' | 'bank';
      href: string | null;
      alt: string;
    }
  | { t: 'check'; cx: number; cy: number; r: number; fill: string; stroke: string };

export interface CardOptions {
  /** Text width in px at a size and weight (the canvas's measure, or an estimate on the phone). */
  measure: (text: string, size: number, weight: number) => number;
  palette: CardPalette;
  /** The product photo's width / height; null when there is none (or it did not load). */
  photoAspect: number | null;
  /** The brand logo's width / height; null: the brand's name is drawn as text. */
  brandAspect: number | null;
}

const cap = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);

const wrapBy = (
  text: string,
  max: number,
  size: number,
  weight: number,
  measure: CardOptions['measure'],
): string[] => {
  const out: string[] = [];
  let cur = '';
  for (const w of text.split(/\s+/).filter((x) => x !== '')) {
    const next = cur === '' ? w : `${cur} ${w}`;
    if (cur !== '' && measure(next, size, weight) > max) {
      out.push(cur);
      cur = w;
    } else cur = next;
  }
  if (cur !== '') out.push(cur);
  return out;
};

/** The card's steps and its height. */
export function layoutExplainCard(
  v: ExplainView,
  o: CardOptions,
): { ops: CardOp[]; height: number } {
  const s = EXPLAIN_STRINGS[v.lang];
  const P = o.palette;
  const ops: CardOp[] = [];
  const text = (
    x: number,
    top: number,
    size: number,
    weight: number,
    fill: string,
    t: string,
    anchor: 'start' | 'middle' | 'end' = 'start',
  ) =>
    ops.push({
      t: 'text',
      x,
      y: Math.round(top + size * 0.82),
      size,
      weight,
      fill,
      text: t,
      anchor,
    });
  const paragraph = (
    x: number,
    top: number,
    max: number,
    size: number,
    weight: number,
    fill: string,
    t: string,
  ): number => {
    const lh = Math.round(size * 1.3);
    const lines = wrapBy(t, max, size, weight, o.measure);
    lines.forEach((l, i) => text(x, top + i * lh, size, weight, fill, l));
    return lines.length * lh;
  };

  // owner 28-11 ("looks pretty bland"): a header in the brand's own colour, its logo on a white
  // chip and its second colour as a stripe; a brand without a kit keeps the thin yellow band
  const kit = v.brandSlug ? brandKit(v.brandSlug) : null;
  let y: number;
  if (kit) {
    const HEAD = 168;
    ops.push({ t: 'rect', x: 0, y: 0, w: CARD_W, h: HEAD, r: 0, fill: kit.color, stroke: null });
    ops.push({ t: 'rect', x: 0, y: HEAD, w: CARD_W, h: 10, r: 0, fill: kit.accent, stroke: null });
    const chipH = 96;
    const chipY = Math.round((HEAD - chipH) / 2);
    if (o.brandAspect !== null) {
      const lh = 56;
      const lw = Math.min(280, Math.round(lh * o.brandAspect));
      const lh2 = Math.round(lw / o.brandAspect);
      ops.push({
        t: 'rect',
        x: PAD,
        y: chipY,
        w: lw + 56,
        h: chipH,
        r: 18,
        fill: '#ffffff',
        stroke: null,
      });
      ops.push({
        t: 'image',
        x: PAD + 28,
        y: chipY + Math.round((chipH - lh2) / 2),
        w: lw,
        h: lh2,
        slot: 'brand',
        href: null,
        alt: v.brand,
      });
    } else {
      const w = Math.round(o.measure(v.brand, 40, 700)) + 56;
      ops.push({ t: 'rect', x: PAD, y: chipY, w, h: chipH, r: 18, fill: '#ffffff', stroke: null });
      text(PAD + 28, chipY + (chipH - 40) / 2, 40, 700, kit.color, v.brand);
    }
    y = HEAD + 10 + 44;
  } else {
    ops.push({ t: 'rect', x: 0, y: 0, w: CARD_W, h: 12, r: 0, fill: P.band, stroke: null });
    y = 12 + 44;
    // the brand: its logo, else its name
    if (o.brandAspect !== null) {
      const h = 60;
      const w = Math.min(300, Math.round(h * o.brandAspect));
      ops.push({
        t: 'image',
        x: PAD,
        y,
        w,
        h: Math.round(w / o.brandAspect),
        slot: 'brand',
        href: null,
        alt: v.brand,
      });
      y += h + 28;
    } else {
      text(PAD, y, 42, 700, P.text, v.brand);
      y += 42 + 24;
    }
  }

  // the product: a big photo on white, its name in a calm weight
  if (v.product) {
    if (o.photoAspect !== null) {
      const boxH = 420;
      ops.push({
        t: 'image',
        x: PAD,
        y,
        w: INNER,
        h: boxH,
        slot: 'photo',
        href: null,
        alt: v.product.name,
      });
      y += boxH + 12;
    }
    y += paragraph(PAD, y, INNER, 32, 600, P.text, v.product.name) + 10;
  } else {
    y += paragraph(PAD, y, INNER, 42, 700, P.text, v.heading) + 12;
  }
  if (v.product) {
    text(PAD, y, 28, 600, P.muted, v.heading);
    y += 28 + 22;
  } else y += 8;

  const chipRow = (x0: number, top: number, banks: readonly string[], upi: boolean): number => {
    const H = 64;
    const GAP = 12;
    let x = x0;
    let line = 0;
    const place = (w: number, draw: (cx: number, cy: number) => void) => {
      if (x > x0 && x + w > PAD + INNER - 28) {
        x = x0;
        line += 1;
      }
      const cy = top + line * (H + GAP);
      ops.push({ t: 'rect', x, y: cy, w, h: H, r: 14, fill: '#ffffff', stroke: P.border });
      draw(x, cy);
      x += w + GAP;
    };
    const names: { name: string; logo: ReturnType<typeof bankLogo> }[] = upi
      ? [{ name: s.upiName, logo: upiLogo() }]
      : banks.map((b) => ({ name: b, logo: bankLogo(b) }));
    for (const b of names) {
      if (b.logo) {
        const lh = 38;
        const lw = Math.min(190, Math.round(lh * b.logo.aspect));
        const h2 = Math.round(lw / b.logo.aspect);
        place(lw + 32, (cx, cy) =>
          ops.push({
            t: 'image',
            x: cx + 16,
            y: cy + (H - h2) / 2,
            w: lw,
            h: h2,
            slot: 'bank',
            href: b.logo!.uri,
            alt: b.name,
          }),
        );
      } else {
        const w = Math.round(o.measure(b.name, 26, 600)) + 32;
        place(w, (cx, cy) => text(cx + 16, cy + (H - 26) / 2 - 2, 26, 600, P.text, b.name));
      }
    }
    return (line + 1) * (H + GAP) - GAP;
  };

  const row = (b: ExplainBenefit) => {
    const top = y;
    const x0 = PAD + 28;
    const inner = INNER - 56;
    const start = ops.length;
    let cy = top + 26;
    const pt = b.parts;
    if (pt === null) {
      ops.push({ t: 'check', cx: x0 + 16, cy: cy + 18, r: 16, fill: P.green, stroke: P.onGreen });
      cy += paragraph(x0 + 48, cy, inner - 48, 30, 500, P.text, b.text) + 4;
    } else if (b.kind === 'emi') {
      ops.push({ t: 'rect', x: x0, y: cy, w: 64, h: 64, r: 32, fill: P.gold, stroke: null });
      text(x0 + 32, cy + 20, 22, 700, P.goldText, 'EMI', 'middle');
      const x1 = x0 + 84;
      let ty = cy + 2;
      text(x1, ty, 34, 700, P.text, pt.lead);
      ty += 44;
      if (pt.months) {
        text(x1, ty, 28, 600, P.muted, pt.months);
        ty += 40;
      }
      if (pt.banks.length > 0) ty += chipRow(x1, ty + 4, pt.banks, false) + 14;
      else if (pt.on) ty += paragraph(x1, ty, inner - 84, 26, 500, P.muted, pt.on) + 6;
      if (pt.till) ty += paragraph(x1, ty + 2, inner - 84, 24, 700, P.muted, cap(pt.till)) + 4;
      cy = Math.max(cy + 64, ty) + 4;
    } else {
      text(x0, cy, 26, 600, P.muted, pt.lead);
      cy += 26 + 14;
      if (pt.upi || pt.banks.length > 0) cy += chipRow(x0, cy, pt.banks, pt.upi) + 22;
      const multi = pt.slabs.length > 1;
      if (multi) {
        text(x0, cy, 22, 700, P.muted, s.billFrom.toUpperCase());
        text(x0 + inner, cy, 22, 700, P.muted, s.cashbackHead.toUpperCase(), 'end');
        cy += 22 + 10;
        for (const sl of pt.slabs) {
          const rh = 76;
          if (sl.applies)
            ops.push({
              t: 'rect',
              x: x0 - 12,
              y: cy,
              w: inner + 24,
              h: rh,
              r: 14,
              fill: P.goldSoft,
              stroke: P.gold,
            });
          else
            ops.push({
              t: 'rect',
              x: x0,
              y: cy + rh - 1,
              w: inner,
              h: 1,
              r: 0,
              fill: P.border,
              stroke: null,
            });
          text(x0, cy + (rh - 34) / 2 - 2, 34, 600, P.text, sl.bill ?? '');
          if (sl.applies) {
            const label = s.appliesAtPrice;
            const w = Math.round(o.measure(label, 22, 700)) + 56;
            const px = x0 + 230;
            ops.push({ t: 'rect', x: px, y: cy + 16, w, h: 44, r: 22, fill: P.gold, stroke: null });
            ops.push({
              t: 'check',
              cx: px + 24,
              cy: cy + 38,
              r: 11,
              fill: P.goldText,
              stroke: P.gold,
            });
            text(px + 42, cy + 38 - 9, 22, 700, P.goldText, label);
          }
          text(x0 + inner, cy + (rh - 46) / 2 - 4, 46, 700, P.text, sl.cashback, 'end');
          cy += rh;
        }
      } else if (pt.slabs[0]) {
        const sl = pt.slabs[0];
        const amount = sl.cashback;
        text(x0, cy, 52, 700, P.text, amount);
        const w = Math.round(o.measure(amount, 52, 700));
        text(x0 + w + 12, cy + 18, 30, 600, P.muted, s.cashbackHead.toLowerCase());
        cy += 52 + 8;
        if (sl.bill) {
          text(x0, cy, 28, 600, P.muted, s.onBillsFrom(sl.bill));
          cy += 28 + 8;
        }
        if (sl.applies) {
          const label = s.appliesAtPrice;
          const pw = Math.round(o.measure(label, 22, 700)) + 56;
          ops.push({
            t: 'rect',
            x: x0,
            y: cy + 4,
            w: pw,
            h: 44,
            r: 22,
            fill: P.gold,
            stroke: null,
          });
          ops.push({
            t: 'check',
            cx: x0 + 24,
            cy: cy + 26,
            r: 11,
            fill: P.goldText,
            stroke: P.gold,
          });
          text(x0 + 42, cy + 26 - 9, 22, 700, P.goldText, label);
          cy += 56;
        }
      }
      if (pt.note) cy += paragraph(x0, cy + 6, inner, 24, 500, P.muted, pt.note) + 10;
      if (pt.till) {
        text(x0, cy + 6, 24, 700, P.muted, cap(pt.till));
        cy += 24 + 10;
      }
    }
    const h = cy - top + 18;
    ops.splice(start, 0, {
      t: 'rect',
      x: PAD,
      y: top,
      w: INNER,
      h,
      r: 22,
      fill: P.rowBg,
      stroke: P.border,
    });
    y = top + h + 18;
  };
  for (const b of v.benefits) row(b);

  if (v.priceBlock) {
    // owner 28-11 ("the color???"): on white with a hairline above, no tinted box
    ops.push({ t: 'rect', x: PAD, y, w: INNER, h: 2, r: 0, fill: P.border, stroke: null });
    text(PAD, y + 22, 26, 500, P.muted, v.priceBlock.label);
    text(PAD, y + 58, 60, 700, P.text, v.priceBlock.amount);
    y += 130 + 24;
  }
  if (v.valid) {
    text(PAD, y, 30, 700, P.text, v.valid);
    y += 30 + 14;
  }
  y += paragraph(PAD, y, INNER, 24, 400, P.muted, v.terms) + 18;
  if (v.askAt) {
    ops.push({ t: 'rect', x: PAD, y, w: INNER, h: 1, r: 0, fill: P.border, stroke: null });
    y += 22;
    text(PAD, y, 34, 700, P.text, v.askAt);
    y += 34;
  }
  return { ops, height: y + PAD };
}

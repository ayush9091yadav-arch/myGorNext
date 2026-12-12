import { TEXT_CAP } from '../ui/ds';
import { MOTION } from '../ui/motion';
import { PressScale } from '../ui/PressScale';
import { createContext, useContext, type ReactNode } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { backIcon, backWords, isAndroid } from '../ui/platform';
import { Pressable } from '../ui/Press';
import { Band } from '../ui/Bleed';
import {
  AGEING_KEYS,
  AGEING_LABEL,
  formatDmy,
  formatDrCr,
  shortInr,
  toPaise,
  type Ageing,
  type AgeingKey,
  type Badge,
  peekCardWidth,
} from '@mygronext/shared';
import { cardGap, cardShadow, fontFamily, home, r, t, TARGET } from '../theme';
import { ErrorState } from '../ui/EmptyState';
import { card, cardPad, sp, type, pressedFx } from '../ui/ds';
import { Icon } from './icons';
import type { AccountQuery } from './useAccountQuery';
import { useCallUrl } from '../contact';
import { usePaneContentWidth } from '../ui/PaneWidth';
import { layoutClass } from '../ui/layout';
import type { ViewStyle } from 'react-native';

/**
 * A white sheet (t.cardBg) on the grey-white page, parted by a t.cardGap band (Ruling 410,
 * amends 387), a hairline under it. `dense` (Ruling 348):
 * the account pages' tighter sheet.
 */
/**
 * Ruling 511: extra side padding every Sheet below adds (the product page centres its column on a
 * Fold while the white bands still reach the edges). 0 elsewhere.
 */
export const SheetPadContext = createContext(0);

/** The context's value; tests expand components outside a render, where there is none (0). */
export function useSheetPad(): number {
  try {
    return useContext(SheetPadContext);
  } catch {
    return 0;
  }
}

/**
 * The product page keeps one white body with grey separators (Ruling 410): inside this context a
 * Sheet is an edge-to-edge white band again, not a card.
 */
export const FlatSheetContext = createContext(false);

function useFlatSheet(): boolean {
  try {
    return useContext(FlatSheetContext);
  } catch {
    return false;
  }
}

/**
 * Home rows (owner 11-12-2026, "the row is overflowing"): every sideways row on Home runs inside
 * its white card, from the card's inner inset to the card's own edge (the card clips it), with
 * whole cards and a clean ~24 pt peek of the next one. `phone` whole cards on a phone; a wide
 * window shows `wide` (medium) or `wide + 1` (expanded). `scroll` goes on the ScrollView, `content`
 * on its content container, `width` is each card's.
 */
export function useCardRow(
  phone: number,
  wide = phone + 1,
  /**
   * 'half' (Android review 11-12-2026, Home's product rows): the next card shows by half a card
   * (about 2.5 across a phone) instead of a 24 pt peek, so the cards are smaller.
   */
  peekMode?: 'half',
): { width: number; scroll: ViewStyle; content: ViewStyle; peek: number } {
  const cw = usePaneContentWidth();
  const pad = useSheetPad();
  const flat = useFlatSheet();
  const inset = flat ? 16 : pad > 0 ? 16 + pad : sp.gutter;
  const row = flat ? cw : cw - 2 * sp.page;
  const c = layoutClass(cw);
  const full = c === 'compact' ? phone : c === 'medium' ? wide : wide + 1;
  const gap = 10;
  const width =
    peekMode === 'half'
      ? Math.max(112, Math.floor((row - inset - gap * full) / (full + 0.5)))
      : peekCardWidth(row, full, { inset, gap, peek: 24 });
  return {
    width,
    peek: peekMode === 'half' ? Math.round(width / 2) : 24,
    scroll: { marginHorizontal: -inset },
    content: { gap, paddingHorizontal: inset },
  };
}

export function Sheet({
  children,
  label,
  dense,
}: {
  children: ReactNode;
  label?: string;
  dense?: boolean;
}) {
  const pad = useSheetPad();
  const flat = useFlatSheet();
  return (
    <Band
      style={[
        s.sheet,
        flat && s.sheetFlat,
        dense && s.sheetDense,
        pad > 0 && { paddingHorizontal: 16 + pad },
      ]}
      accessibilityLabel={label}
    >
      {children}
    </Band>
  );
}

/**
 * Deep review F9: one slice of a dense `Sheet` for a virtualised list, where the sheet cannot
 * wrap its rows: every slice has the card's white and sides; the first adds its top and top
 * corners, the last its foot, foot corners and shadow. Together they look like one `Sheet dense`.
 */
export function SheetPart({
  children,
  first = false,
  last = false,
  roomy = false,
}: {
  children?: ReactNode;
  first?: boolean;
  last?: boolean;
  /** A plain (not dense) Sheet's top and foot. */
  roomy?: boolean;
}) {
  const pad = useSheetPad();
  // a card's slice is not a band: it stays inside the safe area, like the card (ui/Bleed.tsx)
  return (
    <View
      style={[
        s.sheetPart,
        first && s.sheetPartFirst,
        last && s.sheetPartLast,
        roomy && first && s.sheetPartRoomyFirst,
        roomy && last && s.sheetPartRoomyLast,
        pad > 0 && { paddingHorizontal: 16 + pad },
      ]}
    >
      {children}
    </View>
  );
}

/**
 * F9: the spacing of a page drawn as a virtualised list. The list's cells cannot share the page's
 * `gap` (it would part every row of a sheet), so the head and the foot carry it themselves.
 */
export const listPage = StyleSheet.create({
  body: { paddingBottom: 16 },
  head: { gap: cardGap },
  headGap: { paddingBottom: cardGap },
  foot: { gap: cardGap, paddingTop: cardGap },
});

/**
 * An account page's head (Ruling 348): the back arrow to the You page (a 44pt target) and the
 * title on one compact row, an optional line under it.
 */
export function PageHead({
  title,
  sub,
  onBack,
  backLabel = 'You',
  children,
}: {
  title: string;
  sub?: string;
  onBack?: () => void;
  backLabel?: string;
  children?: ReactNode;
}) {
  // native feel (owner 11-12-2026): Android's top app bar (an arrow, the title beside it, 56 dp);
  // iOS's navigation bar ("‹ You" at the left, the title centred)
  const android = isAndroid();
  return (
    <Band style={s.pageHead}>
      <View style={[s.pageRow, android ? s.pageRowAndroid : onBack && s.pageRowIos]}>
        {onBack && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Back to ${backLabel}`}
            onPress={onBack}
            style={({ pressed }) => [s.pageBack, !android && s.pageBackIos, pressed && pressedFx]}
            hitSlop={4}
          >
            <Icon name={backIcon()} size={android ? 24 : 22} color={t.ink900} />
            {!android && (
              <Text style={s.pageBackText} numberOfLines={1}>
                {backWords(backLabel)}
              </Text>
            )}
          </Pressable>
        )}
        <Text
          style={[s.pageTitle, !android && onBack && s.pageTitleIos]}
          accessibilityRole="header"
          numberOfLines={1}
        >
          {title}
        </Text>
      </View>
      {sub !== undefined && (
        <Text style={[s.pageSub, onBack && android && s.pageSubIn]}>{sub}</Text>
      )}
      {children}
    </Band>
  );
}

/** C7: a section title with an optional "See all" on the right. */
export function SectionHeader({
  title,
  link,
  onLink,
  accent,
  quiet = false,
}: {
  title: string;
  link?: string;
  onLink?: () => void;
  /** Ruling 428: Home's section headers carry a 4 x 20 accent bar before the title. */
  accent?: boolean;
  /**
   * Ruling 452: a list screen's quieter header (You, Orders): 17 pt semibold, the link in the
   * link colour instead of amber.
   */
  quiet?: boolean;
}) {
  return (
    <View style={s.secHead}>
      <View style={s.secLead}>
        {/* owner 27-11 (Amazon): no accent bar; `accent` marks a Home section's header */}
        <Text
          maxFontSizeMultiplier={TEXT_CAP.ui}
          style={[s.secTitle, accent && s.secTitleHome, quiet && s.secTitleQuiet]}
          accessibilityRole="header"
        >
          {title}
        </Text>
      </View>
      {link && onLink && (
        <Pressable
          accessibilityRole="link"
          onPress={onLink}
          style={({ pressed }) => [s.seeAll, pressed && pressedFx]}
          hitSlop={6}
        >
          <Text maxFontSizeMultiplier={TEXT_CAP.ui} style={[s.seeAllText, quiet && s.seeAllQuiet]}>
            {link}
          </Text>
          <Icon name="chevron" size={16} color={quiet ? t.link : t.ink900} />
        </Pressable>
      )}
    </View>
  );
}

/** C11: IN / CN / GR / RCT / JE. */
export function TypeChip({ code }: { code: string | null }) {
  if (!code) return null;
  const credit = code === 'RCT' || code === 'CN' || code === 'GR';
  return (
    <View style={[s.tchip, credit && s.tchipCredit]}>
      <Text style={[s.tchipText, credit && s.green]}>{code}</Text>
    </View>
  );
}

const BADGE: Record<Badge['tone'], { bg: string; fg: string }> = {
  overdue: { bg: t.red700, fg: '#FFFFFF' },
  soon: { bg: t.amber100, fg: t.amber800 },
  paid: { bg: t.green50, fg: t.green700 },
  credit: { bg: t.green50, fg: t.green700 },
  part: { bg: t.tile, fg: t.ink700 },
  neutral: { bg: t.tile, fg: t.ink700 },
};

/** C10: the words always show (never colour alone). */
export function StatusBadge({ badge, soft }: { badge: Badge; soft?: boolean }) {
  // Ruling 428: on Home's open bills an overdue chip is tinted, not a red slab
  const c =
    soft && badge.tone === 'overdue' ? { bg: home.badTint, fg: home.bad } : BADGE[badge.tone];
  return (
    <View style={[s.badge, { backgroundColor: c.bg }]}>
      <Text style={[s.badgeText, { color: c.fg }]}>{badge.text}</Text>
    </View>
  );
}

const AGE_COLOUR: Record<AgeingKey, string> = {
  notDue: t.gold400,
  d1to30: t.amber500,
  d31to60: t.age2,
  d61to90: t.age3,
  d90plus: t.red700,
};

/** C5: the ageing of what is owed; every bucket labelled with its amount. */
export function AgeingBar({ ageing }: { ageing: Ageing }) {
  const total = toPaise(ageing.total);
  if (total <= 0n) return null;
  const parts = AGEING_KEYS.map((k) => ({ k, p: toPaise(ageing[k]) })).filter((x) => x.p > 0n);
  return (
    <View accessibilityLabel="Ageing of what is owed" style={s.ageing}>
      <View style={s.ageBar}>
        {parts.map(({ k, p }) => (
          <View
            key={k}
            style={[
              s.ageSeg,
              { flexGrow: Number((p * 1000n) / total) || 1, backgroundColor: AGE_COLOUR[k] },
            ]}
          />
        ))}
      </View>
      <View style={s.ageLegend}>
        {AGEING_KEYS.map((k) => (
          <View key={k} style={s.ageItem}>
            <View style={s.ageLabelRow}>
              <View style={[s.ageDot, { backgroundColor: AGE_COLOUR[k] }]} />
              <Text style={s.ageLabel}>{AGEING_LABEL[k]}</Text>
            </View>
            <Text style={[s.ageValue, toPaise(ageing[k]) === 0n && s.muted]}>
              {shortInr(ageing[k])}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

/** "₹26,67,706" with small paise and Dr/Cr: a money band's lead figure. */
export function BigAmount({ value }: { value: string }) {
  const text = formatDrCr(value);
  const m = /^(₹[\d,]+)(\.\d{2})( (?:Dr|Cr))?$/.exec(text);
  if (!m) return <Text style={s.bigFig}>{text}</Text>;
  return (
    <Text style={s.bigFig} accessibilityLabel={text}>
      {m[1]}
      <Text style={s.bigPaise}>{m[2]}</Text>
      {m[3] && <Text style={s.bigDrCr}>{m[3]}</Text>}
    </Text>
  );
}

/** C16: a call, never WhatsApp. */
export function HelpCard({
  lead = 'Need help?',
  text = 'Call GroNext',
}: {
  lead?: string;
  text?: string;
}) {
  const callUrl = useCallUrl();
  if (!callUrl) return null;
  return (
    <PressScale
      scale={MOTION.cardScale}
      accessibilityRole="link"
      accessibilityLabel={`${lead} ${text}`}
      onPress={() => void Linking.openURL(callUrl)}
      style={s.help}
    >
      <View style={s.helpIc}>
        <Icon name="phone" size={22} color={t.ink700} />
      </View>
      <Text style={s.helpText}>
        <Text style={s.bold}>{lead}</Text> {text}
      </Text>
      <Icon name="chevron" size={20} color={t.ink700} />
    </PressScale>
  );
}

const HOUR_MS = 60 * 60_000;
const IST_MS = 330 * 60_000;
/** India time of an ISO instant: "20-11-2026", "14:05". */
export function istParts(iso: string): { date: string; time: string } {
  const d = new Date(new Date(iso).getTime() + IST_MS).toISOString();
  return { date: formatDmy(d.slice(0, 10)), time: d.slice(11, 16) };
}

/**
 * A quiet "Updated dd-mm-yyyy, hh:mm" line when the figures are over an hour old (C20). Owner
 * 11-12-2026 ("No need to show this"): the tinted "These figures were last updated … may not
 * include today's latest entries." box is gone; only the grey line stays.
 */
export function AsOf({ asOf }: { asOf: string }) {
  const { date, time } = istParts(asOf);
  const old = Date.now() - new Date(asOf).getTime() > HOUR_MS;
  if (!old) return null;
  return (
    <View style={s.asof}>
      <Text style={s.asofLine}>
        Updated {date}, {time}
      </Text>
    </View>
  );
}

/** Ruling 218: the stale words, with when the figures were last updated when the server says. */
export function staleText(asOf: string | undefined): string {
  if (!asOf) return 'Your account figures are being refreshed.';
  const { date, time } = istParts(asOf);
  return `Your account figures are being refreshed. They were last updated ${date} ${time}.`;
}

/** Loading, not yet synced, stale (no figures) or failed: what shows instead of figures. */
export function Notice({ q, loading }: { q: AccountQuery<unknown>; loading?: ReactNode }) {
  switch (q.state) {
    case 'ok':
    case 'off':
      return null;
    case 'loading':
      // Ruling 406: the screen's skeleton on a first load, when it has one.
      return loading ?? <Text style={s.notice}>Loading your account figures…</Text>;
    case 'not_synced':
      return <Text style={s.notice}>Your account is being set up. Please check back soon.</Text>;
    case 'stale':
      return <Text style={s.notice}>{staleText(q.asOf)}</Text>;
    case 'not_found':
    case 'error':
      // review P1 point 64: the error block (busy says busy, never "check your connection")
      return <ErrorState what="Your account figures" code={q.code} onRetry={q.retry} />;
  }
}

/** C13: a filter chip; pressed = black fill. */
export function Chip({
  label,
  count,
  on,
  onPress,
}: {
  label: string;
  count?: number | null;
  on: boolean;
  onPress: () => void;
}) {
  return (
    <PressScale
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      accessibilityLabel={count == null ? label : `${label}, ${count}`}
      onPress={onPress}
      style={[s.chip, on && s.chipOn]}
    >
      <Text maxFontSizeMultiplier={TEXT_CAP.ui} style={[s.chipText, on && s.chipTextOn]}>
        {label}
      </Text>
      {count != null && (
        <Text maxFontSizeMultiplier={TEXT_CAP.ui} style={[s.chipN, on && s.chipNOn]}>
          {count}
        </Text>
      )}
    </PressScale>
  );
}

/** C18: the one amber action on a screen. */
export function Pill({
  label,
  onPress,
  busy,
}: {
  label: string;
  onPress: () => void;
  busy?: boolean;
}) {
  return (
    <PressScale
      accessibilityRole="button"
      accessibilityState={{ busy: !!busy, disabled: !!busy }}
      disabled={busy}
      onPress={onPress}
      style={s.pill}
    >
      <Text maxFontSizeMultiplier={TEXT_CAP.ui} style={s.pillText}>
        {busy ? 'Please wait…' : label}
      </Text>
    </PressScale>
  );
}

/** A group heading in a list: name, dashed rule, count and total. */
export function GroupHead({ name, meta }: { name: string; meta: string }) {
  return (
    <View style={s.grp} accessibilityRole="header">
      <Text style={s.grpName}>{name}</Text>
      <View style={s.grpRule} />
      <Text style={s.grpMeta}>{meta}</Text>
    </View>
  );
}

export const s = StyleSheet.create({
  // Ruling 410: white sheets on the grey-white page, with a hairline too.
  // redesign 09-12: a section is a white card on the grey page (ui/ds.ts), not an edge-to-edge band
  sheet: { ...card, ...cardPad },
  sheetFlat: {
    marginHorizontal: 0,
    paddingHorizontal: 16,
    borderRadius: 0,
    borderBottomWidth: 1,
    borderBottomColor: t.line300,
    shadowOpacity: 0,
    elevation: 0,
  },
  sheetDense: { paddingTop: 10, paddingBottom: 10 },
  // the page head stays edge to edge: it is the page's bar, with one hairline under it
  pageHead: {
    backgroundColor: t.surface,
    paddingHorizontal: 8,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: t.line300,
  },
  // F9 slices of the card: the sides on every slice, the top corners on the first, the foot
  // corners and the card's shadow on the last (a shadow per slice would draw a line on each row)
  sheetPart: { marginHorizontal: sp.page, paddingHorizontal: sp.gutter, backgroundColor: t.cardBg },
  sheetPartFirst: {
    paddingTop: 10,
    borderTopLeftRadius: r.card,
    borderTopRightRadius: r.card,
  },
  sheetPartLast: {
    paddingBottom: 10,
    borderBottomLeftRadius: r.card,
    borderBottomRightRadius: r.card,
    ...cardShadow,
  },
  sheetPartRoomyFirst: { paddingTop: sp.lg },
  sheetPartRoomyLast: { paddingBottom: sp.lg },
  pageRow: { flexDirection: 'row', alignItems: 'center', minHeight: TARGET, paddingLeft: 8 },
  pageBack: {
    width: TARGET,
    height: TARGET,
    marginLeft: -8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pageTitle: { flexShrink: 1, ...type.title },
  // Android's top app bar: 56 dp, the arrow in a 48 dp target, the title 16 dp after it
  pageRowAndroid: { minHeight: 56, gap: 8 },
  // iOS's navigation bar: the back at the left, the title centred over the whole bar
  pageRowIos: { justifyContent: 'center', minHeight: 44 },
  pageBackIos: {
    position: 'absolute',
    left: 0,
    zIndex: 1,
    width: 'auto',
    flexDirection: 'row',
    paddingRight: 8,
    gap: 0,
  },
  pageBackText: { fontFamily: fontFamily.regular, fontSize: 17, color: t.ink900, maxWidth: 110 },
  pageTitleIos: { paddingHorizontal: 100, textAlign: 'center', fontSize: 17, lineHeight: 22 },
  pageSub: {
    paddingLeft: 8,
    fontFamily: fontFamily.regular,
    fontSize: 14,
    lineHeight: 19,
    color: t.ink600,
  },
  pageSubIn: { paddingLeft: 44 },
  secHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 32,
    marginBottom: 10,
  },
  secTitle: { ...type.section, color: t.btnText },
  // owner 11-12-2026: Home's section titles a step smaller and lighter (with the small text link)
  secTitleHome: { fontFamily: fontFamily.semibold, fontSize: 17, lineHeight: 22 },
  secTitleQuiet: { fontFamily: fontFamily.bold, fontSize: 16, lineHeight: 21 },
  secLead: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 },
  seeAll: { flexDirection: 'row', alignItems: 'center', minHeight: TARGET },
  // Home preview (owner 11-12-2026): links on Home are dark, not teal
  seeAllText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.ink900 },
  seeAllQuiet: { fontFamily: fontFamily.medium, color: t.link },
  tchip: {
    minWidth: 30,
    height: 20,
    paddingHorizontal: 5,
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: r.badge,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.surface,
  },
  tchipCredit: { borderColor: '#B9D8C6' },
  // review P1 point 11: document chips 12 px minimum
  tchipText: { fontFamily: fontFamily.bold, fontSize: 12, letterSpacing: 0.4, color: t.ink700 },
  green: { color: t.green700 },
  badge: {
    alignSelf: 'flex-start',
    height: 22,
    paddingHorizontal: 7,
    borderRadius: r.badge,
    justifyContent: 'center',
  },
  badgeText: { fontFamily: fontFamily.semibold, fontSize: 12 },
  ageing: { marginTop: 10 },
  ageBar: { flexDirection: 'row', gap: 2, height: 12, borderRadius: r.badge, overflow: 'hidden' },
  ageSeg: { flexBasis: 0, minWidth: 6 },
  ageLegend: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 10, rowGap: 6 },
  ageItem: { width: '33.3%' },
  ageLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  ageDot: { width: 8, height: 8, borderRadius: 2 },
  ageLabel: { fontFamily: fontFamily.regular, fontSize: 12, color: t.ink600 },
  ageValue: {
    paddingLeft: 14,
    fontFamily: fontFamily.semibold,
    fontSize: 14,
    color: t.ink900,
  },
  muted: { color: t.ink600, fontFamily: fontFamily.medium },
  bigFig: {
    fontFamily: fontFamily.bold,
    fontSize: 30,
    lineHeight: 38,
    letterSpacing: -0.5,
    color: t.ink900,
    fontVariant: ['tabular-nums'],
  },
  bigPaise: { fontSize: 16 },
  bigDrCr: { fontSize: 18, fontFamily: fontFamily.semibold, color: t.ink700 },
  help: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 60,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: r.card,
    backgroundColor: t.surface,
  },
  // Ruling 452: the phone as a plain line icon, no tinted tile
  helpIc: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  helpText: { flex: 1, fontFamily: fontFamily.regular, fontSize: 15, color: t.ink900 },
  bold: { fontFamily: fontFamily.semibold },
  asof: { paddingHorizontal: 16, paddingVertical: 12 },
  asofLine: { fontFamily: fontFamily.regular, fontSize: 12, color: t.ink600 },
  note: {
    flexDirection: 'row',
    gap: 8,
    padding: 10,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: t.noteEdge,
    borderRadius: r.tile,
    backgroundColor: t.noteBg,
  },
  noteText: { flex: 1, fontFamily: fontFamily.regular, fontSize: 14, color: t.ink900 },
  notice: {
    padding: 16,
    fontFamily: fontFamily.regular,
    fontSize: 15,
    color: t.ink700,
    backgroundColor: t.surface,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: TARGET, // review P0 point 10 (was 36)
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: t.ink500,
    borderRadius: r.pill,
    backgroundColor: t.surface,
  },
  chipOn: { backgroundColor: t.ink900, borderColor: t.ink900 },
  chipText: { fontFamily: fontFamily.medium, fontSize: 14, color: t.ink900 },
  chipTextOn: { color: '#FFFFFF' },
  chipN: { fontFamily: fontFamily.semibold, fontSize: 12, color: t.ink600 },
  chipNOn: { color: t.line300 },
  pill: {
    minHeight: TARGET,
    paddingHorizontal: 22,
    borderRadius: r.pill,
    backgroundColor: t.btnPrimary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillText: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
  grp: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingTop: 10,
    paddingBottom: 4,
  },
  grpName: { flexShrink: 0, fontFamily: fontFamily.bold, fontSize: 14, color: t.ink900 },
  grpRule: {
    flex: 1,
    minWidth: 12,
    borderTopWidth: 1,
    borderStyle: 'dashed',
    borderColor: t.line300,
  },
  grpMeta: {
    flexShrink: 1,
    textAlign: 'right',
    fontFamily: fontFamily.regular,
    // 12 pt keeps a month's count and total on one line beside its name on a 390 pt phone
    fontSize: 12,
    lineHeight: 16,
    color: t.ink600,
  },
});

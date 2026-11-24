import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';
import { brandKit, brandTileLook, groupLook, railLead, tileName } from '@mygronext/shared';
import { Icon } from '../account/icons';
import { fontFamily, home, stage, t } from '../theme';
import { LogoMark, logoSource } from './BrandLogo';
import type { Group } from './model';
import { CATEGORY_GLYPH, Photo } from './ui';

/**
 * Ruling 428 (Fable's "Showroom", Phase 2): Home below the hero. Dark only inside a tile that
 * carries an IT/TV category, a brand or a rail's lead; the rest stays Amazon light. Hook-free.
 */

/** One radial glow (or white highlight) on a tile, as the hero's lit stage. */
function Glow({
  id,
  w,
  h,
  color,
  opacity,
  cx,
  cy,
  r,
}: {
  id: string;
  w: number;
  h: number;
  color: string;
  opacity: number;
  cx: number;
  cy: number;
  r: number;
}) {
  return (
    <Svg width={w} height={h} style={StyleSheet.absoluteFill}>
      <Defs>
        <RadialGradient id={id} cx={cx} cy={cy} r={r} gradientUnits="userSpaceOnUse">
          <Stop offset="0" stopColor={color} stopOpacity={opacity} />
          <Stop offset="1" stopColor={color} stopOpacity="0" />
        </RadialGradient>
      </Defs>
      <Rect width={w} height={h} fill={`url(#${id})`} />
    </Svg>
  );
}

const itemsText = (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`;

/** Shop by category: 3 across; IT and TV dark with a glow, appliances on their family's tint. */
export function HomeCatTiles({
  groups,
  width,
  onOpen,
}: {
  groups: readonly Group[];
  /** The sheet's inner width. */
  width: number;
  onOpen: (g: Group) => void;
}) {
  const gap = 10;
  const w = Math.floor((width - gap * 2) / 3);
  const h = Math.round(w * 1.12);
  return (
    <View style={k.grid}>
      {groups.map((g) => {
        const look = groupLook(g.slug);
        const dark = look.tone === 'dark';
        return (
          <Pressable
            key={g.slug}
            accessibilityRole="link"
            accessibilityLabel={`${g.name}, ${itemsText(g.count)}`}
            onPress={() => onOpen(g)}
            style={[k.cat, { width: w, height: h, backgroundColor: dark ? look.base : look.tint }]}
          >
            <Glow
              id={`cg-${g.slug}`}
              w={w}
              h={h}
              color={dark ? look.glow : stage.ink}
              opacity={dark ? 0.55 : 1}
              cx={w / 2}
              cy={h * 0.4}
              r={w * 0.62}
            />
            <View style={[k.plate, dark && k.plateDark]}>
              <Photo id={g.photo?.id} glyph={CATEGORY_GLYPH[g.category]} style={k.platePhoto} />
            </View>
            <Text style={[k.catName, dark && k.onDark]} numberOfLines={2}>
              {tileName(g.name)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export interface BrandCount {
  slug: string;
  name: string;
  count: number;
}

/** Shop by brand: dark tiles, the logo on a white chip, the brand's glow on the right. */
export function BrandRail({
  brands,
  onOpen,
}: {
  brands: readonly BrandCount[];
  onOpen: (slug: string) => void;
}) {
  const w = 140;
  const h = 88;
  return (
    <View style={k.brandRow}>
      {brands.map((b) => {
        const look = brandTileLook(b.slug);
        const kit = brandKit(b.slug);
        const logo = kit ? logoSource(kit.key) : null;
        return (
          <Pressable
            key={b.slug}
            accessibilityRole="link"
            accessibilityLabel={`${b.name}, ${b.count} ${b.count === 1 ? 'product' : 'products'}`}
            onPress={() => onOpen(b.slug)}
            style={[k.brand, { width: w, height: h, backgroundColor: look.base }]}
          >
            <Glow
              id={`bg-${b.slug}`}
              w={w}
              h={h}
              color={look.glow}
              opacity={0.6}
              cx={w}
              cy={h * 0.6}
              r={w * 0.7}
            />
            {/* every tile the same: one chip size, the name under it (BPL and BPL SDA) */}
            <View style={k.chip}>
              {logo !== null && kit !== null && kit.logo !== null ? (
                <LogoMark
                  uri={logo}
                  aspect={kit.logo}
                  weight={kit.weight}
                  box={{ w: 80, h: 24 }}
                  name={kit.name}
                  fill={0.62}
                />
              ) : (
                <Text style={k.bname} numberOfLines={1}>
                  {b.name}
                </Text>
              )}
            </View>
            <Text style={k.blabel} numberOfLines={1}>
              {b.name}
            </Text>
            <View style={k.go}>
              <Icon name="chevron" size={16} color={stage.ink} />
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A product rail's lead tile (Bundles, New launches): the hero's own stage for it; no count. */
export function RailLead({
  id,
  title,
  width,
  height,
  onOpen,
}: {
  id: 'bundles' | 'new';
  title: string;
  width: number;
  /** The rail's card height (the tile stretches to it when not given). */
  height?: number;
  onOpen: () => void;
}) {
  const look = railLead(id);
  const h = height ?? 300;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${title}, see all`}
      onPress={onOpen}
      style={[k.lead, { width, height, backgroundColor: look.base }]}
    >
      <Glow
        id={`rl-${id}`}
        w={width}
        h={h}
        color={look.glow}
        opacity={0.45}
        cx={width * 0.7}
        cy={h * 0.85}
        r={width * 0.9}
      />
      <Icon name={id === 'bundles' ? 'box' : 'sparkle'} size={28} color={look.glow} />
      <View style={k.leadFoot}>
        <Text style={[k.leadEyebrow, { color: look.eyebrow }]}>
          {id === 'bundles' ? 'WITH ADD-ONS' : 'JUST ADDED'}
        </Text>
        <Text style={k.leadTitle}>{title}</Text>
        <View style={k.leadCta}>
          <Text style={k.leadCtaText}>See all</Text>
          <Icon name="chevron" size={14} color={stage.ink} />
        </View>
      </View>
    </Pressable>
  );
}

const k = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  cat: {
    justifyContent: 'space-between',
    padding: 10,
    borderRadius: 12,
    overflow: 'hidden',
  },
  plate: {
    alignSelf: 'center',
    width: 64,
    height: 64,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: t.line300,
    backgroundColor: stage.plate,
    overflow: 'hidden',
  },
  plateDark: {
    shadowColor: home.plateShadow,
    shadowOpacity: 0.5,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 6,
  },
  platePhoto: { width: 64, height: 64, borderRadius: 8 },
  catName: { fontFamily: fontFamily.semibold, fontSize: 13, lineHeight: 17, color: t.ink900 },
  onDark: { color: stage.ink },
  brandRow: { flexDirection: 'row', gap: 10 },
  brand: {
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 12,
    overflow: 'hidden',
  },
  chip: {
    alignSelf: 'flex-start',
    alignItems: 'center',
    justifyContent: 'center',
    width: 96,
    height: 36,
    paddingHorizontal: 6,
    borderRadius: 8,
    backgroundColor: stage.chip,
  },
  blabel: {
    marginTop: 6,
    maxWidth: 100,
    fontFamily: fontFamily.semibold,
    fontSize: 12,
    lineHeight: 16,
    color: stage.ink,
  },
  bname: { fontFamily: fontFamily.bold, fontSize: 13, lineHeight: 18, color: t.ink900 },
  go: { position: 'absolute', right: 10, bottom: 10, opacity: 0.8 },
  lead: {
    alignSelf: 'stretch',
    padding: 14,
    borderRadius: 12,
    overflow: 'hidden',
    justifyContent: 'space-between',
  },
  leadFoot: { gap: 4 },
  leadEyebrow: { fontFamily: fontFamily.bold, fontSize: 11, lineHeight: 16, letterSpacing: 0.4 },
  leadTitle: { fontFamily: fontFamily.bold, fontSize: 18, lineHeight: 22, color: stage.ink },
  leadCta: { flexDirection: 'row', alignItems: 'center', gap: 2, marginTop: 8 },
  leadCtaText: { fontFamily: fontFamily.semibold, fontSize: 14, color: stage.ink },
});

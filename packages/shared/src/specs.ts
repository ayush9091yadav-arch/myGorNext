import { z } from 'zod';
import { IT_GROUPS, itSpecs } from './it-specs.js';

/*
 * Ruling 415 (owner 23-11-2026: "similarity to be more than proper, like in laptops, AIO etc.
 * and in DC etc."): an item's key specs, read from its SAP item name (SAP has no spec fields),
 * for the spec chips under a product's title and spec-based "Similar products".
 *
 * Laptops, desktops, AIOs and workstations use Sales Connect's own rules (`it-specs.ts`, a port
 * of `it_specs.py`). The other main groups have their own readers, written from the real names
 * of every non-frozen item of the group in SAP (23-11-2026). A reader only says what the name
 * says: a field it cannot read is null, never guessed, and an item whose must-match fields are
 * not all read is matched by type and price band only (lower confidence).
 */

export const SPEC_KINDS = [
  'computer',
  'fridge',
  'ac',
  'tv',
  'wm',
  'monitor',
  'printer',
  'cooler',
  'fan',
] as const;
export type SpecKind = (typeof SPEC_KINDS)[number];

const N = z.number().finite().nonnegative();
const S = z.string().min(1).max(40);

export const ComputerSpecs = z.object({
  kind: z.literal('computer'),
  processor: S.nullable(),
  ram: S.nullable(),
  storage: S.nullable(),
  graphics: S.nullable(),
  screen: S.nullable(),
  /** Ruling 415: own graphics or a gaming series name (`isGaming`); the search's "gaming". */
  gaming: z.boolean().default(false),
});
export const FridgeSpecs = z.object({
  kind: z.literal('fridge'),
  litres: N.nullable(),
  cooling: z.enum(['DC', 'FF']).nullable(),
  door: z.enum(['single', 'double', 'side-by-side', 'multi']).nullable(),
  star: z.number().int().min(1).max(5).nullable(),
  inverter: z.boolean().nullable(),
  convertible: z.boolean().nullable(),
});
export const AcSpecs = z.object({
  kind: z.literal('ac'),
  tons: N.nullable(),
  type: z.enum(['split', 'window', 'cassette', 'tower', 'portable']).nullable(),
  star: z.number().int().min(1).max(5).nullable(),
  inverter: z.boolean().nullable(),
  /** An indoor or outdoor unit sold alone never matches a complete set (Ruling 420). */
  unit: z.enum(['complete', 'indoor', 'outdoor']).default('complete'),
});
export const TvSpecs = z.object({
  kind: z.literal('tv'),
  inches: N.nullable(),
  resolution: z.enum(['HD', 'FHD', '4K']).nullable(),
  smart: z.boolean().nullable(),
  os: S.nullable(),
  panel: S.nullable(),
});
export const WmSpecs = z.object({
  kind: z.literal('wm'),
  kg: N.nullable(),
  machine: z.enum(['washer', 'washer dryer', 'dryer']),
  load: z.enum(['top', 'front']).nullable(),
  auto: z.enum(['semi', 'fully']).nullable(),
});
export const MonitorSpecs = z.object({
  kind: z.literal('monitor'),
  inches: N.nullable(),
  resolution: z.enum(['HD', 'FHD', 'QHD', '4K']).nullable(),
  panel: S.nullable(),
  hz: z.number().int().positive().nullable(),
});
export const PrinterSpecs = z.object({
  kind: z.literal('printer'),
  tech: z.enum(['laser', 'ink tank', 'inkjet', 'thermal', 'dot matrix']).nullable(),
  colour: z.enum(['colour', 'mono']).nullable(),
  function: z.enum(['single', 'all-in-one']).nullable(),
});

export const CoolerSpecs = z.object({
  kind: z.literal('cooler'),
  litres: N.nullable(),
  type: z.enum(['desert', 'personal', 'tower', 'window', 'commercial']).nullable(),
});
export const FanSpecs = z.object({
  kind: z.literal('fan'),
  sweep: z.number().int().positive().nullable(),
  bldc: z.boolean(),
});

/** What the sync stores in `catalogue.item.specs` (null: the group has no reader). */
export const ItemSpecs = z.discriminatedUnion('kind', [
  ComputerSpecs,
  FridgeSpecs,
  AcSpecs,
  TvSpecs,
  WmSpecs,
  MonitorSpecs,
  PrinterSpecs,
  CoolerSpecs,
  FanSpecs,
]);
export type ItemSpecs = z.infer<typeof ItemSpecs>;
export type ComputerSpecs = z.infer<typeof ComputerSpecs>;
export type FridgeSpecs = z.infer<typeof FridgeSpecs>;
export type AcSpecs = z.infer<typeof AcSpecs>;
export type TvSpecs = z.infer<typeof TvSpecs>;
export type WmSpecs = z.infer<typeof WmSpecs>;
export type MonitorSpecs = z.infer<typeof MonitorSpecs>;
export type PrinterSpecs = z.infer<typeof PrinterSpecs>;
export type CoolerSpecs = z.infer<typeof CoolerSpecs>;
export type FanSpecs = z.infer<typeof FanSpecs>;

const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Which reader an item group uses, by the group's name as SAP has it; null: none. */
export function specKindOf(groupName: string): SpecKind | null {
  const g = words(groupName);
  if ((IT_GROUPS as readonly string[]).some((x) => x.toLowerCase() === g.replace(/s$/, '')))
    return 'computer';
  if (/\brefrigerator\b/.test(g)) return 'fridge';
  if (g === 'a c' || /\bair condition/.test(g)) return 'ac';
  if (/\bled tv\b|\btv\b|television/.test(g)) return 'tv';
  if (/\bmonitor\b/.test(g)) return 'monitor';
  if (/\bwashing machine\b/.test(g)) return 'wm';
  if (/\bprinter\b/.test(g)) return 'printer';
  if (g === 'cooler' || g === 'air cooler') return 'cooler';
  if (g === 'ceiling fan') return 'fan';
  return null;
}

const num = (s: string | undefined) => (s === undefined ? null : Number.parseFloat(s));

// ---------------------------------------------------------------------------------------------
// Refrigerators. Real names: "Refrigerator Midea 2 Star MRD190D3CBDB C Flower With Base Drawer
// DC-190L Blue", "... Toshiba 1 Star GR-RT329WE-PMI(37)E Non Convertible FF-253L Real Inverter
// ...", "... Toshiba GR-RS696WE-PMI(06) SBS-563L ...", "... Bosch 3 Star Single Door Cooler With
// Compartment CST22W33PI 226L ...", "Whirlpool Ref (71244) 215 IMPC ROY 4S INV ALPHA STEEL(P)-E".
// ---------------------------------------------------------------------------------------------

/** Star rating as the names say it: "3 Star", or Whirlpool's "3S" / "(2S)". */
const starOf = (low: string): number | null => {
  const m = low.match(/\b([1-5])\s*star\b/) ?? low.match(/\(?\b([1-5])s\b\)?/);
  return m ? Number(m[1]) : null;
};
const isInverter = (low: string) => /\binverter\b|\binv\b|\binv\d/.test(low);

// Read as Sales Connect reads them (sales_connect/ce_specs.py, owner 23-11-2026: the two apps agree).
export function fridgeSpecs(name: string): FridgeSpecs | null {
  const low = name.toLowerCase();
  let cooling: 'DC' | 'FF' | null = null;
  let door: FridgeSpecs['door'] = null;
  if (/\bsbs\b|side\s*by\s*side/.test(low)) {
    cooling = 'FF';
    door = 'side-by-side';
  } else if (/french\s*door|multi\s*door|\bfdbm\b/.test(low)) {
    cooling = 'FF';
    door = 'multi';
  } else if (/\bmini\s*bar\b|\bcompact\b/.test(low)) {
    cooling = 'DC';
    door = 'single';
  } else if (/\bfp\s*\d{3}d\b/.test(low)) {
    // Whirlpool FP 263D Protton: three doors, frost free (maker's listing, Ruling 420).
    cooling = 'FF';
    door = 'multi';
  } else if (
    /\bff\b|frost\s*free|\bff-|fridge\s*freezer|free\s*standing|\bneo\b|\bif\b|\bifpro\b|\bif\s*inv\b|\bref\s*\(2\d{4}\)/.test(
      low,
    )
  )
    cooling = 'FF'; // Whirlpool's own codes: (2xxxx) frost free, (7xxxx) direct cool
  else if (
    /\bdc\b|\bdc-|direct\s*cool|\bimpc\b|\bimpro\b|\bimfr\b|single\s*door|\bgrdn?-|\birdg\d|\bref\s*\(7\d{4}\)/.test(
      low,
    )
  )
    cooling = 'DC';
  if (door === null && cooling) {
    if (/triple\s*door|3\s*door/.test(low)) door = 'multi';
    else if (cooling === 'DC') door = 'single';
    else door = 'double';
  }
  // "FF Convertible-252L/275L": the first figure; "DC-190L", "303L", "205 IMPC" (Whirlpool: litres before the range)
  const cap =
    low.match(/(\d{2,3})\s*(?:l|ltr|ltrs|lts|litres?)\b/) ??
    low.match(/\bref\s*\(\d+\)\s*(?:neo\s*)?(\d{3})/) ??
    low.match(/\b(\d{3})\s*(?:impc|impro|imfr|elt|lh|gd|prm)\b/) ??
    low.match(/\b(?:inv|cnv|bm)\s*(?:\w+\s+)?(\d{3})\b/) ??
    low.match(/\b(?:df|sp|fp\s?)(\d{3})d?\b/);
  const litres = cap && Number(cap[1]) >= 30 && Number(cap[1]) <= 999 ? Number(cap[1]) : null;
  if (litres === null && cooling === null) return null;
  return {
    kind: 'fridge',
    litres,
    cooling,
    door,
    star: starOf(low),
    inverter: isInverter(low) ? true : null,
    convertible: /non\s*convertible/.test(low)
      ? false
      : /convertible|\bcnv\b|\bconvert\b/.test(low)
        ? true
        : null,
  };
}

// ---------------------------------------------------------------------------------------------
// ACs: "Air Conditioner BPL SAC 18K Fixed Speed 1.5 Ton 3 Star FS1.5T3S (BAS-F183APPW5)",
// "Air Conditioner Carrier 12K Xcel Edge EXI Wifi Inverter R32 Split AC 5 Star (CAI12CE5R34W0)",
// "Air Conditioner Vestar Window 3 Star (VAWYA123FIT)".
// ---------------------------------------------------------------------------------------------

/** Thousands of BTU/h on the name or in the model code to tons, as the makers label them. */
const BTU_TONS: Readonly<Record<number, number>> = {
  9: 0.75,
  10: 0.8,
  12: 1,
  13: 1,
  17: 1.5,
  18: 1.5,
  19: 1.5,
  20: 1.6,
  21: 1.8,
  22: 1.8,
  24: 2,
  25: 2,
};
/** Model-code families seen in the item master: the BTU figure and, when there, the star digit after it. */
const AC_CODES: readonly RegExp[] = [
  /\bva[sowa][a-z]{1,3}(\d{2})(\d)/, // Vestar VASYR183BAH, VAOKR123X5H, VAWYA183FIH
  /\bsac(\d{2})(\d)/, // Intex SAC183I
  /\bins(\d{2})/, // Intex INS18CU7L
  /\bcai(\d{2})\w{2}(\d)/, // Carrier CAI18CE3R34F0
  /\bmai(\d{2})\w{2}(\d)/, // Midea MAI24SD3R32F0
  /\bbas-[vfi](\d{2})(\d)/, // BPL BAS-V183ATFG, BAS-F122ATFC
  /\bkas-[vxyi](\d{2})/, // Kelvinator KAS-X18320B
  /\bbs-v(\d{2})/, // BPL BS-V123SX20
  /\blps-(?:in|fs)(\d{2})k/, // Livpure LPS-IN19K3SW
  /\bhy\d?smd(\d{2})k/, // Hyundai HY3SMD18K3IN
  /\b[sw]a\s?(\d{2})[a-z]/, // SA18MC5CGED, WA 18CU3ED
  /\bss\s?(\d{2})(\d)/, // SS 123TC-CB
];

// Read as Sales Connect reads them (sales_connect/ce_specs.py, owner 23-11-2026: the two apps agree).
export function acSpecs(name: string): AcSpecs | null {
  const low = name.toLowerCase();
  let tons: number | null = null;
  let found: RegExpMatchArray | null =
    low.match(/(?<![a-z\d.])(\d(?:\.\d{1,2})?)\s*-?\s*(?:ton|tr|t)\b/) ??
    low.match(/\bsin(\d(?:\.\d)?)t\d/) ??
    low.match(/\bfs(\d(?:\.\d)?)t\d/);
  if (found) tons = Number(found[1]);
  let star = starOf(low);
  if (tons === null) {
    found = low.match(/\b(\d{2})\s?k\b/);
    if (found && BTU_TONS[Number(found[1])] !== undefined) tons = BTU_TONS[Number(found[1])]!;
  }
  for (const pattern of AC_CODES) {
    const code = low.match(pattern);
    if (!code) continue;
    const btu = Number(code[1]);
    if (tons === null && BTU_TONS[btu] !== undefined) tons = BTU_TONS[btu]!;
    if (star === null && code[2] !== undefined && '12345'.includes(code[2])) star = Number(code[2]);
    break;
  }
  // The type only when the name says it: a word, a stated tonnage (a split) or a maker's code family that is only
  // ever one type; a bare code ("(SA12CU3CGED)", "(WA 18CU3ED)") says nothing.
  const stated = found !== null || /\b\d{2}\s?k\b/.test(low);
  let type: AcSpecs['type'] = null;
  if (/\bwindow\b|\bvaw|\bwac\b/.test(low)) type = 'window';
  else if (/\bportable\b/.test(low)) type = 'portable';
  else if (/\bcassette\b/.test(low)) type = 'cassette';
  else if (/\btower\b/.test(low)) type = 'tower';
  else if (
    stated ||
    /\bsplit\b|\bsac\b|\(sac\d|\bva[so]|\bins\d|\bcai\d|\bmai\d|\bbas-|\bkas-|\bbs-v|\blps-|\bhy\d?smd/.test(
      low,
    )
  )
    type = 'split';
  // A set sold as two codes (Vestar VAS indoor, VAO outdoor) or marked IDU / ODU is a unit alone; an indoor or
  // outdoor unit never matches a complete set (Ruling 420).
  const indoor = /\bidu\b/.test(low);
  const outdoor = /\bodu\b/.test(low);
  let unit: AcSpecs['unit'] = 'complete';
  if (indoor && !outdoor) unit = 'indoor';
  else if (outdoor && !indoor) unit = 'outdoor';
  else if (!indoor && /\(vas\w+\)/.test(low)) unit = 'indoor';
  else if (!indoor && /\(vao\w+\)/.test(low)) unit = 'outdoor';
  // An AC's compressor only when the name says it (fixed speed or inverter).
  const inverter = /fixed\s*speed|\bfs\d/.test(low) ? false : isInverter(low) ? true : null;
  if (tons === null && type === null && star === null) return null;
  return { kind: 'ac', tons, type, star, inverter, unit };
}

// ---------------------------------------------------------------------------------------------
// TVs: "Led BPL 43UHD WebOS Smart 43UC7310 Tv", "Led Sharp 40 FHD 2T-C40AB2MHCG Rich Colour LED
// TV", "Col. Mon. 32InchLed Intex 3219 TV", "Led Intex SFF4321 TV SMT (2 Years) Voice Control".
// ---------------------------------------------------------------------------------------------

const TV_SIZES = new Set([
  16, 19, 20, 21, 22, 24, 26, 28, 32, 39, 40, 42, 43, 48, 50, 55, 58, 60, 65, 70, 75, 85, 86, 98,
  100,
]);
const SMART_WORDS =
  /\bsmart\b|\bsmt\b|android|google|\bgtv|webos|tizen|\bwtv\b|jiotv|\bcloud\b|\blinux\b|\bai\b/;

// Read as Sales Connect reads them (sales_connect/ce_specs.py, owner 23-11-2026: the two apps agree).
// `groupName` is the item group as SAP has it: the "Smart" TV group says Smart when the name does not.
export function tvSpecs(name: string, groupName = ''): TvSpecs | null {
  const t = name.replace(/”/g, '"');
  const low = t.toLowerCase();
  let inches: number | null = null;
  const explicit = low.match(/(\d{2})\s*(?:inch|"|'')/);
  if (explicit && TV_SIZES.has(Number(explicit[1]))) inches = Number(explicit[1]);
  if (inches === null) {
    // "32HD", "43FHD", "55U", "55Q", "75MiniLed", "43 4K", "32 HD", "VG 32 AI"
    for (const m of low.matchAll(
      /\b(\d{2})\s?(?=uhd\b|fhd\b|hd\b|u\b|q\b|f\b|ff\b|minileds?\b|4k\b|ai\b|qled\b|smart\b)/g,
    ))
      if (TV_SIZES.has(Number(m[1]))) {
        inches = Number(m[1]);
        break;
      }
  }
  if (inches === null) {
    // The model code: Intex SHV4040 / 5015 / WOS6530U, BPL GTV32HE5341, LG 55UK6360, LG 32MN58H
    for (const m of low.matchAll(/\b(?:led\s+)?[a-z]{0,6}(\d{2})(?:\d{2}|[a-z]{1,2}\d)/g))
      if (TV_SIZES.has(Number(m[1]))) {
        inches = Number(m[1]);
        break;
      }
  }
  let resolution: TvSpecs['resolution'] = null;
  if (
    /uhd\b|\b4k\b|\b\d{2}u\b|\b\d{2}u-|\b\d{2}uf\d|\b\d{2}ug\d|\b\d{2}uk\d|minileds?\b|\bs[g]?u[a-z]*\d{4}|\bwos\d{4}u|\bvg\d{2}u/.test(
      low,
    )
  )
    resolution = '4K';
  else if (
    /fhd\b|full\s*hd|\b\d{2}f\b|\b\d{2}f-|\b\d{2}ff\d|\b\d{2}fg\d|\bsf[a-z]?\d{4}|\bvg\d{2}f/.test(
      low,
    )
  )
    resolution = 'FHD';
  else if (/(?<![fu])hd\b|\b\d{2}h-|\b\d{2}h[fg]\d|\bsh[a-z]?\d{4}|\bhvb|\bvg\d{2}h/.test(low))
    resolution = 'HD';
  let os: string | null = null;
  if (/google|\bgtv\b/i.test(t)) os = 'Google TV';
  else if (/android/i.test(t)) os = 'Android';
  else if (/webos|\bwtv\b/i.test(t)) os = 'webOS';
  else if (/tizen/i.test(t)) os = 'Tizen';
  else if (/linux|coolita/i.test(t)) os = 'Linux';
  else if (/cloud/i.test(t)) os = 'Cloud';
  const smart = SMART_WORDS.test(low) || /smart/i.test(groupName) ? true : null;
  const panel = /mini\s?led/i.test(t)
    ? 'Mini LED'
    : /\bqled\b|\b\d{2}q\b|\b\d{2}q[fg]\d/i.test(t)
      ? 'QLED'
      : /oled/i.test(t)
        ? 'OLED'
        : null;
  if (inches === null && resolution === null && smart === null) return null;
  return { kind: 'tv', inches, resolution, smart, os, panel };
}

// ---------------------------------------------------------------------------------------------
// Washing machines: "Washing Machine Midea Top Load MWMTL075RP1GNMB 7.5KG ...", "... Midea Semi
// Automatic MWMSA140GDX(KG) 14.0KG ...", "... Bosch Front Load WGA254ZPIN 10.0KG ...".
// ---------------------------------------------------------------------------------------------

/** Model-code families: [pattern, automatic, load]. */
const WM_CODES: readonly [RegExp, 'semi' | 'fully', 'top' | 'front'][] = [
  [/\bkws-|\bbws-|\bbsw-|\bmwmsa|\bvw[dvs]tt|\bwmsa?\d|\biwms|\bgwm/, 'semi', 'top'],
  [/\bkwt-|\bbwt-|\bbtw-|\bmwmtl|\bvwttl|\baw-|\bwoe|\bma\d{3}w/, 'fully', 'top'],
  [/\bwmft\d/, 'fully', 'top'], // Intex WMFT60LG
  [/\bkwf-|\bbwf-|\bbfw-|\bmwmfl|\bvwtfl|\btw-|\bwga|\bwgg|\bwaj|\bmf\d{3}w/, 'fully', 'front'],
  [/\bwm\s*\(30\d{3}\)|\bace\b|\bsuperb\s*atom|\bsuper\s*wash/, 'semi', 'top'], // Whirlpool (30xxx)
  [/\bwm\s*\(31\d{3}\)/, 'fully', 'top'], // Whirlpool (31xxx): top loaders
  [/\b(?:wm\s?)?sa\d{2}|\bwmsd\d/, 'semi', 'top'], // Intex SA80BKFG, WM SA80CR, WMSD62
  [/\bfa\d{2}/, 'fully', 'top'], // Intex FA65BGPT
  [/\bstainwash|\bwhitemagic|\bmagic\s*clean/, 'fully', 'top'], // Whirlpool top loaders
];
/** The kg figure in a model code: Vestar VWTTL65 = 6.5 kg, Intex WMSA62 = 6.2 kg, Whirlpool ACE 7.5. */
const WM_CODE_KG: readonly RegExp[] = [
  /\bvw[a-z]{3}(\d)(\d)/,
  /\bi?wms[a-z]{0,2}(\d)(\d)/,
  /\b(?:ace|atom|classic|stainwash[\w\s()]*?|clean)\s+(\d{1,2})\.(\d)\b/,
  /\batom\s+(\d)(\d)[is]?\b/,
  /\b(?:wm\s?)?[sf]a(\d)(\d)[a-z]/, // Intex SA65BLPT, FA75BGPT
  /\bwmsd(\d)(\d)/, // Intex WMSD62PDB
  /\bwm(?:ft|a)(\d)(\d)/, // Intex WMFT60LG, WMA62
  /\bwm\s*\(3\d{4}\)\D*?(\d{1,2})\.(\d)\b/, // Whirlpool WM (31432) WHITEMAGIC PREMIER 7.0 GREY
];

// Read as Sales Connect reads them (sales_connect/ce_specs.py, owner 23-11-2026: the two apps agree).
export function wmSpecs(name: string): WmSpecs | null {
  const low = name.toLowerCase();
  let auto: WmSpecs['auto'] = null;
  let load: WmSpecs['load'] = null;
  if (/semi\s*-?\s*automatic|twin\s*tub/.test(low)) {
    auto = 'semi';
    load = 'top';
  }
  if (/front\s*load/.test(low)) {
    auto = 'fully';
    load = 'front';
  } else if (/top\s*load/.test(low) && auto === null) {
    auto = 'fully';
    load = 'top';
  }
  if (auto === null)
    for (const [pattern, a, l] of WM_CODES)
      if (pattern.test(low)) {
        auto = a;
        load = l;
        break;
      }
  if (auto === null && /fully\s*-?\s*automatic/.test(low)) auto = 'fully';
  let kg: number | null = null;
  // "10.5/6.0KG" (a washer dryer): the washing figure comes first
  const k = low.match(/(\d{1,2}(?:\.\d)?)\s*(?:\/\s*\d{1,2}(?:\.\d)?\s*)?kg\b/);
  if (k) kg = Number(k[1]);
  else
    for (const pattern of WM_CODE_KG) {
      const m = low.match(pattern);
      if (m) {
        kg = Number(`${m[1]}.${m[2]}`);
        break;
      }
    }
  if (kg !== null && !(kg >= 2 && kg <= 20)) kg = null;
  const machine: WmSpecs['machine'] = /washer\s*dryer/.test(low)
    ? 'washer dryer'
    : /dryer/.test(low)
      ? 'dryer'
      : 'washer';
  // A washer dryer is a fully automatic front loader; a dryer alone has neither.
  if (machine === 'washer dryer') {
    auto = 'fully';
    load = 'front';
  } else if (machine === 'dryer') {
    auto = null;
    load = null;
  }
  if (kg === null && auto === null) return null;
  return { kind: 'wm', kg, machine, load, auto };
}

// ---------------------------------------------------------------------------------------------
// Monitors: "Led Monitor Lenovo L24I-30 23.8" (66BDKAC2IN)", "Col. Mon. 22InchLg. 22MP48HQ-P Led
// IPS", "Dell Tft P2423D: Professional/24 Inch/Ips/Qhd Resolution/Hdmi/Usb/Dp".
// ---------------------------------------------------------------------------------------------

export function monitorSpecs(name: string): MonitorSpecs | null {
  const t = name.replace(/”/g, '"');
  const s =
    t.match(/\b(\d{2}(?:\.\d)?)\s*(?:"|''|inch|in\b)/i) ?? t.match(/mon\.\s*(\d{2}(?:\.\d)?)\b/i);
  let inches = s ? num(s[1]) : null;
  if (inches !== null && (inches < 13 || inches > 60)) inches = null;
  let resolution: MonitorSpecs['resolution'] = null;
  if (/4k|uhd|2160p/i.test(t)) resolution = '4K';
  else if (/qhd|\b2k\b|1440p|wqhd/i.test(t)) resolution = 'QHD';
  else if (/fhd|full\s*hd|1080p/i.test(t)) resolution = 'FHD';
  else if (/\bhd\b/i.test(t)) resolution = 'HD';
  const panel = /\bips\b/i.test(t)
    ? 'IPS'
    : /\bva\b/i.test(t)
      ? 'VA'
      : /oled/i.test(t)
        ? 'OLED'
        : null;
  const hz = t.match(/\b(\d{2,3})\s*hz\b/i);
  if (inches === null && resolution === null) return null;
  return { kind: 'monitor', inches, resolution, panel, hz: hz ? Number(hz[1]) : null };
}

// ---------------------------------------------------------------------------------------------
// Printers: "Printer Hp Laserjet MFP 1188FNW", "Printer Canon Laserjet MF-621CN Color MFP",
// "Printer Hp Smart Tank 524 All In One", "Printer Canon Inkjet G-3012 IN EB2".
// ---------------------------------------------------------------------------------------------

export function printerSpecs(name: string, groupName: string): PrinterSpecs | null {
  const t = name;
  const g = groupName.toLowerCase();
  let tech: PrinterSpecs['tech'] = null;
  if (/smart\s*tank|ink\s*tank|eco\s*tank|\bg-?\d{4}\b|\bmf-?g\d|\bgm-?\d{4}\b/i.test(t))
    tech = 'ink tank';
  else if (/laser|\blbp\b|\blbp-|\bmf-?\d|\bmfp-?\d/i.test(t)) tech = 'laser';
  else if (/\btm-t\d|thermal/i.test(t)) tech = 'thermal';
  else if (/dot\s*matrix|\blq-?\d|\bdfx/i.test(t)) tech = 'dot matrix';
  else if (/inkjet|\bmg-?\d|\be-?\d{3,4}\b|\bix-?\d/i.test(t)) tech = 'inkjet';
  else if (/laser/.test(g)) tech = 'laser';
  else if (/ink\s*tank/.test(g)) tech = 'ink tank';
  else if (/inkjet/.test(g)) tech = 'inkjet';
  let colour: PrinterSpecs['colour'] = null;
  if (/colou?r|\b\w*\d{3,4}c(?:n|dn|dw|w)?\b/i.test(t)) colour = 'colour';
  else if (/\bmono\b|\bgm-?\d/i.test(t) || tech === 'thermal' || tech === 'dot matrix')
    colour = 'mono';
  else if (tech === 'laser') colour = 'mono';
  else if (tech === 'inkjet' || (tech === 'ink tank' && !/\bepson\s+m-?\d/i.test(t)))
    colour = 'colour';
  else if (tech === 'ink tank') colour = 'mono';
  const fn: PrinterSpecs['function'] =
    /\bmfp\b|all\s*in\s*one|\baio\b|multi\s*function|\bmf-?\d|\bmfp-?\d|\bmfp\d/i.test(t)
      ? 'all-in-one'
      : /single\s*function|\bsfp\b/i.test(t)
        ? 'single'
        : tech === 'laser' && /\blbp|\bp-?\d{4}|1008|\bm-?\d{3}a\b/i.test(t)
          ? 'single'
          : null;
  if (tech === null) return null;
  return { kind: 'printer', tech, colour, function: fn };
}

// ---------------------------------------------------------------------------------------------
// Air coolers: "Air Cooler Kelvinator (KCD-5001MGRA) Desert 50L", "Air Cooler Intex
// (IDCTC91-AD) Desert 90Ltr", "Air Cooler WYZR (42L-WCP042BLR) Personal 42L".
// ---------------------------------------------------------------------------------------------

export function coolerSpecs(name: string): CoolerSpecs | null {
  const t = name;
  const l = [...t.matchAll(/\b(\d{2,3})\s?(?:l|ltrs?|litres?)\b/gi)].at(-1);
  let type: CoolerSpecs['type'] = null;
  if (/desert|thunder\s*cool|windblaster|\bdc\b|\(\s*i?dc|\b[a-z]?cd-|\bw?cd\d/i.test(t))
    type = 'desert';
  else if (/personal|\bpc\b|\(\s*i?pc|\b[a-z]?cp-|\bwcp\d/i.test(t)) type = 'personal';
  else if (/tower|\b[a-z]?ct-/i.test(t)) type = 'tower';
  else if (/window|\bwc\b|\(\s*i?wc|\bwn\d/i.test(t)) type = 'window';
  else if (/commercial|\bwcc\d/i.test(t)) type = 'commercial';
  if (!l && type === null) return null;
  return { kind: 'cooler', litres: l ? num(l[1]) : null, type };
}

// ---------------------------------------------------------------------------------------------
// Ceiling fans: "BPL Ceiling Fan 1200 Speed Bolt HS White 1SA (493837738)", "WYZR Ceiling Fan
// 1200 Breeze Pro BLDC White 5SA (494338714)".
// ---------------------------------------------------------------------------------------------

export function fanSpecs(name: string): FanSpecs | null {
  const m = name.match(/\b(600|750|900|1050|1200|1320|1400|1500)\s?(?:mm)?\b/i);
  const bldc = /\bbldc\b/i.test(name);
  if (!m) return null;
  return { kind: 'fan', sweep: Number(m[1]), bldc };
}

/** The item's specs from its name and its group's name; null when the group has no reader. */
export function parseSpecs(groupName: string, itemName: string): ItemSpecs | null {
  const kind = specKindOf(groupName);
  switch (kind) {
    case 'computer': {
      const s = itSpecs(itemName);
      if (s.processor === null && s.ram === null) return null;
      const specs: ComputerSpecs = { kind, ...s, gaming: false };
      return { ...specs, gaming: isGaming(itemName, specs) };
    }
    case 'fridge':
      return fridgeSpecs(itemName);
    case 'ac':
      return acSpecs(itemName);
    case 'tv':
      return tvSpecs(itemName, groupName);
    case 'wm':
      return wmSpecs(itemName);
    case 'monitor':
      return monitorSpecs(itemName);
    case 'printer':
      return printerSpecs(itemName, groupName);
    case 'cooler':
      return coolerSpecs(itemName);
    case 'fan':
      return fanSpecs(itemName);
    default:
      return null;
  }
}

/** A stored value read back; anything that is not a valid ItemSpecs is no specs. */
export function readSpecs(v: unknown): ItemSpecs | null {
  const r = ItemSpecs.safeParse(v);
  return r.success ? r.data : null;
}

// ---------------------------------------------------------------------------------------------
// What a dealer sees: chips under the title and the short "why similar" line on a card.
// ---------------------------------------------------------------------------------------------

export const SpecChip = z.object({ label: z.string().max(20), value: z.string().max(40) });
export type SpecChip = z.infer<typeof SpecChip>;

const fmt = (n: number) => String(Number(n.toFixed(2)));
const DOOR: Record<NonNullable<FridgeSpecs['door']>, string> = {
  single: 'Single door',
  double: 'Double door',
  'side-by-side': 'Side by side',
  multi: 'Multi door',
};
const COOLING: Record<'DC' | 'FF', string> = { DC: 'Direct cool', FF: 'Frost free' };
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Whether a computer has its own graphics (anything but "Integrated"). */
export const dedicatedGraphics = (s: ItemSpecs | null): boolean =>
  s?.kind === 'computer' && s.graphics !== null && s.graphics !== 'Integrated';

/** The key specs as labelled chips (only what the name says), in reading order. */
export function specChips(s: ItemSpecs | null): SpecChip[] {
  if (s === null) return [];
  const out: [string, string | null][] = [];
  switch (s.kind) {
    case 'computer':
      out.push(
        ['Processor', s.processor],
        ['RAM', s.ram],
        ['Storage', s.storage],
        [
          'Graphics',
          s.graphics === null
            ? null
            : s.graphics === 'Integrated'
              ? 'Integrated'
              : s.graphics === 'Dedicated'
                ? 'Dedicated'
                : `Dedicated · ${s.graphics}`,
        ],
        ['Screen', s.screen],
      );
      break;
    case 'fridge':
      out.push(
        ['Capacity', s.litres === null ? null : `${fmt(s.litres)} L`],
        ['Cooling', s.cooling === null ? null : COOLING[s.cooling]],
        ['Door', s.door === null ? null : DOOR[s.door]],
        ['Energy', s.star === null ? null : `${s.star} star`],
        ['Compressor', s.inverter ? 'Inverter' : null],
        ['Convertible', s.convertible ? 'Yes' : null],
      );
      break;
    case 'ac':
      out.push(
        ['Capacity', s.tons === null ? null : `${fmt(s.tons)} ton`],
        ['Type', s.type === null ? null : cap(s.type)],
        ['Energy', s.star === null ? null : `${s.star} star`],
        ['Compressor', s.inverter === null ? null : s.inverter ? 'Inverter' : 'Fixed speed'],
      );
      break;
    case 'tv':
      out.push(
        ['Screen', s.inches === null ? null : `${fmt(s.inches)}"`],
        [
          'Resolution',
          s.resolution === '4K' ? '4K UHD' : s.resolution === 'FHD' ? 'Full HD' : s.resolution,
        ],
        ['Smart', s.smart ? (s.os ?? 'Smart TV') : null],
        ['Panel', s.panel],
      );
      break;
    case 'wm':
      out.push(
        ['Capacity', s.kg === null ? null : `${fmt(s.kg)} kg`],
        ['Type', s.machine === 'washer' ? null : cap(s.machine)],
        ['Load', s.load === null ? null : `${cap(s.load)} load`],
        [
          'Automatic',
          s.auto === null ? null : s.auto === 'semi' ? 'Semi automatic' : 'Fully automatic',
        ],
      );
      break;
    case 'monitor':
      out.push(
        ['Screen', s.inches === null ? null : `${fmt(s.inches)}"`],
        ['Resolution', s.resolution],
        ['Panel', s.panel],
        ['Refresh', s.hz === null ? null : `${s.hz} Hz`],
      );
      break;
    case 'printer':
      out.push(
        ['Type', s.tech === null ? null : cap(s.tech)],
        ['Print', s.colour === null ? null : s.colour === 'colour' ? 'Colour' : 'Mono'],
        [
          'Function',
          s.function === null ? null : s.function === 'all-in-one' ? 'All-in-one' : 'Print only',
        ],
      );
      break;
    case 'cooler':
      out.push(
        ['Capacity', s.litres === null ? null : `${fmt(s.litres)} L`],
        ['Type', s.type === null ? null : cap(s.type)],
      );
      break;
    case 'fan':
      out.push(
        ['Sweep', s.sweep === null ? null : `${s.sweep} mm`],
        ['Motor', s.bldc ? 'BLDC' : null],
      );
      break;
  }
  return out
    .filter((x): x is [string, string] => x[1] !== null && x[1] !== '')
    .map(([label, value]) => ({ label, value }));
}

// Ruling 424: the energy rating reads "3 Star", never "★" (it would look like a review rating)
/** The short spec line on a similar card: "Core i5 · 16 GB · 512 GB · 15.6"", "190 L · DC · 3 Star · Single door". */
export function specLine(s: ItemSpecs | null): string | null {
  if (s === null) return null;
  let parts: (string | null)[] = [];
  switch (s.kind) {
    case 'computer':
      parts = [
        s.processor,
        s.ram,
        s.storage,
        s.graphics !== null && s.graphics !== 'Integrated' ? s.graphics : null,
        s.screen,
      ];
      break;
    case 'fridge':
      parts = [
        s.litres === null ? null : `${fmt(s.litres)} L`,
        s.cooling,
        s.star === null ? null : `${s.star} Star`,
        s.door === null ? null : DOOR[s.door],
      ];
      break;
    case 'ac':
      parts = [
        s.tons === null ? null : `${fmt(s.tons)} ton`,
        s.type === null ? null : cap(s.type),
        s.star === null ? null : `${s.star} Star`,
        s.inverter ? 'Inverter' : null,
      ];
      break;
    case 'tv':
      parts = [
        s.inches === null ? null : `${fmt(s.inches)}"`,
        s.resolution,
        s.smart ? (s.os ?? 'Smart') : null,
      ];
      break;
    case 'wm':
      parts = [
        s.kg === null ? null : `${fmt(s.kg)} kg`,
        s.machine === 'washer' ? null : cap(s.machine),
        s.load === null ? null : `${cap(s.load)} load`,
        s.auto === null ? null : s.auto === 'semi' ? 'Semi auto' : 'Fully auto',
      ];
      break;
    case 'monitor':
      parts = [s.inches === null ? null : `${fmt(s.inches)}"`, s.resolution, s.panel];
      break;
    case 'printer':
      parts = [
        s.tech === null ? null : cap(s.tech),
        s.colour === null ? null : s.colour === 'colour' ? 'Colour' : 'Mono',
        s.function === 'all-in-one' ? 'All-in-one' : null,
      ];
      break;
    case 'cooler':
      parts = [
        s.litres === null ? null : `${fmt(s.litres)} L`,
        s.type === null ? null : cap(s.type),
      ];
      break;
    case 'fan':
      parts = [s.sweep === null ? null : `${s.sweep} mm`, s.bldc ? 'BLDC' : null];
      break;
  }
  const kept = parts.filter((x): x is string => x !== null && x !== '');
  return kept.length === 0 ? null : kept.join(' · ');
}

// ---------------------------------------------------------------------------------------------
// Similarity (Ruling 415). Same item group always (the caller reads only the group). Within
// it, the must-match specs below; a pair that passes gets a distance (0 = the same specs).
// ---------------------------------------------------------------------------------------------

/** Processor level: entry chips, then 3 / 5 / 7 / 9 across the families. */
function cpuLevel(p: string | null): number | null {
  if (p === null) return null;
  if (/^(Celeron|Pentium|Athlon|MediaTek|Intel N100|Intel N200)$/.test(p)) return 1;
  if (p === 'Ryzen AI Max') return 9;
  if (p === 'Xeon') return 7;
  if (p === 'Snapdragon' || p === 'Apple M') return 5;
  const m = p.match(/([3579])$/);
  return m ? Number(m[1]) : null;
}
const LEVELS = [1, 3, 5, 7, 9];
const cpuFamily = (p: string) => p.replace(/\s*\d$/, '');

/** Storage in GB ("1 TB" = 1024, "1 TB HDD" = 1024); null when unknown. */
function gb(v: string | null): number | null {
  const m = v?.match(/^([\d.]+)\s*(GB|TB)/);
  if (!m) return null;
  return Number.parseFloat(m[1]!) * (m[2] === 'TB' ? 1024 : 1);
}
const inch = (v: string | null) => (v === null ? null : Number.parseFloat(v));
const isHdd = (v: string | null) => v !== null && /HDD/.test(v);

/** The anchor's must-match fields are all read: it can be matched on specs. */
export function specsComplete(s: ItemSpecs | null): boolean {
  if (s === null) return false;
  switch (s.kind) {
    case 'computer':
      return cpuLevel(s.processor) !== null && s.ram !== null && gb(s.storage) !== null;
    case 'fridge':
      return s.cooling !== null && s.door !== null && s.litres !== null;
    case 'ac':
      return s.tons !== null && s.type !== null;
    case 'tv':
      return s.inches !== null && s.resolution !== null;
    case 'wm':
      return s.kg !== null && (s.machine !== 'washer' || (s.load !== null && s.auto !== null));
    case 'monitor':
      return s.inches !== null;
    case 'printer':
      return s.tech !== null && s.colour !== null;
    case 'cooler':
      return s.litres !== null && s.type !== null;
    case 'fan':
      return s.sweep !== null;
  }
}

const starGap = (a: number | null, b: number | null): number | null =>
  a === null || b === null ? null : Math.abs(a - b);

/**
 * How far `b` is from `a` on specs, or null when a must-match spec differs or cannot be read:
 * computers: processor level the same or one step (i3 never with i7), the same RAM, storage
 * the same or one step (256 / 512 / 1 TB; SSD never with HDD), screen within 1" (both or
 * neither have one), own graphics on both or on neither; fridges: the same cooling (DC stays DC) and door, capacity within 15%,
 * stars within 1; ACs: the same tonnage and type, stars within 1; TVs: within 3" and the same
 * resolution; washing machines: the same machine, load and automatic type, within 1 kg;
 * monitors: within 1" and the same resolution when both say; printers: the same type and
 * colour, the same function when both say; air coolers: the same type, within 20% of the
 * litres; ceiling fans: the same sweep and motor (BLDC or not). An unknown star rating is
 * allowed at a cost.
 */
export function specDistance(a: ItemSpecs, b: ItemSpecs): number | null {
  if (a.kind !== b.kind || !specsComplete(a) || !specsComplete(b)) return null;
  switch (a.kind) {
    case 'computer': {
      const y = b as ComputerSpecs;
      const la = LEVELS.indexOf(cpuLevel(a.processor)!);
      const lb = LEVELS.indexOf(cpuLevel(y.processor)!);
      if (Math.abs(la - lb) > 1) return null;
      if (a.ram !== y.ram) return null;
      const sa = gb(a.storage)!;
      const sb = gb(y.storage)!;
      if (isHdd(a.storage) !== isHdd(y.storage)) return null;
      const steps = Math.abs(Math.log2(sa / sb));
      if (steps > 1.01) return null;
      const ia = inch(a.screen);
      const ib = inch(y.screen);
      if ((ia === null) !== (ib === null)) return null;
      if (ia !== null && ib !== null && Math.abs(ia - ib) > 1.001) return null;
      const family = cpuFamily(a.processor!) === cpuFamily(y.processor!) ? 0 : 0.5;
      // A gaming laptop (own graphics) is never offered for an office one, nor the reverse.
      if ((a.graphics === 'Integrated') !== (y.graphics === 'Integrated')) return null;
      const graphics = a.graphics === y.graphics ? 0 : 0.5;
      return (
        Math.abs(la - lb) * 2 +
        family +
        steps +
        (ia !== null && ib !== null ? Math.abs(ia - ib) : 0) +
        graphics
      );
    }
    case 'fridge': {
      const y = b as FridgeSpecs;
      if (a.cooling !== y.cooling || a.door !== y.door) return null;
      const gap = Math.abs(a.litres! - y.litres!) / a.litres!;
      if (gap > 0.15 + 1e-9) return null;
      const st = starGap(a.star, y.star);
      if (st !== null && st > 1) return null;
      const inv = (a.inverter === true) === (y.inverter === true) ? 0 : 0.5;
      return gap * 10 + (st ?? 1) + inv;
    }
    case 'ac': {
      const y = b as AcSpecs;
      if (a.tons !== y.tons || a.type !== y.type || a.unit !== y.unit) return null;
      const st = starGap(a.star, y.star);
      if (st !== null && st > 1) return null;
      const inv =
        a.inverter === null || y.inverter === null ? 0.5 : a.inverter === y.inverter ? 0 : 1;
      return (st ?? 1) + inv;
    }
    case 'tv': {
      const y = b as TvSpecs;
      if (a.resolution !== y.resolution) return null;
      const d = Math.abs(a.inches! - y.inches!);
      if (d > 3) return null;
      const smart = (a.smart === true) === (y.smart === true) ? 0 : 1;
      return d / 3 + smart + (a.os !== y.os ? 0.3 : 0);
    }
    case 'wm': {
      const y = b as WmSpecs;
      if (a.machine !== y.machine || a.load !== y.load || a.auto !== y.auto) return null;
      const d = Math.abs(a.kg! - y.kg!);
      if (d > 1.001) return null;
      return d;
    }
    case 'monitor': {
      const y = b as MonitorSpecs;
      const d = Math.abs(a.inches! - y.inches!);
      if (d > 1.001) return null;
      if (a.resolution !== null && y.resolution !== null && a.resolution !== y.resolution)
        return null;
      const res = a.resolution === y.resolution ? 0 : 1;
      return d + res + (a.panel !== y.panel ? 0.3 : 0);
    }
    case 'printer': {
      const y = b as PrinterSpecs;
      if (a.tech !== y.tech || a.colour !== y.colour) return null;
      if (a.function !== null && y.function !== null && a.function !== y.function) return null;
      return a.function === y.function ? 0 : 1;
    }
    case 'cooler': {
      const y = b as CoolerSpecs;
      if (a.type !== y.type) return null;
      const gap = Math.abs(a.litres! - y.litres!) / a.litres!;
      return gap > 0.2 + 1e-9 ? null : gap * 10;
    }
    case 'fan': {
      const y = b as FanSpecs;
      return a.sweep !== y.sweep || a.bldc !== y.bldc ? null : 0;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Ranking (Ruling 415).
// ---------------------------------------------------------------------------------------------

/** At most this many similar products are shown. */
export const SIMILAR_MAX = 8;
/** Fewer than this many: the section is not shown. */
export const SIMILAR_MIN = 2;
/** A price within this share of the anchor's is "a similar price" (ranking only). */
export const SIMILAR_PRICE_BAND = 0.2;

export interface SimilarCandidate {
  id: string;
  name: string;
  brand: string;
  /** The partner NLC (whole rupees, GST-inclusive); null or 0 = not known. Ranking only. */
  price: number | null;
  specs: ItemSpecs | null;
}

export type SimilarBasis = 'specs' | 'group';

export interface SimilarPick {
  id: string;
  /** The card's "why similar" spec line (its own key specs); null when it has none. */
  why: string | null;
}

const priceGap = (a: number | null, b: number | null): number | null =>
  a === null || b === null || a <= 0 || b <= 0 ? null : Math.abs(a - b) / a;

/**
 * Other brands first, about 3 to 1 with the anchor's own brand (an alternative is what a dealer
 * asks for; a sibling is still useful). Each list keeps its own order.
 */
export function mixBrands<T>(others: readonly T[], same: readonly T[], max: number): T[] {
  const out: T[] = [];
  let o = 0;
  let s = 0;
  while (out.length < max && (o < others.length || s < same.length)) {
    const sameTurn = out.length % 4 === 3;
    if ((sameTurn && s < same.length) || o >= others.length) out.push(same[s++]!);
    else out.push(others[o++]!);
  }
  return out;
}

/**
 * The similar products of `anchor` among `candidates` (the other items of its item group).
 * Anchor specs complete: only candidates that pass every must-match spec, closest specs first,
 * then a price within ±20% before one outside it, then the nearest price, then the name.
 * Anchor specs not readable: the group's items within ±20% of its price (all of the group when
 * its price is not known), nearest price first, at lower confidence (`basis: 'group'`). Other
 * brands and the same brand mixed about 3:1. Fewer than SIMILAR_MIN: none.
 */
export function rankSimilar(
  anchor: SimilarCandidate,
  candidates: readonly SimilarCandidate[],
): { basis: SimilarBasis; items: SimilarPick[] } {
  const pool = candidates.filter((c) => c.id !== anchor.id);
  const byName = (a: SimilarCandidate, b: SimilarCandidate) =>
    a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
  let basis: SimilarBasis;
  let ordered: SimilarCandidate[];
  if (anchor.specs !== null && specsComplete(anchor.specs)) {
    basis = 'specs';
    const scored = pool
      .map((c) => ({ c, d: c.specs === null ? null : specDistance(anchor.specs!, c.specs) }))
      .filter((x): x is { c: SimilarCandidate; d: number } => x.d !== null)
      .map((x) => ({ ...x, cls: Math.round(x.d * 2) / 2, gap: priceGap(anchor.price, x.c.price) }));
    scored.sort(
      (a, b) =>
        a.cls - b.cls ||
        Number(a.gap === null || a.gap > SIMILAR_PRICE_BAND) -
          Number(b.gap === null || b.gap > SIMILAR_PRICE_BAND) ||
        (a.gap ?? Infinity) - (b.gap ?? Infinity) ||
        a.d - b.d ||
        byName(a.c, b.c),
    );
    ordered = scored.map((x) => x.c);
  } else {
    basis = 'group';
    const known = anchor.price !== null && anchor.price > 0;
    ordered = pool
      .map((c) => ({ c, gap: priceGap(anchor.price, c.price) }))
      .filter((x) => !known || (x.gap !== null && x.gap <= SIMILAR_PRICE_BAND + 1e-9))
      .sort((a, b) => (a.gap ?? Infinity) - (b.gap ?? Infinity) || byName(a.c, b.c))
      .map((x) => x.c);
  }
  const brand = anchor.brand.trim().toLowerCase();
  const same = ordered.filter((c) => c.brand.trim().toLowerCase() === brand);
  const others = ordered.filter((c) => c.brand.trim().toLowerCase() !== brand);
  const picked = mixBrands(others, same, SIMILAR_MAX);
  if (picked.length < SIMILAR_MIN) return { basis, items: [] };
  return { basis, items: picked.map((c) => ({ id: c.id, why: specLine(c.specs) })) };
}

/**
 * Ruling 415 (owner 23-11-2026, "why is gaming only 5 SKUs"): a laptop, desktop or AIO is a
 * gaming one when it has its own graphics (it-specs' graphics is not "Integrated": RTX / GTX /
 * Radeon RX / Arc, or "6Gb" graphics memory), or when its name carries a gaming series name.
 */
export const GAMING_SERIES = [
  'gaming',
  'victus',
  'omen',
  'tuf',
  'rog',
  'loq',
  'legion',
  'nitro',
  'predator',
  'katana',
  'cyborg',
  'alienware',
  'g15',
  'g16',
] as const;

const GAMING_NAME = new RegExp(`\\b(?:${GAMING_SERIES.join('|')})\\d*\\b`, 'i');

/** Whether a computer is a gaming one: own graphics, or a gaming series in its name. */
export function isGaming(name: string, specs: ItemSpecs | null): boolean {
  if (specs === null || specs.kind !== 'computer') return false;
  return dedicatedGraphics(specs) || GAMING_NAME.test(words(name));
}

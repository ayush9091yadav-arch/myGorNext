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
const STAR = /\b([1-5])\s*star\b/i;

// ---------------------------------------------------------------------------------------------
// Refrigerators. Real names: "Refrigerator Midea 2 Star MRD190D3CBDB C Flower With Base Drawer
// DC-190L Blue", "... Toshiba 1 Star GR-RT329WE-PMI(37)E Non Convertible FF-253L Real Inverter
// ...", "... Toshiba GR-RS696WE-PMI(06) SBS-563L ...", "... Bosch 3 Star Single Door Cooler With
// Compartment CST22W33PI 226L ...", "Whirlpool Ref (71244) 215 IMPC ROY 4S INV ALPHA STEEL(P)-E".
// ---------------------------------------------------------------------------------------------

/** Whirlpool's own range words: Intellifresh / Neo / Protton are frost free, the rest direct cool. */
const WHIRLPOOL_FF = /\b(if|ifpro|neo|fp)\b/i;
const WHIRLPOOL_DC = /\b(impc|impro|imfr|genius|vmpro|icemagic|vitamagic)\b/i;

export function fridgeSpecs(name: string): FridgeSpecs | null {
  const t = name;
  const whirlpool = /^whirlpool\s+ref\b/i.test(t);
  let litres: number | null = null;
  const l = t.match(/(?:^|[\s\-(])(\d{2,3})\s?l(?:tr?s?)?\b/i);
  if (l) litres = num(l[1]);
  if (litres === null && whirlpool) {
    const rest = t.replace(/^whirlpool\s+ref\s*\(\d+\)/i, ' ');
    const w = rest.match(/(?:^|\s)(?:df)?(\d{3})(?:[a-z]{1,2})?(?=\s|$)/i);
    if (w) litres = num(w[1]);
  }

  const sbs = /\bsbs\b|side\s*by\s*side/i.test(t);
  const multi = /french\s*door|multi\s*door|\b[34]\s*door\b|cross\s*door/i.test(t);
  let cooling: 'DC' | 'FF' | null = null;
  if (/\bdc\b|\bdirect\s*cool/i.test(t)) cooling = 'DC';
  else if (
    /\bff\b|frost\s*free|fridge\s*freezer|bottom\s*freezer|free\s*standing/i.test(t) ||
    sbs ||
    multi
  )
    cooling = 'FF';
  else if (/single\s*door|mini\s*bar|\bcompact\b/i.test(t)) cooling = 'DC';
  else if (whirlpool && WHIRLPOOL_FF.test(t)) cooling = 'FF';
  else if (whirlpool && WHIRLPOOL_DC.test(t)) cooling = 'DC';
  // The maker's model code: BRD- / KRD- / MRD / MDRD / GRDN- / IRDG = direct cool ("RD"),
  // BRF- / KRF- = frost free, GR-RT / MDRT = top-mount frost free, BRS- / GR-RS = side by side,
  // BRC- / KRC- = compact (direct cool).
  else if (/\b[a-z]{0,3}rd[a-z]{0,2}-?\d/i.test(t)) cooling = 'DC';
  else if (/\b[a-z]{0,2}rf-|\b(?:gr-|md)rt\d|\bgr-rt/i.test(t)) cooling = 'FF';
  else if (/\b[a-z]{0,2}rc-/i.test(t)) cooling = 'DC';

  let door: FridgeSpecs['door'] = null;
  if (sbs) door = 'side-by-side';
  else if (multi) door = 'multi';
  else if (/double\s*door/i.test(t)) door = 'double';
  else if (/single\s*door|mini\s*bar|\bcompact\b/i.test(t)) door = 'single';
  else if (cooling === 'DC') door = 'single';
  else if (cooling === 'FF') door = 'double';

  if (litres === null && cooling === null) return null;
  const st = t.match(STAR) ?? (whirlpool ? t.match(/\b([1-5])\s?s\b/i) : null);
  return {
    kind: 'fridge',
    litres,
    cooling,
    door,
    star: st ? Number(st[1]) : null,
    inverter: /\binverter\b|\binv\b/i.test(t) ? true : null,
    convertible: /non\s*convertible/i.test(t)
      ? false
      : /convertible|\bcnv\b|\bconvert\b/i.test(t)
        ? true
        : null,
  };
}

// ---------------------------------------------------------------------------------------------
// ACs: "Air Conditioner BPL SAC 18K Fixed Speed 1.5 Ton 3 Star FS1.5T3S (BAS-F183APPW5)",
// "Air Conditioner Carrier 12K Xcel Edge EXI Wifi Inverter R32 Split AC 5 Star (CAI12CE5R34W0)",
// "Air Conditioner Vestar Window 3 Star (VAWYA123FIT)".
// ---------------------------------------------------------------------------------------------

/** Thousands of BTU/h to tons, as the makers label them (18K and 19K are both 1.5 ton). */
const BTU_TONS: Readonly<Record<number, number>> = {
  9: 0.75,
  12: 1,
  15: 1.25,
  18: 1.5,
  19: 1.5,
  22: 1.8,
  24: 2,
  30: 2.5,
  36: 3,
};

export function acSpecs(name: string): AcSpecs | null {
  const t = name;
  const ton = t.match(/\b(\d(?:\.\d{1,2})?)\s*(?:tons?|t)\b/i);
  let tons = ton ? num(ton[1]) : null;
  if (tons === null) {
    const k = t.match(/\b(\d{1,2})\s?k\b/i);
    tons = k ? (BTU_TONS[Number(k[1])] ?? null) : null;
  }
  const stated = tons !== null;
  if (tons === null) {
    // The model code in brackets starts with letters, then the thousands of BTU/h: Vestar
    // (VASYA183IF6T), Intex (INS12CU2L-2W, SAC123I), (SA12CU3CGED-BR), (SS 123TC-CB).
    const code = t.match(/\(\s*[a-z]{1,6}\s?(09|12|15|18|19|22|24)/i);
    tons = code ? (BTU_TONS[Number(code[1])] ?? null) : null;
  }
  let type: AcSpecs['type'] = null;
  if (/\bwindow\b|\bwac\b/i.test(t)) type = 'window';
  else if (/cassette/i.test(t)) type = 'cassette';
  else if (/\btower\b/i.test(t)) type = 'tower';
  else if (/portable/i.test(t)) type = 'portable';
  else if (/\bsplit\b|\bsac\b|\(sac\d/i.test(t) || stated) type = 'split';
  const st = t.match(STAR);
  const inverter = /inverter|\binv\b/i.test(t)
    ? true
    : /fixed\s*speed|\bfs\d/i.test(t)
      ? false
      : null;
  if (tons === null && type === null && st === null) return null;
  return { kind: 'ac', tons, type, star: st ? Number(st[1]) : null, inverter };
}

// ---------------------------------------------------------------------------------------------
// TVs: "Led BPL 43UHD WebOS Smart 43UC7310 Tv", "Led Sharp 40 FHD 2T-C40AB2MHCG Rich Colour LED
// TV", "Col. Mon. 32InchLed Intex 3219 TV", "Led Intex SFF4321 TV SMT (2 Years) Voice Control".
// ---------------------------------------------------------------------------------------------

const TV_SIZES = new Set([
  16, 19, 20, 22, 24, 28, 32, 39, 40, 42, 43, 48, 49, 50, 55, 58, 60, 65, 70, 75, 77, 85, 86, 98,
  100,
]);

export function tvSpecs(name: string): TvSpecs | null {
  const t = name.replace(/”/g, '"');
  let inches: number | null = null;
  const explicit = t.match(/\b(\d{2,3})\s*(?:"|''|inch|in\b|cm\b)/i);
  if (explicit) inches = num(explicit[1]);
  if (inches === null) {
    const coded = t.match(
      /\b(\d{2,3})\s?(?:hd|fhd|uhd|u|q|f|h|miniled|mini\s?led|4k)(?![a-z0-9])/i,
    );
    if (coded && TV_SIZES.has(Number(coded[1]))) inches = num(coded[1]);
  }
  if (inches === null) {
    for (const m of t.matchAll(/(?:^|\s)(\d{2,3})(?=\s|$)/g))
      if (TV_SIZES.has(Number(m[1]))) {
        inches = num(m[1]);
        break;
      }
  }
  if (inches === null) {
    // Intex, JVC, Hyundai and VG model codes start with the size: SFF4321, U5503, LT-32N385.
    const code = t.match(
      /\b(?:intex|vg|jvc|hyundai)\b.*?\b(?:[a-z]{1,4}-?)?(\d{2})\d{1,3}[a-z]*\b/i,
    );
    if (code && TV_SIZES.has(Number(code[1]))) inches = num(code[1]);
  }
  let resolution: TvSpecs['resolution'] = null;
  // BPL writes the resolution after the size (43UHD, 55U-…, 43F-…, 32H-…); VG in its model
  // code (VG32H…, VG43U…); a Mini LED set is 4K.
  if (/4k|uhd|2160p|\b\d{2}\s?u(?:[\s-]|$)|\bvg\d{2}u|mini\s?led/i.test(t)) resolution = '4K';
  else if (/fhd|full\s*hd|1080p|\b\d{2}\s?f[\s-]|\bvg\d{2}f/i.test(t)) resolution = 'FHD';
  else if (/\bhd\b|\d{2}hd\b|hd\s*ready|720p|\b\d{2}h[\s-]|\bvg\d{2}h/i.test(t)) resolution = 'HD';
  let os: string | null = null;
  if (/google|\bgtv\b/i.test(t)) os = 'Google TV';
  else if (/android/i.test(t)) os = 'Android';
  else if (/webos|\bwtv\b/i.test(t)) os = 'webOS';
  else if (/tizen/i.test(t)) os = 'Tizen';
  else if (/linux|coolita/i.test(t)) os = 'Linux';
  else if (/cloud/i.test(t)) os = 'Cloud';
  const smart = os !== null || /smart|\bsmt\b/i.test(t) ? true : null;
  const panel = /mini\s?led/i.test(t)
    ? 'Mini LED'
    : /\bqled\b/i.test(t)
      ? 'QLED'
      : /oled/i.test(t)
        ? 'OLED'
        : null;
  if (inches === null && resolution === null) return null;
  return { kind: 'tv', inches, resolution, smart, os, panel };
}

// ---------------------------------------------------------------------------------------------
// Washing machines: "Washing Machine Midea Top Load MWMTL075RP1GNMB 7.5KG ...", "... Midea Semi
// Automatic MWMSA140GDX(KG) 14.0KG ...", "... Bosch Front Load WGA254ZPIN 10.0KG ...".
// ---------------------------------------------------------------------------------------------

export function wmSpecs(name: string): WmSpecs | null {
  const t = name;
  let kg: number | null = null;
  // A washer dryer says wash/dry: "10.5/6.0KG" washes 10.5 kg.
  const k = t.match(/(\d{1,2}(?:\.\d)?)(?:\/\d{1,2}(?:\.\d)?)?\s*kg\b/i);
  if (k) kg = num(k[1]);
  else {
    // Intex writes the capacity in the model code: SA65 = 6.5 kg, WMSA72 = 7.2, FA75 = 7.5.
    const c = t.match(
      /\bintex\b.*?\b(?:wm\s*)?(?:i?wmsgd|wmsa|wmsd|wmft|wms|wma|sa|fa)(\d)(\d)(?=[a-z]|\b)/i,
    );
    if (c) kg = Number(`${c[1]}.${c[2]}`);
  }
  const machine: WmSpecs['machine'] = /washer\s*dryer/i.test(t)
    ? 'washer dryer'
    : /dryer/i.test(t)
      ? 'dryer'
      : 'washer';
  let load: WmSpecs['load'] = null;
  let auto: WmSpecs['auto'] = null;
  // Model codes: BPL BWS- / BSW- / BTW- and Intex SA, WMSA, WMS, WMSD, IWMSGD are semi
  // automatic; BPL BWT- / BFW-, Kelvinator KWF-, Intex FA and WMFT fully automatic top load.
  if (
    /semi/i.test(t) ||
    /\b(?:bws|bsw|btw|kws)-|\b(?:wm\s*)?sa\d|\bwmsa|\bwms\d|\bwmsd|\biwmsgd/i.test(t)
  ) {
    auto = 'semi';
    load = 'top';
  } else if (/front\s*load/i.test(t)) {
    auto = 'fully';
    load = 'front';
  } else if (/top\s*load|\b(?:bwt|bfw|kwf|kwt)-|\bfa\d|\bwmft/i.test(t)) {
    auto = 'fully';
    load = 'top';
  } else if (/fully/i.test(t)) auto = 'fully';
  if (machine !== 'washer') {
    load = machine === 'washer dryer' ? 'front' : null;
    auto = machine === 'washer dryer' ? 'fully' : null;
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
      return tvSpecs(itemName);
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

/** The short spec line on a similar card: "Core i5 · 16 GB · 512 GB · 15.6"", "190 L · DC · 3★ · Single door". */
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
        s.star === null ? null : `${s.star}★`,
        s.door === null ? null : DOOR[s.door],
      ];
      break;
    case 'ac':
      parts = [
        s.tons === null ? null : `${fmt(s.tons)} ton`,
        s.type === null ? null : cap(s.type),
        s.star === null ? null : `${s.star}★`,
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
      if (a.tons !== y.tons || a.type !== y.type) return null;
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

/*
 * Specs of laptops, desktops, AIOs and workstations, read from the item name (SAP has no spec
 * fields). A line-for-line port of Sales Connect's `sales_connect/it_specs.py` (PR #405): the
 * same patterns, the same order and the same labels, so a name reads the same in both systems
 * ("Core 3" is never "Core 5"). Its test cases are ported unchanged in `test/it-specs.test.ts`;
 * a change here must be made in Sales Connect too (Ruling 415).
 *
 * "Laptop HP 15-FD1652TU (Intel Core 3 100U/8Gb/512Gb Ssd/15.6" FHD/W11+Office 2024/Silver)" ->
 * processor Core 3, RAM 8 GB, storage 512 GB, graphics Integrated, screen 15.6".
 * Names keep the order processor / RAM / storage / [graphics] / screen / ..., with or without
 * brackets.
 */

/** Item group names (Item Group.item_group_name) whose items have these specs. */
export const IT_GROUPS = ['Laptop', 'Desktop', 'Aio', 'Workstation'] as const;

export const IT_FIELDS = [
  ['processor', 'Processor'],
  ['ram', 'RAM'],
  ['storage', 'Storage'],
  ['graphics', 'Graphics'],
  ['screen', 'Screen'],
] as const;

export type ItField = (typeof IT_FIELDS)[number][0];
export type ItSpecs = Record<ItField, string | null>;

/** (pattern on the lowercased text, label); the first that matches wins ("core ultra 5" before "core 5"). */
const CPU_PATTERNS: readonly [RegExp, string][] = [
  [/\bryzen\s*ai\s*max\+?\s*\d|\bai\s*max\+?\s*\d/, 'Ryzen AI Max'],
  [/\bryzen\s*ai\s*([579])\b|\bai\s*([579])\b|\bai([579])\s/, 'Ryzen AI {}'],
  [/\bcore\s*ultra\s*([3579])\b|\bultra\s*([3579])\b/, 'Core Ultra {}'],
  [/\bcore\s*i\s*([3579])\b|\bv?i([3579])(?=[\s\-/]|$)/, 'Core i{}'],
  [/\bcore\s*([3579])\b/, 'Core {}'],
  [/\bryzen\s*([3579])\b|\br([3579])-\d{4}/, 'Ryzen {}'],
];

const CPU_WORDS: readonly [string, string][] = [
  ['xeon', 'Xeon'],
  ['celeron', 'Celeron'],
  ['cdc-', 'Celeron'],
  ['pentium', 'Pentium'],
  ['athlon', 'Athlon'],
  ['snapdragon', 'Snapdragon'],
  ['mediatek', 'MediaTek'],
  ['kompanio', 'MediaTek'],
  ['n100', 'Intel N100'],
  ['n200', 'Intel N200'],
  ['apple m', 'Apple M'],
];

export const CPU_ORDER = [
  'Core 3',
  'Core 5',
  'Core 7',
  'Core Ultra 3',
  'Core Ultra 5',
  'Core Ultra 7',
  'Core Ultra 9',
  'Core i3',
  'Core i5',
  'Core i7',
  'Core i9',
  'Ryzen 3',
  'Ryzen 5',
  'Ryzen 7',
  'Ryzen 9',
  'Ryzen AI 5',
  'Ryzen AI 7',
  'Ryzen AI 9',
  'Ryzen AI Max',
] as const;

/** The groups of a match that took part (Python's `[g for g in found.groups() if g]`). */
const groupsOf = (m: RegExpMatchArray): string[] =>
  m.slice(1).filter((g): g is string => g !== undefined && g !== '');

export function processor(text: string | null | undefined): string | null {
  const t = (text ?? '').toLowerCase();
  for (const [pattern, label] of CPU_PATTERNS) {
    const found = t.match(pattern);
    if (found) {
      const number = groupsOf(found);
      return number.length > 0 ? label.replace('{}', number[0]!) : label;
    }
  }
  return CPU_WORDS.find(([word]) => t.includes(word))?.[1] ?? null;
}

/** Python's `f"{n:g}"`: at most 6 significant digits, no trailing zeros. */
const g = (n: number): string => String(Number(n.toPrecision(6)));

function size(number: string, unit: string): string {
  const n = Number.parseFloat(number);
  if (unit === 'tb') return `${g(n)} TB`;
  return n >= 1000 ? `${g(n / 1024)} TB` : `${g(n)} GB`;
}

const full = (re: RegExp, s: string): RegExpMatchArray | null => {
  const m = s.match(new RegExp(`^(?:${re.source})$`, re.flags));
  return m;
};

const STORAGE_KIND: Readonly<Record<string, string>> = { hdd: ' HDD', emmc: ' eMMC' };

const EMPTY: ItSpecs = { processor: null, ram: null, storage: null, graphics: null, screen: null };

/** {processor, ram, storage, graphics, screen}; null where the name does not say. Not a spec name: all null. */
export function itSpecs(itemName: string | null | undefined): ItSpecs {
  const text = (itemName ?? '').replace(/”/g, '"');
  const parts = text.split('/').map((p) => p.trim());
  if (parts.length < 3) return { ...EMPTY };
  let ram: string | null = null;
  let storage: string | null = null;
  let graphics: string | null = null;
  let screen: string | null = null;
  for (const part of parts.slice(1)) {
    const low = part.toLowerCase().replace(/^[ ()]+|[ ()]+$/g, '');
    let found = full(/(\d{1,3})\s*gb(\s*(ram|ddr\d\w*|lpddr\d\w*))?/, low);
    if (found && ram === null) {
      ram = `${Number.parseInt(found[1]!, 10)} GB`;
      continue;
    }
    found = low.match(/(\d+(?:\.\d+)?)\s*(gb|tb)\b(?:\s*g\d)?\s*(ssd|hdd|emmc|ufs|nvme)?/);
    if (
      found &&
      ram !== null &&
      storage === null &&
      (found[3] || full(/\d+(\.\d+)?\s*(gb|tb)/, low))
    ) {
      const kind = found[3] ?? 'ssd';
      storage = size(found[1]!, found[2]!) + (STORAGE_KIND[kind] ?? '');
      continue;
    }
    found = low.match(
      /\b(rtx|gtx)\s*-?\s*(a?\d{3,4})\s*(ti)?|(rtx|gtx)(a?\d{3,4})|\bradeon\s*rx\s*\d+\w*|\barc\s*a?\d*|\bmx\s*\d{3}/,
    );
    if (found && graphics === null) {
      if (found[1] || found[4]) {
        const kind = (found[1] ?? found[4]!).toUpperCase();
        const model = (found[2] ?? found[5]!).toUpperCase();
        graphics = `${kind} ${model}${found[3] ? ' Ti' : ''}`;
      } else {
        graphics = found[0]
          .replace(/\s+/g, '')
          .toUpperCase()
          .replace('RADEONRX', 'Radeon RX ')
          .replace('ARC', 'Arc ')
          .trim();
      }
      continue;
    }
    if (
      graphics === null &&
      storage !== null &&
      full(/\d{1,2}\s*gb(\s*(graphics|gddr\d\w*|vram))?/, low)
    ) {
      graphics = 'Dedicated';
      continue;
    }
    found = part.match(/(\d{2}(?:\.\d)?)\s*("|''|inch\b|in\b)/i);
    if (found && screen === null) {
      const n = Number.parseFloat(found[1]!);
      if (n >= 10 && n <= 35) screen = `${g(n)}"`;
    }
  }
  return {
    processor: processor(parts[0]) ?? processor(text),
    ram,
    storage,
    graphics: graphics ?? 'Integrated',
    screen,
  };
}

/** What a search can say about specs: "hp core 3 8gb" -> Core 3, 8 GB (the rest is searched as words). */
const TYPED: readonly [ItField, RegExp, string | null][] = [
  ['processor', /\bcore\s*ultra\s*([3579])\b|\bultra\s*([3579])\b/g, 'Core Ultra {}'],
  ['processor', /\bcore\s*i\s*([3579])\b|\bi([3579])\b/g, 'Core i{}'],
  ['processor', /\bcore\s*([3579])\b/g, 'Core {}'],
  ['processor', /\bryzen\s*([3579])\b|\br([3579])\b/g, 'Ryzen {}'],
  ['ram', /\b(4|8|12|16|24|32|64)\s*gb(?:\s*ram)?\b/g, '{} GB'],
  ['storage', /\b(128|256|512)\s*gb(?:\s*ssd)?\b/g, '{} GB'],
  ['storage', /\b([124])\s*tb(?:\s*ssd)?\b/g, '{} TB'],
  ['graphics', /\b(rtx|gtx)\s*(\d{4})\b/g, null],
];

/** [field, value, phrase typed] found in the search text, in TYPED order (each phrase used once). */
export function typedSpecs(text: string): [ItField, string, string][] {
  const found: [ItField, string, string][] = [];
  const taken: [number, number][] = [];
  for (const [field, pattern, label] of TYPED) {
    for (const match of text.matchAll(pattern)) {
      const start = match.index;
      const end = start + match[0].length;
      if (taken.some(([s, e]) => start < e && s < end)) continue;
      taken.push([start, end]);
      const groups = groupsOf(match);
      const value =
        label === null
          ? `${groups[0]!.toUpperCase()} ${groups[1]}`
          : label.replace('{}', groups[0]!);
      found.push([field, value, match[0]]);
    }
  }
  return found;
}

/** Order of a filter's options: processors by family, sizes by size, graphics Integrated first. */
export function optionKey(field: ItField, value: string): [number, string] {
  if (field === 'processor') {
    const i = (CPU_ORDER as readonly string[]).indexOf(value);
    return [i >= 0 ? i : CPU_ORDER.length, value];
  }
  if (field === 'ram' || field === 'storage' || field === 'screen') {
    const number = (value ?? '').match(/^[\d.]+/);
    return [number ? Number.parseFloat(number[0]) * (value.includes('TB') ? 1024 : 1) : 0, value];
  }
  return [value === 'Integrated' ? 0 : value === 'Dedicated' ? 1 : 2, value];
}

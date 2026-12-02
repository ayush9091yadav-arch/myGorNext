/**
 * Ruling 421: an item group's name as a person reads it. SAP's group names carry a tax tag
 * ("Led-TV (18%)"), hyphens for spaces ("Led-TV-Smart") and acronyms in title case ("Aio",
 * "A.C."); every screen shows them tidied: "LED TV", "LED TV Smart", "AIO", "AC". The stored
 * name (and its slug, and the spec reading that uses it) never changes; only what is shown.
 */

/** Words that are acronyms in an item group's name, shown in capitals. */
const ACRONYMS = new Set([
  'AC',
  'AIO',
  'BLDC',
  'CCTV',
  'CPU',
  'DSLR',
  'HDD',
  'HDMI',
  'IPS',
  'LCD',
  'LED',
  'NAS',
  'OLED',
  'OTG',
  'PC',
  'QLED',
  'RAM',
  'RO',
  'SMPS',
  'SSD',
  'TV',
  'UPS',
  'USB',
]);

/** A tax tag at the end of a group's name, "(18%)" or "(28 %)". */
const TAX_TAG = /\s*\(\s*\d+(?:\.\d+)?\s*%\s*\)\s*$/;

/** The group's name as shown: no tax tag, spaces for hyphens, acronyms in capitals. */
export function groupLabel(name: string): string {
  const shown = name
    .replace(TAX_TAG, '')
    // dotted acronyms: "A.C." -> "AC"
    .replace(/\b((?:[A-Za-z]\.){2,})/g, (m) => m.replace(/\./g, ''))
    .replace(/\s*-\s*/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (ACRONYMS.has(w.toUpperCase()) ? w.toUpperCase() : w))
    .join(' ');
  return shown === '' ? name.trim() : shown;
}

/**
 * Labels for groups shown side by side (chips, tiles, a filter's list), in the same order.
 * Two groups that would read the same keep their tax tag apart ("LED TV Smart" and "LED TV
 * Smart (18%)"); two that still read the same keep their SAP names.
 */
export function groupLabels(names: readonly string[]): string[] {
  const plain = names.map(groupLabel);
  const tagged = names.map((n, i) => {
    const tag = TAX_TAG.exec(n)?.[0].trim();
    return plain.filter((p) => p === plain[i]).length > 1 && tag ? `${plain[i]} ${tag}` : plain[i]!;
  });
  return tagged.map((l, i) => (tagged.filter((x) => x === l).length > 1 ? names[i]! : l));
}

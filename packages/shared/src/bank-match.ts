import { BANK_ART, type BankArt } from './bank-art.js';

/*
 * Bank names in an offer's text ("SBI Card", "BOB", "Bank of Baroda", "IDFC First Bank") to the
 * bank logos in bank-art.ts. A tolerant match: case, punctuation and the words "bank", "card(s)",
 * "credit", "debit", "limited" do not matter. A name with no logo returns null: the card shows
 * the name as a text chip.
 */

/** [logo key, the normalised names it answers to]. */
const ALIASES: readonly (readonly [string, readonly RegExp[]])[] = [
  ['axis', [/^axis$/]],
  ['hdfc', [/^hdfc$/]],
  ['sbicard', [/^sbi$/, /^sbi\s?(?:cards?)?$/, /^state\s+bank(?:\s+of\s+india)?$/]],
  ['kotak', [/^kotak(?:\s+mahindra)?$/]],
  ['bobcard', [/^bob(?:\s?card)?$/, /^bank\s+of\s+baroda$/, /^baroda$/]],
  ['indusind', [/^indus\s?ind$/]],
  ['yes', [/^yes$/]],
  ['idfc', [/^idfc(?:\s+first)?$/]],
  ['onecard', [/^one\s?card$/]],
  ['rbl', [/^rbl$/]],
  ['dbs', [/^dbs$/]],
  ['icici', [/^icici$/]],
  ['au', [/^au$/, /^au\s+small\s+finance$/]],
  ['federal', [/^federal$/]],
  ['hsbc', [/^hsbc$/]],
  ['bajaj', [/^bajaj(?:\s+(?:finance|finserv))?$/, /^bfl$/]],
  ['hdb', [/^hdb(?:\s+financial(?:\s+services)?)?$/]],
  ['tvs', [/^tvs(?:\s+credit(?:\s+services)?)?$/]],
  ['pinelabs', [/^pine\s?labs$/]],
  ['paytm', [/^paytm$/]],
  ['scapia', [/^scapia$/]],
];

const normal = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\b(?:credit|debit|cards?|bank|banks|limited|ltd|small finance sfb)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** The logo key of a bank as an offer names it, or null (SBI Card and "State Bank of India" too). */
export function bankLogoKey(name: string): string | null {
  const n = normal(name);
  if (n === '') return null;
  // "State Bank of India" loses its "bank": keep it answering to the SBI card logo
  const raw = name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  for (const [key, rx] of ALIASES) if (rx.some((r) => r.test(n) || r.test(raw))) return key;
  return null;
}

/** A bank's logo, or null. */
export const bankLogo = (name: string): (BankArt & { key: string }) | null => {
  const key = bankLogoKey(name);
  const art = key === null ? undefined : BANK_ART[key];
  return key !== null && art !== undefined ? { ...art, key } : null;
};

/** The UPI mark. */
export const upiLogo = (): (BankArt & { key: string }) | null => {
  const art = BANK_ART['upi'];
  return art ? { ...art, key: 'upi' } : null;
};

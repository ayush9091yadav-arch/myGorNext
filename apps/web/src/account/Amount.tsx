import { formatAmount, formatDrCr } from './format';

/**
 * A figure whose "Dr"/"Cr" sits in its own fixed-width slot, so right-aligned figures line up
 * on their digits whether or not they carry the suffix (an empty slot keeps the width).
 * `drcr`: always Dr/Cr (balances); otherwise only a credit says "Cr" (bucket amounts).
 */
export function Amount({ value, drcr = false }: { value: string; drcr?: boolean }) {
  const text = drcr ? formatDrCr(value) : formatAmount(value);
  const m = /^(.*?)( (?:Dr|Cr))?$/.exec(text);
  return (
    <>
      {m?.[1] ?? text}
      <span className="sfx">{m?.[2] ?? ''}</span>
    </>
  );
}

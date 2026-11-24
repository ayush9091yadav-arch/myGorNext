import { useState } from 'react';
import { payToLines, type PayTo } from '@mygronext/shared';
import { Icon } from './icons';

/**
 * Ruling 433 (review point 55): "How to pay" on Outstanding: the firm's virtual account and / or
 * UPI ID, each with Copy. Shown only when the API sends them (today it sends null: no source holds
 * them yet). No gateway, no "Pay now": the dealer pays from their own bank or UPI app.
 */
export function HowToPay({ payTo }: { payTo: PayTo | null | undefined }) {
  const lines = payToLines(payTo);
  const [copied, setCopied] = useState<string | null>(null);
  if (lines.length === 0) return null;
  const copy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
    } catch {
      setCopied(null); // no clipboard here: the value stays selectable
    }
  };
  return (
    <section className="card how-to-pay" aria-labelledby="h-how-pay">
      <h2 id="h-how-pay" className="card-title">
        How to pay
      </h2>
      <p className="htp-lead">Pay from your bank or UPI app to:</p>
      <dl className="htp-lines">
        {lines.map((l) => (
          <div key={l.key} className="htp-line">
            <dt>{l.label}</dt>
            <dd>
              <span className="htp-value">{l.value}</span>
              <button
                type="button"
                className="htp-copy"
                aria-label={`Copy ${l.label}`}
                onClick={() => void copy(l.key, l.value)}
              >
                <Icon name={copied === l.key ? 'check' : 'documents'} size={16} />
                {copied === l.key ? 'Copied' : 'Copy'}
              </button>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

import { useState } from 'react';
import type { FirmChoice } from '@mygronext/shared';

interface Props {
  firms: FirmChoice[];
  error: string;
  onPick(firmId: string): Promise<void>;
}

/** A person on more than one firm picks the one to open (they can switch later). */
export function FirmStep({ firms, error, onPick }: Props) {
  const [chosen, setChosen] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (busy || !chosen) return;
    setBusy(true);
    try {
      await onPick(chosen);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="step step-firm" aria-labelledby="t-firm">
      <h1 id="t-firm" className="title" tabIndex={-1}>
        Choose a store
      </h1>
      <p className="lede">You can switch stores later from the menu.</p>
      <fieldset className="firms">
        <legend className="label">Your stores</legend>
        {firms.map((f) => (
          <label key={f.id} className="firm">
            <input
              type="radio"
              name="firm"
              value={f.id}
              checked={chosen === f.id}
              onChange={() => setChosen(f.id)}
            />
            {f.name}
          </label>
        ))}
      </fieldset>
      <p className={`msg${error ? ' bad' : ''}`} role="status">
        {error}
      </p>
      <button
        className={`btn primary${busy ? ' busy' : ''}`}
        type="button"
        disabled={!chosen}
        aria-busy={busy ? 'true' : undefined}
        onClick={() => void go()}
      >
        <span className="btn-label">Continue</span>
        <span className="spin" aria-hidden="true" />
      </button>
    </section>
  );
}

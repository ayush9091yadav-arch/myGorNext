import { useEffect, useState } from 'react';
import { NOTIFICATIONS_OFF_WORDS } from '@mygronext/shared';
import { loadPush, turnOn, type PushSwitchState } from '../push/push';

type Note = 'blocked' | 'unsupported' | 'failed' | null;

const NOTES: Record<Exclude<Note, null>, string> = {
  blocked:
    "Notifications are blocked in this browser. Allow them in the browser's site settings, then turn them on here.",
  unsupported: 'This browser cannot get notifications.',
  failed: NOTIFICATIONS_OFF_WORDS.failed,
};

/**
 * Owner 04-12-2026: the partner has no notification settings. The one thing left is this line,
 * shown only while this browser's permission is off: "Notifications are off in this browser -
 * Turn on". Nothing at all while they are on or this browser cannot get them.
 */
export function PushOffLine() {
  const [state, setState] = useState<PushSwitchState | 'loading'>('loading');
  const [note, setNote] = useState<Note>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void loadPush().then((r) => live && setState(r.state));
    return () => {
      live = false;
    };
  }, []);

  if (state !== 'off' && state !== 'blocked') return null;

  const turn = async () => {
    if (busy) return;
    setBusy(true);
    setNote(null);
    try {
      const r = await turnOn();
      if (r === 'on') setState('on');
      else {
        if (r === 'blocked') setState('blocked');
        setNote(r);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mod push-off" aria-label="Notifications on this browser">
      <p className="push-off-line">
        <span>{NOTIFICATIONS_OFF_WORDS.browser}</span>{' '}
        <button type="button" className="link" disabled={busy} onClick={() => void turn()}>
          {NOTIFICATIONS_OFF_WORDS.turnOn}
        </button>
      </p>
      {note !== null && (
        <p
          className={note === 'failed' ? 'msg bad' : 'msg push-note'}
          role={note === 'failed' ? 'alert' : 'status'}
        >
          {NOTES[note]}
        </p>
      )}
    </section>
  );
}

import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { istToday } from '@mygronext/shared';

/** Milliseconds from `now` to the next IST midnight (IST is UTC+5:30, no daylight saving). */
export function msToIstMidnight(now: number): number {
  const IST = 330 * 60_000;
  const DAY = 86_400_000;
  const intoDay = (now + IST) % DAY;
  return DAY - intoDay;
}

/**
 * Today's IST date ("2026-12-09"), kept current (deep review 09-12-2026, notes): it moves at IST
 * midnight while the app stays open, and is read again when the app comes back to the front.
 * "Due today" / "Due in n d" on Home never stay a day behind.
 */
export function useIstToday(): string {
  const [today, setToday] = useState(() => istToday(new Date()));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const check = () => setToday(istToday(new Date()));
    const arm = () => {
      if (timer !== null) clearTimeout(timer);
      // a second past midnight, so the new day has begun
      timer = setTimeout(
        () => {
          check();
          arm();
        },
        msToIstMidnight(Date.now()) + 1000,
      );
    };
    arm();
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') {
        check();
        arm();
      }
    });
    return () => {
      if (timer !== null) clearTimeout(timer);
      sub.remove();
    };
  }, []);
  return today;
}

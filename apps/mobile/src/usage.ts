import { useEffect } from 'react';
import { z } from 'zod';
import {
  USAGE_PENDING_KEY,
  UsageQueue,
  listViewEvents,
  type ClientEventKind,
  type ClientUsageEvent,
  type ListQuery,
  type QueuedUsageEvent,
  type UsageSendResult,
  type BrandStoreSection,
} from '@mygronext/shared';
import { ApiError, apiPost } from './api/client';
import { queryCache } from './offline/cache';

/**
 * Ruling 398: the app's usage events. Views are recorded when a screen is actually shown (never
 * from a read or a fetch ahead), wait on the phone with the encrypted saved copies (Ruling 396;
 * key USAGE_PENDING_KEY, at most 200, the oldest dropped) while offline, and go in batches to
 * POST /v1/events once online. Log out, any 401 and a firm switch wipe them with every other
 * saved copy. There is no opt-out (owner): the privacy notice says recording is part of the
 * service.
 */
export async function sendUsage(events: ClientUsageEvent[]): Promise<UsageSendResult> {
  try {
    await apiPost('/events', { events }, z.unknown());
    return 'sent';
  } catch (err) {
    if (err instanceof ApiError && (err.code === 'network' || err.status === 429)) return 'retry';
    return 'drop';
  }
}

export const usage = new UsageQueue({
  send: sendUsage,
  store: {
    load: () => {
      const d = queryCache.peek<QueuedUsageEvent[]>(USAGE_PENDING_KEY)?.data;
      return Array.isArray(d) ? d : [];
    },
    save: (events) => {
      if (events.length === 0) queryCache.remove(USAGE_PENDING_KEY);
      else queryCache.set(USAGE_PENDING_KEY, { data: events });
    },
  },
});

export function recordUsage(
  kind: ClientEventKind,
  subjectId?: string,
  section?: BrandStoreSection,
): void {
  usage.record(kind, subjectId, section);
  if (usage.size() >= 20 && !queryCache.getStatus().offline) void usage.flush();
}

/** Records the view once when the screen shows (and again when its subject changes). */
export function useUsageView(kind: ClientEventKind, subjectId?: string | null): void {
  useEffect(() => {
    if (subjectId === null) return;
    recordUsage(kind, subjectId);
  }, [kind, subjectId]);
}

/** A product list's views (its category, groups and brands), once per filter shown. */
export function useListView(q: ListQuery): void {
  const key = JSON.stringify(listViewEvents(q));
  useEffect(() => {
    for (const e of JSON.parse(key) as { kind: ClientEventKind; subjectId: string }[])
      recordUsage(e.kind, e.subjectId);
  }, [key]);
}

/**
 * While signed in: send what waits every 30 seconds and as soon as the app is back online.
 * Returns the stop.
 */
export function startUsageFlush(): () => void {
  const go = () => {
    if (!queryCache.getStatus().offline && usage.size() > 0) void usage.flush();
  };
  const t = setInterval(go, 30_000);
  const off = queryCache.subscribeStatus(go);
  go();
  return () => {
    clearInterval(t);
    off();
  };
}

import { useCallback, useEffect, useState } from 'react';
import {
  ANNOUNCEMENT_PATH,
  type Announcement,
  type AnnouncementLink,
  AnnouncementResponse,
  INVALIDATES,
} from '@mygronext/shared';
import { z } from 'zod';
import { apiPost } from '../api/client';
import { brandHash, productHash } from '../catalogue/useCatalogue';
import { useUsageView } from '../usage';
import { Icon } from './icons';
import { queryCache, useAccountQuery } from './useAccountQuery';

/**
 * Ruling 411: the announcement bar, one thin line under the firm ("Deliver to") row on Home and
 * Shop, Amazon style. One at a time (the API picks: urgent first). Urgent is amber with a red
 * bell, normal a light grey. The × closes it for this person on every device (the server keeps
 * it); the text is a link when the announcement has one. The bar asks again every 5 minutes, so
 * a withdrawn one leaves at the next poll.
 */

export const ANNOUNCEMENT_POLL_MS = 5 * 60_000;

/** The page an announcement's link opens (the shell's hash routes). */
export function announcementHref(l: AnnouncementLink): string {
  switch (l.target) {
    case 'product':
      return productHash(l.id);
    case 'offer':
      return `#offer/${l.id}`;
    case 'brand':
      // Ruling 418: the brand's store.
      return brandHash(l.slug);
    case 'letter':
      return `#letter/${l.id}`;
    case 'orders':
      return '#orders';
    case 'outstanding':
      return '#outstanding';
    case 'help':
      return `#${l.page}`;
  }
}

/** Pure: the bar, or nothing. */
export function AnnouncementBarView({
  item,
  onClose,
}: {
  item: Announcement | null;
  onClose: () => void;
}) {
  if (item === null) return null;
  const urgent = item.priority === 'urgent';
  return (
    <div
      className={urgent ? 'ann-bar ann-urgent' : 'ann-bar'}
      role="region"
      aria-label={urgent ? 'Urgent announcement' : 'Announcement'}
    >
      <div className="ann-in">
        <Icon name="bell" size={18} className="ann-ic" />
        {item.link !== null ? (
          <a className="ann-text" href={announcementHref(item.link)}>
            {item.text}
            <span className="ann-go" aria-hidden="true">
              ›
            </span>
          </a>
        ) : (
          <p className="ann-text">{item.text}</p>
        )}
        <button type="button" className="ann-x" aria-label="Close announcement" onClick={onClose}>
          <span aria-hidden="true">×</span>
        </button>
      </div>
    </div>
  );
}

/** POST /v1/announcements/:id/dismiss (204). */
export const dismissAnnouncement = (id: string): Promise<unknown> =>
  apiPost(`/announcements/${id}/dismiss`, {}, z.unknown());

/** The current announcement for this person, with its × and its view event. */
export function AnnouncementBar() {
  const q = useAccountQuery(ANNOUNCEMENT_PATH, AnnouncementResponse);
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const raw = q.state === 'ok' || q.state === 'stale' ? (q.data ?? null) : null;
  const item = raw !== null && !closed.has(raw.id) ? raw : null;
  useUsageView('announcement_view', item?.id ?? null);
  useEffect(() => {
    const timer = setInterval(
      () => queryCache.invalidate(...INVALIDATES.announcementDismissed),
      ANNOUNCEMENT_POLL_MS,
    );
    return () => clearInterval(timer);
  }, []);
  const close = useCallback(() => {
    if (item === null) return;
    const id = item.id;
    // Gone at once; the server keeps it for the web and the phone.
    setClosed((c) => new Set(c).add(id));
    dismissAnnouncement(id).then(
      () => queryCache.invalidate(...INVALIDATES.announcementDismissed),
      () => undefined,
    );
  }, [item]);
  return <AnnouncementBarView item={item} onClose={close} />;
}

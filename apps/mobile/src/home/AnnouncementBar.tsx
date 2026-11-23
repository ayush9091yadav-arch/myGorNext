import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  ANNOUNCEMENT_PATH,
  type Announcement,
  type AnnouncementLink,
  AnnouncementResponse,
  INVALIDATES,
} from '@mygronext/shared';
import { z } from 'zod';
import { Icon } from '../account/icons';
import { useAccountQuery } from '../account/useAccountQuery';
import { request } from '../api/client';
import { queryCache } from '../offline/cache';
import { useUsageView } from '../usage';
import { fontFamily, t, TARGET } from '../theme';

/**
 * Ruling 411: the announcement bar, one thin line under "Deliver to" on Home and Shop, Amazon
 * style. One at a time (the API picks: urgent first). Urgent is amber with a red bell, normal a
 * light grey. The × closes it for this person on every device (the server keeps it); a tap opens
 * its link when it has one. A saved copy shows offline (Ruling 396); the bar asks again every 5
 * minutes, so a withdrawn one leaves at the next poll.
 */

export const ANNOUNCEMENT_POLL_MS = 5 * 60_000;

/** Pure: the bar, or nothing. `onOpen` undefined (or no link) = text only. */
export function AnnouncementBarView({
  item,
  onOpen,
  onClose,
}: {
  item: Announcement | null;
  onOpen?: ((l: AnnouncementLink) => void) | undefined;
  onClose: () => void;
}) {
  if (item === null) return null;
  const urgent = item.priority === 'urgent';
  const link = item.link !== null && onOpen ? item.link : null;
  const body = (
    <>
      <Icon name="bell" size={16} color={urgent ? t.red700 : t.ink600} />
      <Text style={[s.text, urgent && s.textUrgent]} numberOfLines={2}>
        {item.text}
      </Text>
      {link && (
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Icon name="chevron" size={14} color={t.ink700} />
        </View>
      )}
    </>
  );
  return (
    <View style={[s.bar, urgent ? s.urgent : s.normal]} accessibilityLiveRegion="polite">
      {link ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${urgent ? 'Urgent: ' : ''}${item.text}. Open`}
          onPress={() => onOpen?.(link)}
          style={s.main}
        >
          {body}
        </Pressable>
      ) : (
        <View
          style={s.main}
          accessible
          accessibilityLabel={`${urgent ? 'Urgent: ' : ''}${item.text}`}
        >
          {body}
        </View>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Close announcement"
        hitSlop={8}
        onPress={onClose}
        style={s.close}
      >
        <Icon name="close" size={16} color={t.ink700} />
      </Pressable>
    </View>
  );
}

/** POST /v1/announcements/:id/dismiss (204). */
export const dismissAnnouncement = (id: string): Promise<unknown> =>
  request('POST', `/announcements/${id}/dismiss`, z.unknown(), {});

/** The current announcement for this person, with its × and its view event. */
export function AnnouncementBar({ onOpen }: { onOpen?: (l: AnnouncementLink) => void }) {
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
    // Gone at once; the server keeps it for the web and the phone. Offline, it comes back at the
    // next open until the × reaches the server (nothing waits to be sent).
    setClosed((c) => new Set(c).add(id));
    dismissAnnouncement(id).then(
      () => queryCache.invalidate(...INVALIDATES.announcementDismissed),
      () => undefined,
    );
  }, [item]);
  return <AnnouncementBarView item={item} onOpen={onOpen} onClose={close} />;
}

const s = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: TARGET,
    paddingLeft: 12,
    paddingRight: 4,
    borderBottomWidth: 1,
  },
  normal: { backgroundColor: t.tile, borderBottomColor: t.line200 },
  urgent: { backgroundColor: t.amber100, borderBottomColor: t.amber500 },
  main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: TARGET },
  text: { flexShrink: 1, fontFamily: fontFamily.regular, fontSize: 13, color: t.ink900 },
  textUrgent: { fontFamily: fontFamily.medium },
  close: { width: TARGET, height: TARGET, alignItems: 'center', justifyContent: 'center' },
});

import { useCallback, useEffect, useState } from 'react';
import { AppState, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../ui/Press';
import { SheetModal, SheetOutside, SheetPanel, SheetPresence, SheetScrim } from '../ui/Sheet';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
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
import { fontFamily, r, t, TARGET } from '../theme';
import { Btn } from '../ordering/ui';
import { SHEET_MAX } from '../ui/layout';
import { pressedFx } from '../ui/ds';

/**
 * Ruling 411: the announcement bar, one thin line under "Deliver to" on Home and Shop, Amazon
 * style. One at a time (the API picks: urgent first). Urgent is amber with a red bell, normal a
 * light grey. The × closes it for this person on every device (the server keeps it); a tap opens
 * its link when it has one. A saved copy shows offline (Ruling 396); the bar asks again every 5
 * minutes (only while the app is in front), so a withdrawn one leaves at the next poll.
 *
 * UX review 09-12-2026, H1: the bar keeps two lines, so a long notice was cut with no way to
 * read the rest. Tapping the text opens a sheet with the full notice (and its link as a button);
 * the chevron of a linked notice still opens the link at once.
 */

export const ANNOUNCEMENT_POLL_MS = 5 * 60_000;

/**
 * Pure: the bar, or nothing. `onOpen` undefined (or no link) = no link. `onMore` (H1): the text
 * is a button that opens the full notice; absent, the text is plain (a linked notice's text then
 * opens the link, as before).
 */
export function AnnouncementBarView({
  item,
  onOpen,
  onClose,
  onMore,
}: {
  item: Announcement | null;
  onOpen?: ((l: AnnouncementLink) => void) | undefined;
  onClose: () => void;
  onMore?: (() => void) | undefined;
}) {
  if (item === null) return null;
  const urgent = item.priority === 'urgent';
  const link = item.link !== null && onOpen ? item.link : null;
  const said = `${urgent ? 'Urgent: ' : ''}${item.text}`;
  const text = (
    <>
      {/* v3 audit: the bell kept its 16 pt; in the row it was squeezed to a sliver by long text */}
      <View style={s.bell}>
        <Icon name="bell" size={16} color={urgent ? t.red700 : t.ink600} />
      </View>
      {/* Home preview (owner 11-12-2026): one slim line; a tap reads the whole notice */}
      <Text style={[s.text, urgent && s.textUrgent]} numberOfLines={1}>
        {item.text}
      </Text>
    </>
  );
  const chevron = (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Icon name="chevron" size={14} color={t.ink700} />
    </View>
  );
  return (
    <View style={[s.bar, urgent ? s.urgent : s.normal]} accessibilityLiveRegion="polite">
      {onMore ? (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${said}. Read the full notice`}
            onPress={onMore}
            style={({ pressed }) => [s.main, pressed && pressedFx]}
          >
            {text}
          </Pressable>
          {link && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${said}. Open`}
              onPress={() => onOpen?.(link)}
              style={({ pressed }) => [s.go, pressed && pressedFx]}
            >
              {chevron}
            </Pressable>
          )}
        </>
      ) : link ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${said}. Open`}
          onPress={() => onOpen?.(link)}
          style={({ pressed }) => [s.main, pressed && pressedFx]}
        >
          {text}
          {chevron}
        </Pressable>
      ) : (
        <View style={s.main} accessible accessibilityLabel={said}>
          {text}
        </View>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Close announcement"
        hitSlop={8}
        onPress={onClose}
        style={({ pressed }) => [s.close, pressed && pressedFx]}
      >
        <Icon name="close" size={16} color={t.ink700} />
      </Pressable>
    </View>
  );
}

/** The words of a notice's link button in the full-notice sheet. */
export function linkLabel(l: AnnouncementLink): string {
  switch (l.target) {
    case 'product':
      return 'See the product';
    case 'offer':
      return 'See the offer';
    case 'brand':
      return 'See the brand';
    case 'letter':
      return 'Read the letter';
    case 'orders':
      return 'Go to Your orders';
    case 'outstanding':
      return 'Go to Total Receivable';
    default:
      return 'Open';
  }
}

/** H1, pure: the full notice in a bottom sheet, its link as a button, and Close. */
export function AnnouncementSheetView({
  item,
  onOpen,
  onClose,
  bottom = 0,
}: {
  item: Announcement;
  onOpen?: ((l: AnnouncementLink) => void) | undefined;
  onClose: () => void;
  bottom?: number;
}) {
  const urgent = item.priority === 'urgent';
  const link = item.link !== null && onOpen ? item.link : null;
  return (
    <SheetModal onRequestClose={onClose}>
      <SheetScrim style={s.scrim}>
        <SheetOutside style={s.outside} onClose={onClose} />
        <SheetPanel
          style={[s.sheet, { paddingBottom: 16 + bottom }]}
          onClose={onClose}
          accessibilityViewIsModal
        >
          <View style={s.head}>
            <Icon name="bell" size={18} color={urgent ? t.red700 : t.ink600} />
            <Text style={s.title} accessibilityRole="header">
              {urgent ? 'Important notice' : 'Notice'}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close"
              onPress={onClose}
              style={({ pressed }) => [s.x, pressed && pressedFx]}
            >
              <Icon name="close" size={22} color={t.ink900} />
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={s.sheetBody}>
            <Text style={s.full} selectable>
              {item.text}
            </Text>
            {link && (
              <Btn
                label={linkLabel(link)}
                tone="gold"
                onPress={() => {
                  onClose();
                  onOpen?.(link);
                }}
              />
            )}
          </ScrollView>
        </SheetPanel>
      </SheetScrim>
    </SheetModal>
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
  const [full, setFull] = useState(false);
  const insets = useSafeAreaInsets();
  useUsageView('announcement_view', item?.id ?? null);
  useEffect(() => {
    // Deep review (notes): no poll while the app is in the background.
    const timer = setInterval(() => {
      if (AppState.currentState === 'active')
        queryCache.invalidate(...INVALIDATES.announcementDismissed);
    }, ANNOUNCEMENT_POLL_MS);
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
  return (
    <>
      <AnnouncementBarView
        item={item}
        onOpen={onOpen}
        onClose={close}
        onMore={() => setFull(true)}
      />
      <SheetPresence show={full && item !== null}>
        {full && item !== null && (
          <AnnouncementSheetView
            item={item}
            onOpen={onOpen}
            onClose={() => setFull(false)}
            bottom={insets.bottom}
          />
        )}
      </SheetPresence>
    </>
  );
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
  bell: { flexShrink: 0 },
  close: { width: TARGET, height: TARGET, alignItems: 'center', justifyContent: 'center' },
  go: { width: 32, height: TARGET, alignItems: 'center', justifyContent: 'center' },
  scrim: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15,17,17,0.45)' },
  outside: { flex: 1 },
  sheet: {
    maxHeight: '80%',
    width: '100%',
    maxWidth: SHEET_MAX,
    alignSelf: 'center',
    paddingTop: 8,
    borderTopLeftRadius: r.sheet,
    borderTopRightRadius: r.sheet,
    backgroundColor: t.surface,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 16, paddingRight: 4 },
  title: { flex: 1, fontFamily: fontFamily.bold, fontSize: 18, color: t.ink900 },
  x: { width: TARGET, height: TARGET, alignItems: 'center', justifyContent: 'center' },
  sheetBody: { gap: 16, paddingHorizontal: 16, paddingTop: 4 },
  full: { fontFamily: fontFamily.regular, fontSize: 16, lineHeight: 24, color: t.ink900 },
});

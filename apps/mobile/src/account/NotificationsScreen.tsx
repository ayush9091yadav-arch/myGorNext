import { TEXT_CAP } from '../ui/ds';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useReadable } from '../ui/Readable';
import { setAppBadge } from '../push/push';
import { AppState, StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../ui/Press';
import { EdgeList, Band } from '../ui/Bleed';
import {
  NotificationCountResponse,
  NotificationsResponse,
  bellCount,
  INVALIDATES,
  type Notification,
  type Me,
  type NotificationLink,
} from '@mygronext/shared';
import { apiGet, apiPost } from '../api/client';
import { BackRow } from '../shop/ui';
import { fontFamily, t, TARGET } from '../theme';
import { Icon, type IconName } from './icons';
import { HelpCard, Sheet, SheetPart, istParts } from './ui';
import { PushReminder } from '../push/PushReminder';
import { useAccountQuery } from './useAccountQuery';
import { queryCache } from '../offline/cache';
import { recordUsage } from '../usage';
import { SkeletonListRows } from '../ui/Skeleton';
import { pressedFx } from '../ui/ds';

/** Stable props for the line (its effect keys on them). */
const PUSH_ON = { push: true } as const;

/** As on the web (Ruling 195): asked on open and every 60 seconds while the app is in front. */
export const BELL_POLL_MS = 60_000;

/**
 * The unread count for the band's bell. Memory only; the signed-in tree remounts on a firm switch
 * and sign-out, so the count goes with it. A failed ask keeps the last count, never an error.
 */
export function useUnreadCount(): [number, (n: number) => void, () => void] {
  const [n, setNState] = useState(0);
  // Ruling 458: whenever the count is known, the app icon shows it too.
  const setN = useCallback((v: number) => {
    setNState(v);
    void setAppBadge(v);
  }, []);
  const askRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    let live = true;
    const ask = () => {
      if (AppState.currentState !== 'active') return;
      apiGet('/notifications/count', NotificationCountResponse).then(
        (x) => live && setN(x.data.unread),
        () => undefined,
      );
    };
    askRef.current = ask;
    ask();
    const timer = setInterval(ask, BELL_POLL_MS);
    const sub = AppState.addEventListener('change', (st) => st === 'active' && ask());
    return () => {
      live = false;
      clearInterval(timer);
      sub.remove();
    };
  }, [setN]);
  // Plan 15 (Ruling 320): a push while the app is in front asks again at once.
  const askNow = useCallback(() => askRef.current(), []);
  return [n, setN, askNow];
}

/** The bell before "Call GroNext": the count as a badge ("9+" past 9), none at 0. Pure. */
export function BellButton({ count, onPress }: { count: number; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        count > 0 ? `Notifications, ${count > 9 ? 'more than 9' : count} unread` : 'Notifications'
      }
      onPress={onPress}
      // L4 (UX review 09-12-2026): the 40 pt bell reaches 48 pt to the finger
      hitSlop={4}
      style={({ pressed }) => [n.bell, pressed && pressedFx]}
    >
      <Icon name="bell" size={22} />
      {count > 0 && (
        <View style={n.badge} importantForAccessibility="no-hide-descendants">
          <Text maxFontSizeMultiplier={TEXT_CAP.tight} style={n.badgeText}>
            {bellCount(count)}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

const GLYPH: Readonly<Record<Notification['kind'], IconName>> = {
  invoice: 'invoice',
  credit_note: 'creditNote',
  receipt: 'receipt',
  offer: 'shop',
  launch: 'shop',
  dispatched: 'documents',
  delivered: 'check',
  // Plan 13 (Ruling 259): an order notice.
  order: 'cart',
  issue: 'help',
  letter: 'letter',
  // Schemes and broadcasts (the screens for them are built separately).
  scheme: 'percent',
  broadcast: 'bell',
};

const when = (iso: string) => {
  const p = istParts(iso);
  return `${p.date}, ${p.time}`;
};

/** The list: title, words and time; unread ones bold with an amber dot. Pure, for tests. */
export function NotificationList({
  items,
  onOpen,
  firmName,
}: {
  items: readonly Notification[];
  onOpen: (i: Notification) => void;
  firmName: string;
}) {
  if (items.length === 0)
    return (
      <Text style={n.meta}>
        Nothing new for {firmName}. New invoices, credit notes and brand news show here.
      </Text>
    );
  return (
    <View>
      {items.map((i, k) => (
        <NotificationRow key={i.id} i={i} sep={k > 0} onOpen={onOpen} />
      ))}
    </View>
  );
}

/** One notice of the list (F9: also a row of the screen's virtualised list). */
export function NotificationRow({
  i,
  sep,
  onOpen,
}: {
  i: Notification;
  sep: boolean;
  onOpen: (i: Notification) => void;
}) {
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${i.read ? '' : 'Unread: '}${i.title}. ${i.body}`}
      onPress={() => onOpen(i)}
      style={({ pressed }) => [n.row, sep && n.rowSep, pressed && pressedFx]}
    >
      <View style={[n.ic, !i.read && n.icUnread]}>
        <Icon name={GLYPH[i.kind]} size={20} color={i.read ? t.ink700 : t.ink900} />
      </View>
      <View style={n.grow}>
        <Text style={[n.title, !i.read && n.titleUnread]}>{i.title}</Text>
        <Text style={n.body}>{i.body}</Text>
        <Text style={n.meta}>{when(i.at)}</Text>
      </View>
      {!i.read && <View style={n.dot} />}
    </Pressable>
  );
}

/**
 * Notifications (Rulings 189, 195), opened from the bell, under the Home tab: the newest 50 of
 * the last 90 days for this firm and person, only the kinds this role may see, never an amount.
 * Opening one marks it read and goes to its screen.
 */
/** Plan 15 (Ruling 326): the notice a tapped push names, if the list still has it. */
export function noticeToOpen(
  items: readonly Notification[],
  openId: string | null,
): Notification | null {
  return openId === null ? null : (items.find((i) => i.id === openId) ?? null);
}

export function NotificationsScreen({
  firmName,
  push = false,
  me,
  openId = null,
  onOpened,
  onBack,
  onGo,
  onUnread,
}: {
  firmName: string;
  /** Plan 15: push is offered on this phone (features.push). */
  push?: boolean;
  /** Who is signed in: the reminder's session rule (reminder.ts) reads it. */
  me?: Pick<Me, 'brandView'>;
  /** A tapped push: opened once the list has loaded, as a row tap does. */
  openId?: string | null;
  onOpened?: () => void;
  onBack: () => void;
  onGo: (l: NotificationLink) => void;
  onUnread: (n: number) => void;
}) {
  const readable = useReadable();
  const q = useAccountQuery('/notifications', NotificationsResponse);
  const [read, setRead] = useState<ReadonlySet<string>>(new Set());
  const [allRead, setAllRead] = useState(false);
  const [error, setError] = useState('');
  const items = (q.data?.items ?? []).map((i) =>
    allRead || read.has(i.id) ? { ...i, read: true } : i,
  );
  const unread = items.filter((i) => !i.read).length;

  const open = (i: Notification) => {
    // Ruling 398: which notice was opened (the API keeps only its kind).
    recordUsage('notification_open', i.id);
    if (!i.read) {
      setRead((s) => new Set(s).add(i.id));
      apiPost('/notifications/read', { ids: [i.id] }, NotificationCountResponse).then(
        (x) => {
          // Ruling 396: the saved list re-reads, so a re-open never shows it unread again.
          queryCache.invalidate(...INVALIDATES.notificationsRead);
          onUnread(x.data.unread);
        },
        () => undefined,
      );
    }
    onGo(i.link);
  };
  const pending = useRef(openId);
  pending.current = openId;
  useEffect(() => {
    if (pending.current === null || q.state !== 'ok') return;
    const hit = noticeToOpen(items, pending.current);
    pending.current = null;
    onOpened?.();
    if (hit !== null) open(hit);
  }, [q.state, openId]);

  const markAll = async () => {
    setError('');
    try {
      const x = await apiPost('/notifications/read', { all: true }, NotificationCountResponse);
      setAllRead(true);
      queryCache.invalidate(...INVALIDATES.notificationsRead);
      onUnread(x.data.unread);
    } catch {
      setError('They were not marked as read. Try again.');
    }
  };

  // Deep review F9: the notices as a virtualised list (FlatList); one white sheet around them.
  const rows = q.state === 'ok' ? items : [];
  return (
    <EdgeList
      style={n.scroll}
      contentContainerStyle={readable(n.content)}
      data={rows}
      keyExtractor={(i) => i.id}
      initialNumToRender={12}
      renderItem={({ item, index }) => (
        <SheetPart roomy first={index === 0}>
          <NotificationRow i={item} sep={index > 0} onOpen={open} />
        </SheetPart>
      )}
      ListHeaderComponent={
        <View style={[n.stack, rows.length > 0 && n.stackGap]}>
          <BackRow join label="Home" onPress={onBack} />
          <Band style={n.head}>
            <Text style={n.h1} accessibilityRole="header">
              Notifications
            </Text>
            {unread > 0 && (
              <Pressable
                accessibilityRole="button"
                onPress={() => void markAll()}
                style={({ pressed }) => [n.all, pressed && pressedFx]}
              >
                <Text style={n.allText}>Mark all as read</Text>
              </Pressable>
            )}
          </Band>
          {error !== '' && (
            <Text style={[n.bad, n.pad]} accessibilityRole="alert">
              {error}
            </Text>
          )}
          {/* owner 08-12-2026: the gentle reminder, while this phone is not registered for push */}
          {push && me !== undefined && (
            <PushReminder surface="notifications" me={me} features={PUSH_ON} />
          )}
          {rows.length === 0 && (
            <Sheet label="Your notifications">
              {q.state === 'ok' ? (
                <NotificationList items={items} onOpen={open} firmName={firmName} />
              ) : q.state === 'loading' ? (
                <SkeletonListRows rows={4} thumb={false} figure={false} />
              ) : (
                <View style={n.settings}>
                  <Text style={n.meta}>Notifications did not load.</Text>
                  <Pressable
                    accessibilityRole="button"
                    onPress={q.retry}
                    style={({ pressed }) => [n.all, pressed && pressedFx]}
                  >
                    <Text style={n.allText}>Try again</Text>
                  </Pressable>
                </View>
              )}
            </Sheet>
          )}
        </View>
      }
      ListFooterComponent={
        <>
          {rows.length > 0 && <SheetPart roomy last />}
          <View style={[n.stack, n.foot]}>
            <View style={n.pad}>
              <HelpCard />
            </View>
          </View>
        </>
      }
    />
  );
}

const n = StyleSheet.create({
  // Owner 27-11 ("the top icons are big"): a 22 pt bell in a 40 pt target
  bell: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  badge: {
    position: 'absolute',
    top: 2,
    right: 0,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: t.surface,
    backgroundColor: t.amber500,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontFamily: fontFamily.bold, fontSize: 12, color: t.ink900 },
  scroll: { flex: 1, backgroundColor: t.floor },
  content: { paddingBottom: 24 },
  // F9: the list's cells cannot share a gap; the head and the foot keep the page's 8
  stack: { gap: 8 },
  stackGap: { paddingBottom: 8 },
  foot: { paddingTop: 8 },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: t.line300,
    backgroundColor: t.surface,
  },
  h1: { fontFamily: fontFamily.bold, fontSize: 22, lineHeight: 28, color: t.ink900 },
  all: { minHeight: TARGET, justifyContent: 'center' },
  allText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.link },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 12 },
  rowSep: { borderTopWidth: 1, borderTopColor: t.line200 },
  // home-hero redesign (owner 11-12-2026): the kind's icon alone, no tinted circle behind it;
  // unread is the bold title and the orange dot
  ic: {
    width: 24,
    height: 24,
    marginTop: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  icUnread: {},
  grow: { flex: 1, gap: 2 },
  title: { fontFamily: fontFamily.medium, fontSize: 16, lineHeight: 22, color: t.ink900 },
  titleUnread: { fontFamily: fontFamily.bold },
  body: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 21, color: t.ink700 },
  meta: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: t.ink600 },
  dot: { width: 10, height: 10, marginTop: 6, borderRadius: 5, backgroundColor: t.amber500 },
  settings: { gap: 10 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  good: { fontFamily: fontFamily.medium, fontSize: 14, color: t.green700 },
  bad: { fontFamily: fontFamily.medium, fontSize: 14, color: t.red700 },
  pad: { paddingHorizontal: 16 },
});

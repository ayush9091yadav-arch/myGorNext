import { PressScale } from '../ui/PressScale';
import { MOTION } from '../ui/motion';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useReadable } from '../ui/Readable';
import { Image, StyleSheet, Text, View, type ScrollViewInstance } from 'react-native';
import { confirmNative } from '../ui/confirm';
import { SkeletonListRows } from '../ui/Skeleton';
import { Pressable } from '../ui/Press';
import { EdgeScroll, Band } from '../ui/Bleed';
import { z } from 'zod';
import logo from '../../assets/brand/mygronext-lockup-light.png';
import {
  DeviceList,
  DocumentsResponse,
  OutstandingResponse,
  formatDmy,
  formatDrCr,
  formatInr,
  toPaise,
  type Device,
  type DocumentRow,
  type Me,
  deviceName,
  ACCOUNT_DELETION_TITLE,
  AccountDeletionState,
  deletionRowNote,
  OPENING_CHEQUES_LABEL,
} from '@mygronext/shared';
import { ApiError, apiDelete, apiGet, apiPost } from '../api/client';
import { cardShadow, fontFamily, r, t, TARGET } from '../theme';
import { Icon, type IconName } from './icons';
import { OrdersRail } from '../ordering/OrdersRail';
import { YouBuyAgain } from '../shop/HomeRails';
import { RecentRows } from '../shop/RecentRows';
import type { ShopRoute } from '../shop/model';
import { MyOrderIssues } from '../ordering/OrderHelp';
import { DeliveryChip } from './DocumentDetail';
import {
  documentsPath,
  periodBounds,
  youButtons,
  YOU_BUTTON_LABEL,
  type Dest,
  type YouButton,
} from './model';
import { TeamSheet } from './Team';
import { useAccountQuery } from './useAccountQuery';
import { HelpCard, SectionHeader, Sheet, TypeChip } from './ui';
import { h } from './HomeScreen';
import { amount } from './OutstandingScreen';
import { istParts } from './ui';
import { PartnerCard } from '../home/FirmSwitch';
import { followDeletionState } from './erased';
import { pressedFx } from '../ui/ds';

/**
 * Ruling 501: the "Delete my account" row, a plain list row above Log out. A second line says
 * where the request stands (and, once, that GroNext has decided: the in-app notice). Pure of the
 * read: `note` is what the page learned.
 */
export function DeleteAccountRow({ note, onPress }: { note: string | null; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={note ? `${ACCOUNT_DELETION_TITLE}, ${note}` : ACCOUNT_DELETION_TITLE}
      onPress={onPress}
      style={({ pressed }) => [a.link, a.deleteRow, pressed && a.pressed]}
    >
      <View style={a.hair} />
      {note ? (
        <View style={a.linkTwo}>
          <Text style={a.linkText}>{ACCOUNT_DELETION_TITLE}</Text>
          <Text style={a.linkSub} numberOfLines={1}>
            {note}
          </Text>
        </View>
      ) : (
        <Text style={a.linkText}>{ACCOUNT_DELETION_TITLE}</Text>
      )}
      <Icon name="chevron" size={16} color={t.ink500} />
    </Pressable>
  );
}

function Devices({
  onAllOut,
  onLogout,
  onDelete,
}: {
  onAllOut: () => void;
  onLogout?: () => void;
  onDelete?: () => void;
}) {
  const [deleteNote, setDeleteNote] = useState<string | null>(null);
  useEffect(() => {
    if (onDelete === undefined) return;
    let live = true;
    apiGet('/me/account-deletion', AccountDeletionState).then(
      (res) => {
        followDeletionState(res.data.request);
        if (live) setDeleteNote(deletionRowNote(res.data.request));
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [onDelete]);
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);

  const load = useCallback(async () => {
    try {
      setDevices((await apiGet('/me/devices', DeviceList)).devices);
    } catch {
      setError('Your devices could not be loaded. Try again.');
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const logOutOne = async (d: Device) => {
    if (busy) return;
    setBusy(d.id);
    setError('');
    try {
      await apiDelete(`/me/devices/${d.id}`);
    } catch (err) {
      // Already gone (404): the refresh below shows the truth.
      if (!(err instanceof ApiError && err.status === 404))
        setError('That device was not logged out. Try again.');
    }
    await load();
    setBusy(null);
  };

  const logOutAll = async () => {
    if (busy) return;
    setBusy('all');
    setError('');
    try {
      await apiPost('/me/logout-all', {}, z.unknown());
      onAllOut();
    } catch {
      setError('You were not logged out everywhere. Try again.');
      setBusy(null);
    }
  };

  return (
    <Sheet label="Your devices">
      <SectionHeader quiet title="Your devices" />
      <Text style={a.lede}>The phones and computers where you are signed in to myGroNext.</Text>
      {/* native feel: placeholder rows while the devices load, not a "Loading…" line */}
      {devices === null && !error && <SkeletonListRows rows={2} thumb={false} figure={false} />}
      {devices?.map((d) => {
        const at = istParts(d.lastUsedAt);
        return (
          <View key={d.id} style={[a.device, devices[0] !== d && a.deviceSep]}>
            <View style={a.deviceMain}>
              <View style={a.deviceName}>
                <Text style={a.name}>{deviceName(d)}</Text>
                {d.current && <Text style={a.tagText}>This device</Text>}
              </View>
              <Text style={h.sub}>
                Last used {at.date}, {at.time}
                {d.city ? `, ${d.city}` : ''}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={d.current ? 'Log out this device' : `Log out ${deviceName(d)}`}
                disabled={busy !== null}
                onPress={() => void logOutOne(d)}
                style={({ pressed }) => [a.act, pressed && pressedFx]}
              >
                <Text style={a.actText}>
                  {busy === d.id ? 'Please wait…' : 'Log out this device'}
                </Text>
              </Pressable>
            </View>
          </View>
        );
      })}
      {error !== '' && (
        <Text style={[h.sub, h.red]} accessibilityRole="alert">
          {error}
        </Text>
      )}
      {/* Owner 28-11 ("Logout button not needed over here, do like Amazon"): Log out sits with
          the devices, not as a row at the bottom of You */}
      {/* Ruling 501: Delete my account, a list row above Log out */}
      {onDelete && !confirm && <DeleteAccountRow note={deleteNote} onPress={onDelete} />}
      {onLogout && !confirm && (
        <Pressable
          accessibilityRole="button"
          onPress={onLogout}
          style={({ pressed }) => [a.act, pressed && pressedFx]}
        >
          <Text style={a.actText}>Log out</Text>
        </Pressable>
      )}
      {devices && devices.length > 0 && !confirm && (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            // native feel: the phone's own dialog; the in-page question on the web build
            const asked = confirmNative({
              title: 'Log out all devices?',
              message: 'You will need a new code on every device, this one too.',
              ok: 'Log out everywhere',
              destructive: true,
              onOk: () => void logOutAll(),
            });
            if (!asked) setConfirm(true);
          }}
          style={({ pressed }) => [a.act, a.danger, pressed && pressedFx]}
        >
          <Text style={[a.actText, h.red]}>Log out all devices</Text>
        </Pressable>
      )}
      {confirm && (
        <View style={a.confirm} accessibilityRole="alert">
          <Text style={a.name}>Log out all devices?</Text>
          <Text style={h.sub}>You will need a new code on every device, this one too.</Text>
          <View style={a.confirmActs}>
            <Pressable
              accessibilityRole="button"
              onPress={() => setConfirm(false)}
              style={({ pressed }) => [a.act, pressed && pressedFx]}
            >
              <Text style={a.actText}>Cancel</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={busy !== null}
              onPress={() => void logOutAll()}
              // v3 audit (taste-skill, ui-ux-pro-max): a step that cannot be undone is red, never the
              // yellow main button
              style={({ pressed }) => [a.act, a.dangerFill, pressed && pressedFx]}
            >
              <Text style={[a.actText, a.dangerText]}>Log out everywhere</Text>
            </Pressable>
          </View>
        </View>
      )}
    </Sheet>
  );
}

export type LinkKey = 'devices' | 'messages' | 'report' | 'logout';

export interface YouLink {
  key: LinkKey;
  label: string;
  icon: IconName;
  /** An optional second line. */
  sub?: string;
}

/**
 * The plain list on the You page (Ruling 348; what Account's shortcuts and help offered, Ruling
 * 217). Review P1 point 59: Message settings (while messages are on), Devices and Report a
 * problem, in the review's order (Orders, Wish List and Letters are the tiles above; the phone
 * has no Deliveries screen). No Call GroNext (the help card under the list calls) and no Switch
 * firm (the "Deliver to" row on Home switches). Log out is not in the list: it is the last row
 * of the page (LOGOUT_LINK; owner 28-11: now in Devices instead, so the constant is the list
 * shape only).
 */
export function youLinks(messages: boolean): YouLink[] {
  const out: YouLink[] = [];
  if (messages) out.push({ key: 'messages', label: 'Message settings', icon: 'bell' });
  out.push(
    { key: 'devices', label: 'Devices', icon: 'devices' },
    { key: 'report', label: 'Report a problem', icon: 'help' },
  );
  return out;
}

/** Log out: the one place it lives, the bottom of You (Ruling 417; review P1 point 59). */
export const LOGOUT_LINK: YouLink = { key: 'logout', label: 'Log out', icon: 'back' };

/**
 * The list rows: 50pt, the words and a chevron, a hairline inset to the words between them
 * (Ruling 452: no tinted icon circle; the icon stays in the data for the parity list). Pure.
 */
export function YouLinkList({
  items,
  onPick,
}: {
  items: readonly YouLink[];
  onPick: (k: LinkKey) => void;
}) {
  return (
    <View accessibilityLabel="Account and help">
      {items.map((x, i) => (
        <Pressable
          key={x.key}
          accessibilityRole={x.key === 'logout' ? 'button' : 'link'}
          onPress={() => onPick(x.key)}
          style={({ pressed }) => [a.link, pressed && a.pressed]}
        >
          {i > 0 && <View style={a.hair} />}
          {x.sub ? (
            <View style={a.linkTwo}>
              <Text style={a.linkText}>{x.label}</Text>
              <Text style={a.linkSub} numberOfLines={1}>
                {x.sub}
              </Text>
            </View>
          ) : (
            <Text style={a.linkText}>{x.label}</Text>
          )}
          <Icon name="chevron" size={16} color={t.ink500} />
        </Pressable>
      ))}
    </View>
  );
}

/** At most this many cards on a You page rail. */
export const RAIL_MAX = 8;

/** What each tile says under its title when there is no live figure. */
const BUTTON_SUB: Record<YouButton, string> = {
  orders: 'Status and history',
  outstanding: 'What is due',
  documents: 'Invoices, credit notes, returns',
  wishlist: 'Saved to buy later',
  letters: 'Price changes and notices',
  schemes: 'Your progress and rewards',
};

/**
 * The 2x2 buttons (Rulings 348, 371), like Amazon's "Your Orders / Buy Again / Your Account"
 * buttons: Ruling 452 drops the amber icon disc and the shadow; the title, and one line under it
 * (a live figure when there is one: the outstanding total, red when part is overdue). A hidden
 * one closes the grid up. Pure.
 */
export function YouGrid({
  items,
  onPick,
  subs = {},
  alert = {},
}: {
  items: readonly YouButton[];
  onPick: (b: YouButton) => void;
  subs?: Partial<Record<YouButton, string>>;
  alert?: Partial<Record<YouButton, boolean>>;
}) {
  return (
    <View style={a.grid} accessibilityLabel="Your account">
      {items.map((b) => {
        const sub = subs[b] ?? BUTTON_SUB[b];
        return (
          <PressScale
            scale={MOTION.cardScale}
            key={b}
            accessibilityRole="link"
            accessibilityLabel={`${YOU_BUTTON_LABEL[b]}, ${sub}`}
            onPress={() => onPick(b)}
            style={({ pressed }) => [a.gridBtn, pressed && a.pressed]}
          >
            <Text style={a.gridText} numberOfLines={1}>
              {YOU_BUTTON_LABEL[b]}
            </Text>
            {/* Ruling 511: a long line ("Invoices, credit notes, returns") wraps, not "note…" */}
            <Text style={[a.gridSub, alert[b] && a.gridSubAlert]} numberOfLines={2}>
              {sub}
            </Text>
          </PressScale>
        );
      })}
    </View>
  );
}

/** The Outstanding card: what is due and what is overdue; a tap opens Outstanding. Pure. */
export function OutstandingCardView({
  total,
  overdue,
  onPress,
}: {
  total: string;
  overdue: string;
  onPress: () => void;
}) {
  const late = toPaise(overdue) > 0n;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`Total Receivable ${formatDrCr(total)}${late ? `, overdue ${formatInr(overdue)}` : ''}`}
      onPress={onPress}
      style={({ pressed }) => [a.due, pressed && pressedFx]}
    >
      <View style={a.dueMain}>
        <Text style={a.dueLabel}>Total Receivable</Text>
        <Text style={a.dueFig}>{formatDrCr(total)}</Text>
        <Text style={[a.railMeta, late && h.red]}>
          {late ? `Overdue ${formatInr(overdue)}` : 'Nothing overdue'}
        </Text>
      </View>
      <Icon name="chevron" size={18} color={t.ink700} />
    </Pressable>
  );
}

/** "Recent invoices": the latest invoices with their delivery chip; nothing when none. Pure. */
export function RecentInvoicesView({
  items,
  onOpen,
  onAll,
}: {
  items: readonly DocumentRow[];
  onOpen: (x: DocumentRow) => void;
  onAll: () => void;
}) {
  const rows = items.filter((x) => x.code === 'IN' && !x.cancelled).slice(0, RAIL_MAX);
  if (rows.length === 0) return null;
  return (
    <Sheet label="Recent invoices" dense>
      <SectionHeader quiet title="Recent invoices" link="See all" onLink={onAll} />
      <EdgeScroll horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={a.rail}>
        {rows.map((x) => (
          <Pressable
            key={x.id}
            accessibilityRole="link"
            accessibilityLabel={`Open IN ${x.number}`}
            onPress={() => onOpen(x)}
            style={({ pressed }) => [a.railCard, pressed && pressedFx]}
          >
            <View style={a.railTop}>
              <TypeChip code={x.code} />
              <Text style={a.railNo} numberOfLines={1}>
                {x.number}
              </Text>
            </View>
            <Text style={a.railMeta}>{formatDmy(x.date)}</Text>
            <Text style={a.railAmt}>{amount(x.total)}</Text>
            <DeliveryChip delivery={x.delivery} />
          </Pressable>
        ))}
      </EdgeScroll>
    </Sheet>
  );
}

function RecentInvoices({
  today,
  onOpen,
  onAll,
}: {
  today: string;
  onOpen: (x: DocumentRow) => void;
  onAll: () => void;
}) {
  const { min, max } = periodBounds(today, 'today');
  const q = useAccountQuery(documentsPath('IN', { from: min, to: max }, null), DocumentsResponse);
  const items = q.state === 'ok' ? (q.data?.items ?? []) : [];
  return <RecentInvoicesView items={items} onOpen={onOpen} onAll={onAll} />;
}

/**
 * You (Ruling 348, the Amazon India "You" page; was Account): hello and the firm (review P1
 * point 59: no Switch firm here; the "Deliver to" row on Home switches), the buttons (Your Orders, Outstanding, Documents, each as the role may), the
 * latest orders, the Outstanding card, the recent invoices, cheques in hand, the devices (Ruling
 * 399: no Ledger button, no year's tally from the ledger and no receipts list), the GroNext team and the account list. Never a credit limit; no "Pay now"; no role.
 */
export function AccountScreen({
  me,
  today,
  onAllOut,
  onReport,
  go,
  orders = false,
  onOrders,
  onOrder,
  onDocument,
  onMessages,
  onLogout,
  onDeleteAccount,
  onSwitchFirm,
  shop,
}: {
  /** Owner 27-11: opens the shop (Buy again and the recent rows under You); absent: none. */
  shop?: (r: ShopRoute) => void;
  me: Me;
  today: string;
  onAllOut: () => void;
  /** Open Report a problem. */
  onReport: () => void;
  /** Open an account page or a tab. */
  go: (d: Dest) => void;
  /** May see orders (mayViewOrders). */
  orders?: boolean;
  onOrders?: () => void;
  onOrder?: (id: string) => void;
  onDocument?: (x: DocumentRow) => void;
  /** Message settings (only while messages are on). */
  onMessages?: () => void;
  onLogout?: () => void;
  /** Ruling 501: opens Delete my account. */
  onDeleteAccount?: () => void;
  /** Ruling 446: 2+ Business Partners only; the card under the hello opens the sheet. */
  onSwitchFirm?: () => void;
}) {
  const readable = useReadable();
  const scroll = useRef<ScrollViewInstance>(null);
  const devicesAt = useRef(0);
  const pickLink = (k: LinkKey) => {
    if (k === 'devices') scroll.current?.scrollTo({ y: devicesAt.current, animated: true });
    else if (k === 'messages') onMessages?.();
    else if (k === 'report') onReport();
    else onLogout?.();
  };
  const pickButton = (b: YouButton) => {
    if (b === 'orders') onOrders?.();
    else go(b);
  };
  const qo = useAccountQuery('/account/outstanding', OutstandingResponse);
  const cheques =
    qo.state === 'ok' ? (qo.data?.items.filter((i) => i.kind === 'cheque') ?? []) : [];
  const od = qo.state === 'ok' ? qo.data : undefined;

  return (
    <EdgeScroll ref={scroll} style={h.scroll} contentContainerStyle={readable(h.body)}>
      <Band style={a.head}>
        <View style={a.headText}>
          <Text style={a.hello} accessibilityRole="header" numberOfLines={2}>
            Hello, {me.firm.name}
          </Text>
          <Text style={a.lede}>
            {me.displayName}, mobile ending {me.mobileLast4}
          </Text>
        </View>
      </Band>
      {/* Ruling 446 (amends 433(i)): the Business Partner card under the hello, 2+ only */}
      {onSwitchFirm && <PartnerCard me={me} onPress={onSwitchFirm} />}
      <YouGrid
        items={youButtons(me.role, orders)}
        onPick={pickButton}
        subs={od ? { outstanding: formatDrCr(od.total) } : {}}
        alert={od ? { outstanding: Number(od.overdue) > 0 } : {}}
      />

      {orders && onOrder && onOrders && <OrdersRail onOpen={onOrder} onAll={onOrders} />}
      {/* Ruling 405: the firm's requests for help on orders. */}
      {orders && onOrder && <MyOrderIssues onOrder={onOrder} />}

      {od && (
        <View style={a.duePad}>
          <OutstandingCardView
            total={od.total}
            overdue={od.overdue}
            onPress={() => go('outstanding')}
          />
        </View>
      )}

      {onDocument && (
        <RecentInvoices today={today} onOpen={onDocument} onAll={() => go('documents')} />
      )}

      {/* Ruling 433 (review point 60): only when a cheque is waiting to clear */}
      {cheques.length > 0 && (
        <Sheet label="Your payments">
          <SectionHeader quiet title="Your payments" />
          <View style={a.nest}>
            <Text style={a.nestTitle}>Cheques in hand</Text>
            {cheques.slice(0, 3).map((c) => (
              <View key={c.id} style={a.nestTile}>
                <Icon name="cheque" size={22} color={t.ink600} />
                <View>
                  <Text style={a.name}>{amount(c.open)}</Text>
                  <Text style={h.sub}>
                    {/* M2 (UX review 09-12-2026): the opening line's label as it is (the web's rule) */}
                    {c.number === OPENING_CHEQUES_LABEL
                      ? c.number
                      : `No. ${c.cheque?.number ?? c.number}`}
                    {c.cheque?.date ? `, ${formatDmy(c.cheque.date)}` : ''}
                  </Text>
                </View>
              </View>
            ))}
          </View>
        </Sheet>
      )}

      {shop && <YouBuyAgain open={shop} />}
      {shop && <RecentRows open={shop} />}

      <View
        onLayout={(e) => {
          devicesAt.current = e.nativeEvent.layout.y;
        }}
      >
        <Devices
          onAllOut={onAllOut}
          {...(onLogout ? { onLogout } : {})}
          {...(onDeleteAccount ? { onDelete: onDeleteAccount } : {})}
        />
      </View>

      {/* Ruling 511: Report a problem is in the list below; the team sheet does not repeat it */}
      <TeamSheet onReport={onReport} showReport={false} />

      <Sheet label="Account and help" dense>
        <SectionHeader quiet title="Account and help" />
        <YouLinkList items={youLinks(onMessages !== undefined)} onPick={pickLink} />
        <HelpCard />
      </Sheet>
      {/* Ruling 350: the myGroNext logo lives here (and on the login screen) only. */}
      <View style={a.foot}>
        <Image
          source={logo}
          style={a.logo}
          accessible
          accessibilityRole="image"
          accessibilityLabel="myGroNext"
          resizeMode="contain"
        />
      </View>
    </EdgeScroll>
  );
}

const a = StyleSheet.create({
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 14,
    backgroundColor: t.surface,
    borderBottomWidth: 1,
    borderBottomColor: t.line300,
  },
  headText: { flex: 1, gap: 2 },
  hello: { fontFamily: fontFamily.bold, fontSize: 22, lineHeight: 28, color: t.ink900 },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 8,
    // the cards' side margin, so the buttons line up with the cards under them
    paddingHorizontal: 6,
    paddingBottom: 0,
    paddingTop: 0,
  },
  // Ruling 452: words only, a light grey edge, no shadow, no icon disc
  gridBtn: {
    width: '48.9%',
    minHeight: 72,
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 2,
    borderWidth: 1,
    borderColor: t.btnSecondaryEdge,
    borderRadius: r.card,
    backgroundColor: t.surface,
  },
  // owner 12-12-2026: no grey press tint
  pressed: {},
  gridText: { fontFamily: fontFamily.semibold, fontSize: 16, lineHeight: 21, color: t.ink900 },
  gridSub: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: t.ink600 },
  gridSubAlert: { color: t.red700, fontFamily: fontFamily.medium },
  rail: { gap: 8, paddingBottom: 4 },
  railCard: {
    width: 148,
    gap: 4,
    minHeight: TARGET,
    padding: 10,
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: r.card,
    backgroundColor: t.surface,
  },
  railTop: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  railNo: { flexShrink: 1, fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
  railMeta: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 17, color: t.ink600 },
  railAmt: {
    fontFamily: fontFamily.semibold,
    fontSize: 15,
    color: t.ink900,
    fontVariant: ['tabular-nums'],
  },
  duePad: { paddingHorizontal: 6 },
  due: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: TARGET,
    paddingVertical: 14,
    paddingHorizontal: 10,
    borderRadius: r.card,
    backgroundColor: t.surface,
    ...cardShadow,
  },
  dueMain: { flex: 1, gap: 2 },
  dueLabel: { fontFamily: fontFamily.medium, fontSize: 14, color: t.ink700 },
  dueFig: {
    fontFamily: fontFamily.bold,
    fontSize: 24,
    lineHeight: 30,
    letterSpacing: -0.3,
    color: t.ink900,
    fontVariant: ['tabular-nums'],
  },
  foot: { alignItems: 'center', paddingVertical: 16 },
  logo: { height: 22, width: 124 },
  link: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52 },
  hair: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: StyleSheet.hairlineWidth,
    backgroundColor: t.line300,
  },
  deleteRow: { marginTop: 6 },
  linkText: { flex: 1, fontFamily: fontFamily.regular, fontSize: 16, color: t.ink900 },
  linkTwo: { flex: 1, gap: 2 },
  linkSub: { fontFamily: fontFamily.regular, fontSize: 13, color: t.ink600 },
  lede: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 21, color: t.ink700 },
  stat3: { flexDirection: 'row', borderWidth: 1, borderColor: t.line300, borderRadius: r.card },
  stat: { flex: 1, gap: 6, padding: 12 },
  statSep: { borderLeftWidth: 1, borderLeftColor: t.line200 },
  statFig: { fontFamily: fontFamily.semibold, fontSize: 18, color: t.ink900 },
  note: { marginTop: 10 },
  nest: { marginBottom: 10 },
  nestTitle: { fontFamily: fontFamily.semibold, fontSize: 15, marginBottom: 4, color: t.ink900 },
  nestTile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 52,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.line300,
  },
  name: { fontFamily: fontFamily.semibold, fontSize: 16, lineHeight: 22, color: t.ink900 },
  // Ruling 452: devices as one list parted by hairlines, no bordered card or icon tile
  device: { flexDirection: 'row', gap: 12, paddingVertical: 12 },
  deviceSep: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line300 },
  deviceMain: { flex: 1, gap: 4 },
  deviceName: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  tagText: { fontFamily: fontFamily.medium, fontSize: 13, color: t.green700 },
  act: {
    alignSelf: 'flex-start',
    minHeight: TARGET,
    paddingHorizontal: 18,
    marginTop: 8,
    borderWidth: 1,
    borderColor: t.btnSecondaryEdge,
    borderRadius: r.pill,
    justifyContent: 'center',
    backgroundColor: t.surface,
  },
  actText: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
  danger: { borderColor: t.red700 },
  dangerFill: { backgroundColor: t.red700, borderColor: t.red700 },
  dangerText: { color: '#FFFFFF' },
  primary: { backgroundColor: t.btnPrimary, borderColor: t.btnPrimary },
  confirm: {
    gap: 6,
    padding: 16,
    marginTop: 12,
    borderWidth: 1,
    borderColor: t.ink900,
    borderRadius: r.card,
  },
  confirmActs: { flexDirection: 'row', gap: 8 },
});

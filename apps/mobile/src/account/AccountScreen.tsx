import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Image,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ScrollViewInstance,
} from 'react-native';
import { z } from 'zod';
import logo from '../../assets/brand/mygronext-lockup-light.png';
import {
  DeviceList,
  DocumentsResponse,
  LedgerResponse,
  OutstandingResponse,
  callUrl,
  can,
  formatDmy,
  formatDrCr,
  formatInr,
  ledgerTally,
  receiptsOf,
  shortInr,
  toPaise,
  type Device,
  type DocumentRow,
  type Me,
} from '@mygronext/shared';
import { ApiError, apiDelete, apiGet, apiPost } from '../api/client';
import { fontFamily, r, t, TARGET } from '../theme';
import { Icon, type IconName } from './icons';
import { OrdersRail } from '../ordering/OrdersRail';
import { DeliveryChip } from './DocumentDetail';
import {
  documentsPath,
  periodBounds,
  thisFinancialYear,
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

function Devices({ onAllOut }: { onAllOut: () => void }) {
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
      <SectionHeader title="Your devices" />
      <Text style={a.lede}>
        The phones and computers where you are signed in to the partner portal.
      </Text>
      {devices === null && !error && <Text style={h.sub}>Loading…</Text>}
      {devices?.map((d) => {
        const at = istParts(d.lastUsedAt);
        return (
          <View key={d.id} style={a.device}>
            <View style={a.deviceIc}>
              <Icon name="devices" size={22} color={t.ink700} />
            </View>
            <View style={a.deviceMain}>
              <View style={a.deviceName}>
                <Text style={a.name}>{d.label}</Text>
                {d.current && (
                  <View style={a.tag}>
                    <Text style={a.tagText}>This device</Text>
                  </View>
                )}
              </View>
              <Text style={h.sub}>
                Last used {at.date}, {at.time}
                {d.city ? `, ${d.city}` : ''}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={d.current ? 'Log out this device' : `Log out ${d.label}`}
                disabled={busy !== null}
                onPress={() => void logOutOne(d)}
                style={a.act}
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
      {devices && devices.length > 0 && !confirm && (
        <Pressable
          accessibilityRole="button"
          onPress={() => setConfirm(true)}
          style={[a.act, a.danger]}
        >
          <Text style={[a.actText, h.red]}>Log out all devices</Text>
        </Pressable>
      )}
      {confirm && (
        <View style={a.confirm} accessibilityRole="alert">
          <Text style={a.name}>Log out all devices?</Text>
          <Text style={h.sub}>You will need a new code on every device, this one too.</Text>
          <View style={a.confirmActs}>
            <Pressable accessibilityRole="button" onPress={() => setConfirm(false)} style={a.act}>
              <Text style={a.actText}>Cancel</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={busy !== null}
              onPress={() => void logOutAll()}
              style={[a.act, a.primary]}
            >
              <Text style={a.actText}>Log out everywhere</Text>
            </Pressable>
          </View>
        </View>
      )}
    </Sheet>
  );
}

export type LinkKey = 'devices' | 'messages' | 'report' | 'call' | 'switch' | 'logout';

export interface YouLink {
  key: LinkKey;
  label: string;
  icon: IconName;
}

/**
 * The plain list at the foot of the You page (Ruling 348; what Account's shortcuts and help
 * offered, Ruling 217): Your devices, Message settings (while messages are on), Report a
 * problem, Call GroNext, Switch firm only for 2 or more firms, and Log out.
 */
export function youLinks(firms: number, messages: boolean): YouLink[] {
  const out: YouLink[] = [{ key: 'devices', label: 'Your devices', icon: 'devices' }];
  if (messages) out.push({ key: 'messages', label: 'Message settings', icon: 'bell' });
  out.push(
    { key: 'report', label: 'Report a problem', icon: 'help' },
    { key: 'call', label: 'Call GroNext', icon: 'phone' },
  );
  if (firms >= 2) out.push({ key: 'switch', label: 'Switch firm', icon: 'switch' });
  out.push({ key: 'logout', label: 'Log out', icon: 'back' });
  return out;
}

/** The list rows: 48pt, icon, words and a chevron. Pure, for tests. */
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
          accessibilityRole={x.key === 'switch' || x.key === 'logout' ? 'button' : 'link'}
          onPress={() => onPick(x.key)}
          style={[a.link, i > 0 && a.linkSep]}
        >
          <Icon name={x.icon} size={20} color={t.ink700} />
          <Text style={a.linkText}>{x.label}</Text>
          <Icon name="chevron" size={16} color={t.ink500} />
        </Pressable>
      ))}
    </View>
  );
}

/** At most this many cards on a You page rail. */
export const RAIL_MAX = 8;

const BUTTON_ICON: Record<YouButton, IconName> = {
  orders: 'orders',
  outstanding: 'dues',
  ledger: 'ledger',
  documents: 'documents',
  wishlist: 'heart',
};

/** What each tile says under its title when there is no live figure. */
const BUTTON_SUB: Record<YouButton, string> = {
  orders: 'Status and history',
  outstanding: 'What is due',
  ledger: "This year's statement",
  documents: 'Invoices, credit notes, returns',
  wishlist: 'Saved to buy later',
};

/**
 * The 2x2 tiles (Rulings 348, 371): an amber icon disc, the title, and one line under it (a live
 * figure when there is one: the outstanding total, red when part is overdue). A hidden tile
 * closes the grid up. Pure.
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
          <Pressable
            key={b}
            accessibilityRole="link"
            accessibilityLabel={`${YOU_BUTTON_LABEL[b]}, ${sub}`}
            onPress={() => onPick(b)}
            style={({ pressed }) => [a.gridBtn, pressed && a.gridBtnOn]}
          >
            <View style={a.gridIcon}>
              <Icon name={BUTTON_ICON[b]} size={20} color={t.ink900} />
            </View>
            <Text style={a.gridText} numberOfLines={1}>
              {YOU_BUTTON_LABEL[b]}
            </Text>
            <Text style={[a.gridSub, alert[b] && a.gridSubAlert]} numberOfLines={1}>
              {sub}
            </Text>
          </Pressable>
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
      accessibilityLabel={`Outstanding ${formatDrCr(total)}${late ? `, overdue ${formatInr(overdue)}` : ''}`}
      onPress={onPress}
      style={a.due}
    >
      <View style={a.dueMain}>
        <Text style={a.dueLabel}>Outstanding</Text>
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
      <SectionHeader title="Recent invoices" link="See all" onLink={onAll} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={a.rail}>
        {rows.map((x) => (
          <Pressable
            key={x.id}
            accessibilityRole="link"
            accessibilityLabel={`Open IN ${x.number}`}
            onPress={() => onOpen(x)}
            style={a.railCard}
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
      </ScrollView>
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
 * You (Ruling 348, the Amazon India "You" page; was Account): hello and the firm (Switch firm
 * for 2+ firms), the 2x2 buttons (Your Orders, Outstanding, Ledger, Documents, each as the role
 * may), the latest orders, the Outstanding card, the recent invoices, this financial year's
 * purchases, credits and payments (ledger roles, up to yesterday), receipts and cheques in hand,
 * the devices, the GroNext team and the account list. Never a credit limit; no "Pay now"; no role.
 */
export function AccountScreen({
  me,
  today,
  onAllOut,
  onReport,
  go,
  onSwitchFirm,
  orders = false,
  onOrders,
  onOrder,
  onDocument,
  onMessages,
  onLogout,
}: {
  me: Me;
  today: string;
  onAllOut: () => void;
  /** Open Report a problem. */
  onReport: () => void;
  /** Open an account page or a tab. */
  go: (d: Dest) => void;
  /** Open the firm list (shown only for 2+ firms). */
  onSwitchFirm: () => void;
  /** May see orders (mayViewOrders). */
  orders?: boolean;
  onOrders?: () => void;
  onOrder?: (id: string) => void;
  onDocument?: (x: DocumentRow) => void;
  /** Message settings (only while messages are on). */
  onMessages?: () => void;
  onLogout?: () => void;
}) {
  const scroll = useRef<ScrollViewInstance>(null);
  const devicesAt = useRef(0);
  const pickLink = (k: LinkKey) => {
    if (k === 'devices') scroll.current?.scrollTo({ y: devicesAt.current, animated: true });
    else if (k === 'messages') onMessages?.();
    else if (k === 'report') onReport();
    else if (k === 'call') void Linking.openURL(callUrl());
    else if (k === 'switch') onSwitchFirm();
    else onLogout?.();
  };
  const pickButton = (b: YouButton) => {
    if (b === 'orders') onOrders?.();
    else go(b);
  };
  const mayLedger = can(me.role, 'ledger.view');
  const fy = thisFinancialYear(today, 'yesterday');
  const ql = useAccountQuery(
    mayLedger ? `/ledger?from=${fy.from}&to=${fy.to}` : null,
    LedgerResponse,
  );
  const qo = useAccountQuery('/account/outstanding', OutstandingResponse);
  const lines = ql.state === 'ok' ? ql.data?.lines : undefined;
  const tally = lines ? ledgerTally(lines) : null;
  const receipts = lines ? receiptsOf(lines, 3) : [];
  const cheques =
    qo.state === 'ok' ? (qo.data?.items.filter((i) => i.kind === 'cheque') ?? []) : [];
  const od = qo.state === 'ok' ? qo.data : undefined;

  return (
    <ScrollView ref={scroll} style={h.scroll} contentContainerStyle={h.body}>
      <View style={a.head}>
        <View style={a.headText}>
          <Text style={a.hello} accessibilityRole="header" numberOfLines={2}>
            Hello, {me.firm.name}
          </Text>
          <Text style={a.lede}>
            {me.displayName}, mobile ending {me.mobileLast4}
          </Text>
        </View>
        {me.firms.length >= 2 && (
          <Pressable accessibilityRole="button" onPress={onSwitchFirm} style={a.switch}>
            <Text style={a.switchText}>Switch firm</Text>
          </Pressable>
        )}
      </View>
      <YouGrid
        items={youButtons(me.role, orders)}
        onPick={pickButton}
        subs={od ? { outstanding: formatDrCr(od.total) } : {}}
        alert={od ? { outstanding: Number(od.overdue) > 0 } : {}}
      />

      {orders && onOrder && onOrders && <OrdersRail onOpen={onOrder} onAll={onOrders} />}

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

      {mayLedger && (
        <Sheet label="This financial year">
          <SectionHeader title="This financial year" />
          {tally ? (
            <View style={a.stat3}>
              {(
                [
                  ['IN', 'Purchases', tally.purchases],
                  ['CN', 'Credit notes and returns', tally.credits],
                  ['RCT', 'Payments', tally.payments],
                ] as const
              ).map(([code, label, v], i) => (
                <View key={code} style={[a.stat, i > 0 && a.statSep]}>
                  <TypeChip code={code} />
                  <Text style={h.sub}>{label}</Text>
                  <Text
                    style={[a.statFig, code === 'RCT' && h.green]}
                    accessibilityLabel={formatInr(v)}
                  >
                    {shortInr(v)}
                  </Text>
                </View>
              ))}
            </View>
          ) : (
            <Text style={h.sub}>Loading…</Text>
          )}
          <Text style={[h.sub, a.note]}>
            {formatDmy(fy.from)} to {formatDmy(fy.to)}, including GST. The ledger runs up to
            yesterday.
          </Text>
        </Sheet>
      )}

      <Sheet label="Your payments">
        <SectionHeader title="Your payments" />
        {mayLedger && (
          <View style={a.nest}>
            <Text style={a.nestTitle}>Recent receipts</Text>
            {receipts.length === 0 ? (
              <Text style={h.sub}>{lines ? 'No receipts this year' : 'Loading…'}</Text>
            ) : (
              receipts.map((x, i) => (
                <View key={`${x.number}-${i}`} style={a.nestTile}>
                  <Icon name="receipt" size={22} color={t.ink700} />
                  <View>
                    <Text style={a.name}>{formatInr(x.credit)}</Text>
                    <Text style={h.sub}>
                      RCT {x.number}, {formatDmy(x.date)}
                    </Text>
                  </View>
                </View>
              ))
            )}
          </View>
        )}
        <View style={a.nest}>
          <Text style={a.nestTitle}>Cheques in hand</Text>
          {cheques.length === 0 ? (
            <Text style={h.sub}>
              {qo.state === 'ok' ? 'No cheques waiting to clear' : 'Loading…'}
            </Text>
          ) : (
            cheques.slice(0, 3).map((c) => (
              <View key={c.id} style={a.nestTile}>
                <Icon name="cheque" size={22} color={t.ink700} />
                <View>
                  <Text style={a.name}>{amount(c.open)}</Text>
                  <Text style={h.sub}>
                    No. {c.cheque?.number ?? c.number}
                    {c.cheque?.date ? `, ${formatDmy(c.cheque.date)}` : ''}
                  </Text>
                </View>
              </View>
            ))
          )}
        </View>
      </Sheet>

      <View
        onLayout={(e) => {
          devicesAt.current = e.nativeEvent.layout.y;
        }}
      >
        <Devices onAllOut={onAllOut} />
      </View>

      <TeamSheet onReport={onReport} />

      <Sheet label="Account and help" dense>
        <SectionHeader title="Account and help" />
        <YouLinkList
          items={youLinks(me.firms.length, onMessages !== undefined)}
          onPick={pickLink}
        />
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
    </ScrollView>
  );
}

const a = StyleSheet.create({
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 10,
    backgroundColor: t.surface,
  },
  headText: { flex: 1 },
  hello: { fontFamily: fontFamily.bold, fontSize: 19, lineHeight: 24, color: t.ink900 },
  switch: { minHeight: TARGET, justifyContent: 'center', paddingLeft: 8 },
  switchText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.amber800 },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 8,
    paddingHorizontal: 16,
    paddingBottom: 12,
    paddingTop: 4,
  },
  gridBtn: {
    width: '48.5%',
    minHeight: 96,
    padding: 12,
    gap: 2,
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: 14,
    backgroundColor: t.surface,
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  gridBtnOn: { backgroundColor: t.amber100 },
  gridIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.amber100,
    marginBottom: 6,
  },
  gridText: { fontFamily: fontFamily.semibold, fontSize: 15, lineHeight: 20, color: t.ink900 },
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
  railNo: { flexShrink: 1, fontFamily: fontFamily.semibold, fontSize: 14, color: t.ink900 },
  railMeta: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 17, color: t.ink600 },
  railAmt: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.ink900 },
  duePad: { paddingHorizontal: 16 },
  due: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: TARGET,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: r.card,
    backgroundColor: t.surface,
  },
  dueMain: { flex: 1, gap: 2 },
  dueLabel: { fontFamily: fontFamily.medium, fontSize: 14, color: t.ink700 },
  dueFig: { fontFamily: fontFamily.bold, fontSize: 20, lineHeight: 26, color: t.ink900 },
  foot: { alignItems: 'center', paddingVertical: 16 },
  logo: { height: 22, width: 124 },
  link: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
  linkSep: { borderTopWidth: 1, borderTopColor: t.line200 },
  linkText: { flex: 1, fontFamily: fontFamily.medium, fontSize: 15, color: t.ink900 },
  lede: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 20, color: t.ink700 },
  stat3: { flexDirection: 'row', borderWidth: 1, borderColor: t.line300, borderRadius: r.card },
  stat: { flex: 1, gap: 6, padding: 12 },
  statSep: { borderLeftWidth: 1, borderLeftColor: t.line200 },
  statFig: { fontFamily: fontFamily.semibold, fontSize: 18, color: t.ink900 },
  note: { marginTop: 10 },
  nest: {
    gap: 6,
    padding: 12,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: r.card,
  },
  nestTitle: { fontFamily: fontFamily.bold, fontSize: 15, marginBottom: 4, color: t.ink900 },
  nestTile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 56,
    padding: 10,
    borderRadius: r.tile,
    backgroundColor: t.tile,
  },
  name: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
  device: {
    flexDirection: 'row',
    gap: 12,
    padding: 12,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: r.card,
  },
  deviceIc: {
    width: 40,
    height: 40,
    borderRadius: r.tile,
    backgroundColor: t.tile,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deviceMain: { flex: 1, gap: 4 },
  deviceName: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  tag: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: r.badge,
    backgroundColor: t.amber100,
  },
  tagText: { fontFamily: fontFamily.semibold, fontSize: 12, color: t.amber800 },
  act: {
    alignSelf: 'flex-start',
    minHeight: TARGET,
    paddingHorizontal: 16,
    marginTop: 6,
    borderWidth: 1,
    borderColor: t.ink500,
    borderRadius: r.pill,
    justifyContent: 'center',
    backgroundColor: t.surface,
  },
  actText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.ink900 },
  danger: { borderColor: t.red700 },
  primary: { backgroundColor: t.amber500, borderColor: t.amber500 },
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

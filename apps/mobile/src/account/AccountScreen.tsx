import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ScrollViewInstance,
} from 'react-native';
import { z } from 'zod';
import {
  DeviceList,
  LedgerResponse,
  OutstandingResponse,
  callUrl,
  can,
  formatDmy,
  formatInr,
  ledgerTally,
  receiptsOf,
  shortInr,
  type Device,
  type Me,
  type Role,
} from '@mygronext/shared';
import { ApiError, apiDelete, apiGet, apiPost } from '../api/client';
import { fontFamily, r, t, TARGET } from '../theme';
import { Icon, type IconName } from './icons';
import { thisFinancialYear, type Tab } from './model';
import { useAccountQuery } from './useAccountQuery';
import { HelpCard, SectionHeader, Sheet, TypeChip } from './ui';
import { h } from './HomeScreen';
import { amount, o_ } from './OutstandingScreen';
import { istParts } from './ui';

export const ROLE_NAME = {
  owner: 'Owner',
  accounts: 'Accounts',
  purchaser: 'Purchaser',
  viewer: 'Viewer',
} as const;

const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');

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

export type ShortcutKey = 'statements' | 'documents' | 'devices' | 'report' | 'call' | 'switch';

export interface Shortcut {
  key: ShortcutKey;
  label: string;
  icon: IconName;
}

/**
 * The shortcuts at the top of Account (Ruling 217), as the web's: Statements (the Ledger tab,
 * ledger roles only), Documents, Your devices, Report a problem, Call GroNext, and Switch firm
 * only when the person has 2 or more firms.
 */
export function accountShortcuts(role: Role, firms: number): Shortcut[] {
  const out: Shortcut[] = [];
  if (can(role, 'ledger.view'))
    out.push({ key: 'statements', label: 'Statements', icon: 'statement' });
  out.push(
    { key: 'documents', label: 'Documents', icon: 'documents' },
    { key: 'devices', label: 'Your devices', icon: 'devices' },
    { key: 'report', label: 'Report a problem', icon: 'help' },
    { key: 'call', label: 'Call GroNext', icon: 'phone' },
  );
  if (firms >= 2) out.push({ key: 'switch', label: 'Switch firm', icon: 'switch' });
  return out;
}

/** The shortcut row: a wrapping row of pill links. Pure, for tests. */
export function ShortcutRow({
  items,
  onPick,
}: {
  items: readonly Shortcut[];
  onPick: (k: ShortcutKey) => void;
}) {
  return (
    <View style={a.pills} accessibilityLabel="Shortcuts">
      {items.map((x) => (
        <Pressable
          key={x.key}
          accessibilityRole={x.key === 'switch' ? 'button' : 'link'}
          onPress={() => onPick(x.key)}
          style={a.pillLink}
        >
          <Icon name={x.icon} size={18} color={t.ink900} />
          <Text style={a.pillText}>{x.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

/**
 * Account, in the manner of a shopping app's "You" page: who is signed in and for which firm,
 * this financial year's purchases, credits and payments (ledger roles, up to yesterday), recent
 * receipts and cheques in hand, the devices and help. Never a credit limit; no "Pay now".
 */
export function AccountScreen({
  me,
  today,
  onAllOut,
  onReport,
  go,
  onSwitchFirm,
}: {
  me: Me;
  today: string;
  onAllOut: () => void;
  /** Open Report a problem. */
  onReport: () => void;
  /** Open a tab (the Statements and Documents shortcuts). */
  go: (tab: Tab) => void;
  /** Open the firm list (shown only for 2+ firms). */
  onSwitchFirm: () => void;
}) {
  const scroll = useRef<ScrollViewInstance>(null);
  const devicesAt = useRef(0);
  const pick = (k: ShortcutKey) => {
    if (k === 'statements') go('ledger');
    else if (k === 'documents') go('documents');
    else if (k === 'devices') scroll.current?.scrollTo({ y: devicesAt.current, animated: true });
    else if (k === 'report') onReport();
    else if (k === 'call') void Linking.openURL(callUrl());
    else onSwitchFirm();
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

  return (
    <ScrollView ref={scroll} style={h.scroll} contentContainerStyle={h.body}>
      <View style={a.head}>
        <View style={a.avatar}>
          <Text style={a.avatarText}>{initials(me.displayName)}</Text>
        </View>
        <View style={a.headText}>
          <Text style={o_.title} accessibilityRole="header">
            Hello, {me.displayName}
          </Text>
          <Text style={a.lede}>
            {me.firm.name}, {ROLE_NAME[me.role]}. Signed in with mobile ending {me.mobileLast4}.
          </Text>
        </View>
      </View>

      <ShortcutRow items={accountShortcuts(me.role, me.firms.length)} onPick={pick} />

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

      <Sheet label="Account and help">
        <SectionHeader title="Account and help" />
        <Pressable
          accessibilityRole="link"
          onPress={() => void Linking.openURL(callUrl())}
          style={a.round}
        >
          <View style={a.circle}>
            <Icon name="phone" size={22} />
          </View>
          <Text style={a.roundText}>Call GroNext</Text>
        </Pressable>
        <Pressable accessibilityRole="link" onPress={onReport} style={a.round}>
          <View style={a.circle}>
            <Icon name="documents" size={22} />
          </View>
          <Text style={a.roundText}>Report a problem</Text>
        </Pressable>
        <HelpCard />
      </Sheet>
    </ScrollView>
  );
}

const a = StyleSheet.create({
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 16,
    paddingTop: 20,
    backgroundColor: t.surface,
  },
  headText: { flex: 1 },
  pills: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 16,
    paddingBottom: 16,
    backgroundColor: t.surface,
  },
  pillLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: TARGET,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: t.ink500,
    borderRadius: r.pill,
    backgroundColor: t.surface,
  },
  pillText: { fontFamily: fontFamily.medium, fontSize: 14, color: t.ink900 },
  avatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: t.ink900,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontFamily: fontFamily.bold, fontSize: 18, color: t.gold400 },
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
  round: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: TARGET,
    marginBottom: 12,
  },
  circle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: t.amber100,
    alignItems: 'center',
    justifyContent: 'center',
  },
  roundText: { fontFamily: fontFamily.medium, fontSize: 15, color: t.ink900 },
});

import { useEffect, useState, type ReactNode } from 'react';
import { Image, Linking, StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../ui/Press';
import logo from '../../assets/brand/mygronext-lockup-light.png';
import { useCallUrl } from '../contact';
import { EdgeScroll } from '../ui/Bleed';
import {
  DocumentsResponse,
  OutstandingResponse,
  showsFirmStrip,
  formatDrCr,
  formatInr,
  toPaise,
  type DocumentRow,
  type OrderSummary,
  type ShipTo,
  SWITCH_TITLE,
} from '@mygronext/shared';
import { Icon } from '../account/icons';
import { documentsPath, type Tab, type YouPage } from '../account/model';
import type { OrderRoute } from '../ordering/model';
import { useAccountQuery } from '../account/useAccountQuery';
import { orderingApi } from '../ordering/api';
import { fontFamily, r, t, TARGET } from '../theme';
import { pressedFx } from '../ui/ds';

/**
 * Ruling 350 (23-11-2026, "refer Amazon"): the top of the app has no logo band. Under the
 * status bar: the search band (Home), then one thin "Deliver to" row, and on Home a row of three
 * small summary cards. The words here are about the partner's own goods and documents; never a
 * day the goods will come (Ruling 92), nothing on what is in the warehouse, never a role.
 */

const PIN = /\b\d{6}\b/;

/** The city and PIN of an address: its line that carries a 6-digit PIN, tidied; else null. */
export function cityPinOf(lines: readonly string[]): string | null {
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const l = lines[i] ?? '';
    if (PIN.test(l)) return l.replace(/\s+/g, ' ').replace(/^[\s,.-]+|[\s,.-]+$/g, '') || null;
  }
  return null;
}

/** The default ship-to (else the first one); null when there is none. */
export const defaultShipTo = (items: readonly ShipTo[]): ShipTo | null =>
  items.find((x) => x.isDefault) ?? items[0] ?? null;

/** "Deliver to Shah Traders – Ahmedabad 380009", or just the firm name when no address. */
export function deliverToLabel(firm: string, shipTo: ShipTo | null): string {
  const place = shipTo ? cityPinOf(shipTo.lines) : null;
  return place ? `Deliver to ${firm} – ${place}` : `Deliver to ${firm}`;
}

/** The ship-to addresses, read only for a person who may order; memory only. */
export function useShipTo(on: boolean): ShipTo | null {
  const [x, setX] = useState<ShipTo | null>(null);
  useEffect(() => {
    if (!on) return;
    let live = true;
    orderingApi.shipTo().then(
      (items) => live && setX(defaultShipTo(items)),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [on]);
  return x;
}

/**
 * Home preview (11-12-2026): Home's white header, the myGroNext logo (option A) on the
 * left, Call GroNext (when a number is set) and the bell on the right.
 */
export function HomeHeader({ right }: { right?: ReactNode }) {
  const callUrl = useCallUrl();
  return (
    <View style={hh.bar}>
      <Image
        source={logo}
        style={hh.logo}
        accessible
        accessibilityRole="image"
        accessibilityLabel="myGroNext"
        resizeMode="contain"
      />
      <View style={hh.grow} />
      {callUrl && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Call GroNext"
          onPress={() => void Linking.openURL(callUrl)}
          style={({ pressed }) => [hh.icon, pressed && pressedFx]}
        >
          <Icon name="phone" size={22} color={t.ink900} />
        </Pressable>
      )}
      {right}
    </View>
  );
}

const hh = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 52,
    paddingLeft: 16,
    paddingRight: 4,
    backgroundColor: t.cardBg,
  },
  logo: { height: 24, width: 134 },
  grow: { flex: 1 },
  icon: { width: TARGET, height: TARGET, alignItems: 'center', justifyContent: 'center' },
});

/**
 * The thin "Deliver to" row: a pin, the label and a ⌄ when it opens the firm switcher (2+
 * firms); a plain row otherwise. `right` sits at its end (the bell off Home).
 */
export function DeliverToRow({
  label,
  onPress,
  expanded,
  right,
}: {
  label: string;
  onPress?: () => void;
  expanded?: boolean;
  right?: ReactNode;
}) {
  const body = (
    <>
      <Icon name="pin" size={16} color={t.ink700} />
      <Text style={b.deliverText} numberOfLines={1}>
        {label}
      </Text>
      {onPress && (
        <View style={expanded ? b.caretUp : b.caret}>
          <Icon name="chevron" size={14} color={t.ink700} />
        </View>
      )}
    </>
  );
  return (
    <View style={b.deliver}>
      {onPress ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label}. ${SWITCH_TITLE}`}
          accessibilityState={{ expanded: !!expanded }}
          onPress={onPress}
          style={({ pressed }) => [b.deliverMain, pressed && pressedFx]}
        >
          {body}
        </Pressable>
      ) : (
        <View style={b.deliverMain} accessible accessibilityLabel={label}>
          {body}
        </View>
      )}
      {right}
    </View>
  );
}

/** Review P1 point 12: what the phone shows now, in the web's page names (FIRM_STRIP_PAGES). */
export function phoneView({
  tab,
  page,
  orderTop,
  notifying,
  reporting,
}: {
  tab: Tab;
  page: YouPage | null;
  orderTop: OrderRoute | undefined;
  notifying: boolean;
  reporting: boolean;
}): string {
  if (orderTop) {
    if (orderTop.name === 'review') return 'checkout';
    if (orderTop.name === 'sent') return 'ordered';
    return orderTop.name;
  }
  if (tab === 'home') return notifying ? 'notifications' : 'home';
  if (tab === 'account') return page ?? (reporting ? 'report' : 'account');
  return tab;
}

/** Review P1 point 12: does the phone show the "Deliver to" row (its firm strip) here? */
export const phoneShowsStrip = (v: Parameters<typeof phoneView>[0]): boolean =>
  showsFirmStrip(phoneView(v));

/**
 * Review P1 point 12: off the strip's screens the firm is one 12 pt line (no Switch firm; the
 * phone app has no logo band, so it sits where the "Deliver to" row would). It stays put: hiding
 * it on scroll would need every screen's scroll wired to the frame, so it is static. `right`
 * keeps the bell where the search band is not shown.
 */
export function FirmLine({ name, right }: { name: string; right?: ReactNode }) {
  return (
    <View style={[b.firmLine, right !== undefined && b.firmLineTall]}>
      <Text style={b.firmText} numberOfLines={1} accessibilityLabel={`Store: ${name}`}>
        {name}
      </Text>
      {right}
    </View>
  );
}

export interface Summary {
  outstanding: { total: string; overdue: string } | null;
  deliveries: { out: number; onTheWay: number } | null;
  orders: { waiting: number } | null;
}

/** The deliveries now moving among these invoices: out for delivery, and dispatched. */
export function deliveriesOf(items: readonly DocumentRow[]): Summary['deliveries'] {
  let out = 0;
  let onTheWay = 0;
  for (const x of items) {
    if (x.code !== 'IN' || x.cancelled) continue;
    if (x.delivery?.state === 'out_for_delivery') out += 1;
    else if (x.delivery?.state === 'dispatched') onTheWay += 1;
  }
  return out + onTheWay > 0 ? { out, onTheWay } : null;
}

/** Orders received and not yet approved; null when none. */
export function waitingOf(items: readonly OrderSummary[]): Summary['orders'] {
  const waiting = items.filter((x) => x.state === 'received' || x.state === 'part_approved').length;
  return waiting > 0 ? { waiting } : null;
}

/**
 * The three small cards (Amazon's "Delivery Summary"), hook-free: Outstanding, Deliveries and
 * Your orders, each only with data; nothing at all when none has any.
 */
export function SummaryCardsView({
  s,
  onOutstanding,
  onDeliveries,
  onOrders,
}: {
  s: Summary;
  onOutstanding: () => void;
  onDeliveries: () => void;
  onOrders: () => void;
}) {
  const cards: { key: string; title: string; value: string; note: string; go: () => void }[] = [];
  if (s.outstanding && toPaise(s.outstanding.total) !== 0n) {
    const late = toPaise(s.outstanding.overdue) > 0n;
    cards.push({
      key: 'outstanding',
      title: 'Total Receivable',
      value: formatDrCr(s.outstanding.total),
      note: late ? `${formatInr(s.outstanding.overdue)} overdue` : 'Nothing overdue',
      go: onOutstanding,
    });
  }
  if (s.deliveries)
    cards.push({
      key: 'deliveries',
      title: 'Deliveries',
      value: `${s.deliveries.out} out for delivery`,
      note: `${s.deliveries.onTheWay} dispatched`,
      go: onDeliveries,
    });
  if (s.orders)
    cards.push({
      key: 'orders',
      title: 'Your orders',
      value: `${s.orders.waiting} awaiting approval`,
      note: 'Received by GroNext',
      go: onOrders,
    });
  if (cards.length === 0) return null;
  return (
    <EdgeScroll
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={b.cards}
      accessibilityLabel="Summary"
    >
      {cards.map((c) => (
        <Pressable
          key={c.key}
          accessibilityRole="link"
          accessibilityLabel={`${c.title}, ${c.value}, ${c.note}`}
          onPress={c.go}
          style={({ pressed }) => [b.card, pressed && pressedFx]}
        >
          <Text style={b.cardTitle}>{c.title}</Text>
          <Text style={b.cardValue} numberOfLines={1}>
            {c.value}
          </Text>
          <Text style={b.cardNote} numberOfLines={1}>
            {c.note}
          </Text>
        </Pressable>
      ))}
    </EdgeScroll>
  );
}

/** The summary cards with their reads: invoices of the last 30 days, orders when allowed. */
export function SummaryCards({
  today,
  orders,
  onOutstanding,
  onDeliveries,
  onOrders,
}: {
  today: string;
  orders: boolean;
  onOutstanding: () => void;
  onDeliveries: () => void;
  onOrders: () => void;
}) {
  const from = new Date(Date.parse(`${today}T00:00:00Z`) - 30 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const qo = useAccountQuery('/account/outstanding', OutstandingResponse);
  const qi = useAccountQuery(documentsPath('IN', { from, to: today }, null), DocumentsResponse);
  const [list, setList] = useState<OrderSummary[]>([]);
  useEffect(() => {
    if (!orders) return;
    let live = true;
    orderingApi.orders().then(
      (x) => live && setList(x),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [orders]);
  const o = qo.state === 'ok' ? qo.data : undefined;
  const s: Summary = {
    outstanding: o ? { total: o.total, overdue: o.overdue } : null,
    deliveries: qi.state === 'ok' && qi.data ? deliveriesOf(qi.data.items) : null,
    orders: orders ? waitingOf(list) : null,
  };
  return (
    <SummaryCardsView
      s={s}
      onOutstanding={onOutstanding}
      onDeliveries={onDeliveries}
      onOrders={onOrders}
    />
  );
}

const b = StyleSheet.create({
  deliver: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: TARGET,
    paddingLeft: 12,
    paddingRight: 4,
    backgroundColor: t.surface,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
  },
  deliverMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: TARGET,
  },
  deliverText: { flexShrink: 1, fontFamily: fontFamily.medium, fontSize: 14, color: t.ink900 },
  firmLine: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 22,
    paddingLeft: 16,
    paddingRight: 4,
    backgroundColor: t.surface,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
  },
  firmLineTall: { minHeight: TARGET },
  firmText: {
    flex: 1,
    fontFamily: fontFamily.regular,
    fontSize: 12,
    lineHeight: 16,
    color: t.ink700,
  },
  caret: { transform: [{ rotate: '90deg' }] },
  caretUp: { transform: [{ rotate: '-90deg' }] },
  cards: { gap: 8, paddingHorizontal: 16 },
  card: {
    width: 156,
    gap: 2,
    minHeight: TARGET,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: r.card,
    backgroundColor: t.surface,
  },
  cardTitle: { fontFamily: fontFamily.semibold, fontSize: 13, color: t.ink700 },
  cardValue: { fontFamily: fontFamily.bold, fontSize: 15, color: t.ink900 },
  cardNote: { fontFamily: fontFamily.regular, fontSize: 13, color: t.ink600 },
});

import { useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { Pressable } from '../ui/Press';
import {
  ORDER_ISSUE_HANDOVER_TEXT,
  ORDER_ISSUE_NOTE_MAX,
  ORDER_ISSUE_NOT_RMA_NOTE,
  ORDER_ISSUE_REPLY_BY,
  ORDER_ISSUE_REPLY_LINE,
  ORDER_ISSUE_STATUS_LABELS,
  ORDER_ISSUE_TYPE_LABELS,
  OrderIssueType,
  cleanOrderIssueNote,
  orderIssueErrorText,
  orderIssueFormProblem,
  type OrderIssue,
} from '@mygronext/shared';
import { ApiError } from '../api/client';
import { istParts } from '../account/ui';
import { fontFamily, r, t, TARGET } from '../theme';
import { orderingApi } from './api';
import { Block, Btn, o } from './ui';
import { pressedFx } from '../ui/ds';

const when = (iso: string): string => {
  const p = istParts(iso);
  return `${p.date}, ${p.time}`;
};

/** One request for help, hook-free: type, status, reference, note, GroNext's replies. */
export function OrderIssueRowView({
  issue,
  onOrder,
}: {
  issue: OrderIssue;
  /** In the account list: open the order. */
  onOrder?: (id: string) => void;
}) {
  const handover = ORDER_ISSUE_HANDOVER_TEXT[issue.handover];
  return (
    <View style={s.row}>
      <View style={s.top}>
        <Text style={s.type}>{ORDER_ISSUE_TYPE_LABELS[issue.type]}</Text>
        <View style={[s.badge, issue.status === 'closed' ? s.badgeDone : s.badgeOpen]}>
          <Text style={[s.badgeText, issue.status === 'closed' ? s.doneText : s.openText]}>
            {ORDER_ISSUE_STATUS_LABELS[issue.status]}
          </Text>
        </View>
      </View>
      <Text style={o.sub}>
        {issue.ref} · sent {when(issue.createdAt)}
        {issue.photoCount > 0
          ? ` · ${issue.photoCount} ${issue.photoCount === 1 ? 'photo' : 'photos'}`
          : ''}
      </Text>
      {onOrder && (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`Order ${issue.orderRef}`}
          onPress={() => onOrder(issue.orderId)}
          style={({ pressed }) => [s.orderLink, pressed && pressedFx]}
        >
          <Text style={o.link}>Order {issue.orderRef}</Text>
        </Pressable>
      )}
      {issue.note !== null && <Text style={o.body}>{issue.note}</Text>}
      {handover !== null && (
        <Text style={issue.handover === 'not_received' ? o.error : o.sub}>{handover}</Text>
      )}
      {issue.replies.map((x, i) => (
        <View key={`${x.at}-${i}`} style={s.reply}>
          <Text style={o.sub}>
            {ORDER_ISSUE_REPLY_BY}, {when(x.at)}
          </Text>
          <Text style={o.body}>{x.text}</Text>
        </View>
      ))}
      {issue.status === 'open' && issue.handover === 'received' && (
        <Text style={o.sub}>{ORDER_ISSUE_REPLY_LINE}</Text>
      )}
    </View>
  );
}

/**
 * The form, hook-free (Ruling 405): what is wrong (6 choices) and an optional note. The phone
 * sends no photos yet (no photo picker in the app; adding one needs the owner's approval of a new
 * package): it says photos can be added on the website.
 */
export function OrderHelpFormView({
  type,
  onType,
  note,
  onNote,
  busy,
  error,
  onSend,
  onClose,
}: {
  type: OrderIssueType | '';
  onType: (x: OrderIssueType) => void;
  note: string;
  onNote: (s: string) => void;
  busy: boolean;
  error: string;
  onSend: () => void;
  onClose: () => void;
}) {
  const count = [...(cleanOrderIssueNote(note) ?? '')].length;
  return (
    <Block label="Help with this order">
      <Text style={o.h2} accessibilityRole="header">
        What is the problem?
      </Text>
      <View style={s.types} accessibilityRole="radiogroup">
        {OrderIssueType.options.map((x) => (
          <Pressable
            key={x}
            accessibilityRole="radio"
            accessibilityState={{ checked: type === x, disabled: busy }}
            disabled={busy}
            onPress={() => onType(x)}
            style={({ pressed }) => [s.chip, type === x && s.chipOn, pressed && pressedFx]}
          >
            <Text style={s.chipText}>{ORDER_ISSUE_TYPE_LABELS[x]}</Text>
          </Pressable>
        ))}
      </View>
      <TextInput
        value={note}
        onChangeText={onNote}
        multiline
        maxLength={ORDER_ISSUE_NOTE_MAX}
        editable={!busy}
        placeholder="Tell us more (optional)"
        accessibilityLabel="Tell us more (optional)"
        style={s.area}
      />
      <Text style={o.sub}>
        {count} / {ORDER_ISSUE_NOTE_MAX}. To add photos, use myGroNext on the website.
      </Text>
      <Text style={[o.sub, s.gapTop]}>{ORDER_ISSUE_NOT_RMA_NOTE}</Text>
      {error !== '' && (
        <Text style={o.error} accessibilityRole="alert">
          {error}
        </Text>
      )}
      <View style={s.btns}>
        <Btn label={busy ? 'Sending…' : 'Send to GroNext'} busy={busy} onPress={onSend} />
        <Btn label="Close" tone="plain" disabled={busy} onPress={onClose} />
      </View>
    </Block>
  );
}

/** The order's requests for help, hook-free, with the way to ask. */
export function OrderHelpView({
  issues,
  canAsk,
  sentRef,
  onAsk,
}: {
  issues: readonly OrderIssue[];
  canAsk: boolean;
  sentRef: string | null;
  onAsk: () => void;
}) {
  if (!canAsk && issues.length === 0) return null;
  return (
    <Block label="Help with this order">
      <Text style={o.h2} accessibilityRole="header">
        Help with this order
      </Text>
      {issues.map((x) => (
        <OrderIssueRowView key={x.id} issue={x} />
      ))}
      {sentRef !== null && (
        <Text style={s.ok} accessibilityLiveRegion="polite">
          Sent. Your reference is {sentRef}.
        </Text>
      )}
      {canAsk && (
        <>
          {issues.length === 0 && (
            <Text style={o.sub}>
              Something missing, damaged or wrong, a late delivery or a question about the invoice?
              Tell us here.
            </Text>
          )}
          <View style={s.btns}>
            <Btn
              label={issues.length === 0 ? 'Get help with this order' : 'Ask about something else'}
              tone="plain"
              onPress={onAsk}
            />
          </View>
        </>
      )}
    </Block>
  );
}

/** The part of the order screen: reads the order's requests and sends a new one. */
export function OrderHelp({ orderId, canAsk }: { orderId: string; canAsk: boolean }) {
  const [issues, setIssues] = useState<OrderIssue[]>([]);
  const [asking, setAsking] = useState(false);
  const [type, setType] = useState<OrderIssueType | ''>('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sentRef, setSentRef] = useState<string | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    orderingApi.issues(orderId).then(
      (x) => live && setIssues(x),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [orderId, n]);

  const send = async () => {
    if (busy) return;
    const problem = orderIssueFormProblem(type, note, 0);
    if (problem !== null || type === '') {
      setError(problem ?? 'Choose what the problem is.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const said = cleanOrderIssueNote(note);
      const x = await orderingApi.raiseIssue(orderId, { type, ...(said ? { note: said } : {}) });
      setSentRef(x.ref);
      setAsking(false);
      setType('');
      setNote('');
      setN((v) => v + 1);
    } catch (err) {
      setError(orderIssueErrorText(err instanceof ApiError ? err.code : 'network'));
    } finally {
      setBusy(false);
    }
  };

  return asking ? (
    <OrderHelpFormView
      type={type}
      onType={(x) => {
        setType(x);
        setError('');
      }}
      note={note}
      onNote={setNote}
      busy={busy}
      error={error}
      onSend={() => void send()}
      onClose={() => setAsking(false)}
    />
  ) : (
    <OrderHelpView
      issues={issues}
      canAsk={canAsk}
      sentRef={sentRef}
      onAsk={() => {
        setAsking(true);
        setSentRef(null);
      }}
    />
  );
}

/** Account (You): the firm's requests for help on orders, hook-free. */
export function MyOrderIssuesView({
  issues,
  onOrder,
}: {
  issues: readonly OrderIssue[];
  onOrder: (id: string) => void;
}) {
  return (
    <Block label="Help with orders">
      <Text style={o.h2} accessibilityRole="header">
        Help with orders
      </Text>
      {issues.length === 0 ? (
        <Text style={o.sub}>
          No requests for help in the last 6 months. Open an order to ask about it.
        </Text>
      ) : (
        issues.slice(0, 10).map((x) => <OrderIssueRowView key={x.id} issue={x} onOrder={onOrder} />)
      )}
    </Block>
  );
}

export function MyOrderIssues({ onOrder }: { onOrder: (id: string) => void }) {
  const [issues, setIssues] = useState<OrderIssue[] | null>(null);
  useEffect(() => {
    let live = true;
    orderingApi.myIssues().then(
      (x) => live && setIssues(x),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);
  return issues === null ? null : <MyOrderIssuesView issues={issues} onOrder={onOrder} />;
}

const s = StyleSheet.create({
  row: { gap: 4, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: t.line200 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  type: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
  badge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 4 },
  badgeOpen: { backgroundColor: t.amber100 },
  badgeDone: { backgroundColor: t.green50 },
  badgeText: { fontFamily: fontFamily.semibold, fontSize: 12 },
  openText: { color: t.link },
  doneText: { color: t.green700 },
  orderLink: { minHeight: TARGET, justifyContent: 'center' },
  reply: {
    gap: 2,
    marginTop: 4,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderLeftWidth: 3,
    borderLeftColor: t.amber500,
    backgroundColor: t.floor,
  },
  types: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  chip: {
    minHeight: TARGET,
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: r.tile,
    backgroundColor: t.surface,
  },
  chipOn: { borderColor: t.amber500, borderWidth: 2, backgroundColor: t.amber100 },
  chipText: { fontFamily: fontFamily.medium, fontSize: 14, color: t.ink900 },
  area: {
    minHeight: 96,
    marginTop: 12,
    paddingHorizontal: 12,
    paddingTop: 10,
    borderWidth: 1,
    borderColor: t.ink500,
    borderRadius: r.tile,
    fontFamily: fontFamily.regular,
    fontSize: 16,
    color: t.ink900,
    textAlignVertical: 'top',
    backgroundColor: t.surface,
  },
  gapTop: { marginTop: 8 },
  btns: { gap: 10, marginVertical: 8 },
  ok: { fontFamily: fontFamily.medium, fontSize: 14, color: t.green700 },
});

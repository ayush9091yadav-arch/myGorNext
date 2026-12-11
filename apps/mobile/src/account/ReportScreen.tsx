import { useState } from 'react';
import { useReadable } from '../ui/Readable';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { Pressable } from '../ui/Press';
import { EdgeScroll, Band } from '../ui/Bleed';
import {
  ISSUE_STATUS_LABELS,
  ISSUE_TEXT_MAX,
  ISSUE_TYPE_LABELS,
  IssueCreatedResponse,
  IssueType,
  IssuesResponse,
  cleanIssueText,
  issueFormProblem,
  issueRef,
  issueReplyLine,
  issueSendErrorText,
  type Issue,
  type IssueStatus,
} from '@mygronext/shared';
import { ApiError, apiPost } from '../api/client';
import { BackRow } from '../shop/ui';
import { fontFamily, r, t, TARGET } from '../theme';
import { useAccountQuery } from './useAccountQuery';
import { Chip, HelpCard, Pill, SectionHeader, Sheet, istParts } from './ui';
import { SkeletonListRows } from '../ui/Skeleton';
import { pressedFx } from '../ui/ds';

const TONE: Readonly<Record<IssueStatus, { bg: string; fg: string }>> = {
  open: { bg: t.amber100, fg: t.amber800 },
  in_progress: { bg: t.tile, fg: t.ink700 },
  resolved: { bg: t.green50, fg: t.green700 },
};

/** One report, as on the web: type, status, reference and dates, the text, the reply line. */
function ReportRow({ issue, first }: { issue: Issue; first: boolean }) {
  const tone = TONE[issue.status];
  return (
    <View style={[q.row, !first && q.rowSep]}>
      <View style={q.top}>
        <Text style={q.type}>{ISSUE_TYPE_LABELS[issue.type]}</Text>
        <View style={[q.badge, { backgroundColor: tone.bg }]}>
          <Text style={[q.badgeText, { color: tone.fg }]}>{ISSUE_STATUS_LABELS[issue.status]}</Text>
        </View>
      </View>
      <Text style={q.meta}>
        {issue.ref}, sent {istParts(issue.createdAt).date}
        {issue.status !== 'open' && issue.updatedAt !== issue.createdAt
          ? `, updated ${istParts(issue.updatedAt).date}`
          : ''}
      </Text>
      {/* Plain text only: a Text node, never HTML or a link. */}
      <Text style={q.text}>{issue.text}</Text>
      {issue.status !== 'resolved' && <Text style={q.meta}>{issueReplyLine(issue.type)}</Text>}
    </View>
  );
}

/** "Your reports". Pure, for tests. */
export function ReportList({ items }: { items: readonly Issue[] }) {
  if (items.length === 0)
    return <Text style={q.meta}>You have not reported a problem in the last 6 months.</Text>;
  return (
    <View>
      {items.map((i, n) => (
        <ReportRow key={i.id} issue={i} first={n === 0} />
      ))}
    </View>
  );
}

/** A list that did not load, with "Try again" (Ruling 218). Pure, for tests. */
export function ReportListFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <View style={q.failed}>
      <Text style={q.meta}>Your reports could not be loaded.</Text>
      <Pressable
        accessibilityRole="button"
        onPress={onRetry}
        style={({ pressed }) => [q.retry, pressed && pressedFx]}
      >
        <Text style={q.retryText}>Try again</Text>
      </Pressable>
    </View>
  );
}

/** The type chips. Pure, for tests. */
export function TypePicker({
  value,
  onPick,
}: {
  value: IssueType | '';
  onPick: (t: IssueType) => void;
}) {
  return (
    <View style={q.chips} accessibilityRole="radiogroup" accessibilityLabel="What is it about?">
      {IssueType.options.map((x) => (
        <Chip key={x} label={ISSUE_TYPE_LABELS[x]} on={value === x} onPress={() => onPick(x)} />
      ))}
    </View>
  );
}

/**
 * Report a problem (plan 9, ruling 141), opened from Account and from Home's team sheet. Every
 * role may report; the firm and the person come from the session. Plain text only.
 */
export function ReportScreen({
  onBack,
  initialText = '',
  backLabel = 'You',
}: {
  onBack: () => void;
  /** Ruling 351: opened from a document, the text starts with its type and number. */
  initialText?: string;
  backLabel?: string;
}) {
  const readable = useReadable();
  const [type, setType] = useState<IssueType | ''>('');
  const [text, setText] = useState(initialText);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState<Issue | null>(null);
  const list = useAccountQuery('/issues', IssuesResponse);
  const count = [...cleanIssueText(text)].length;

  const send = async () => {
    if (busy) return;
    const problem = issueFormProblem(type, text);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await apiPost('/issues', { type, text }, IssueCreatedResponse);
      setSent(res.data);
      setType('');
      setText('');
      list.retry();
    } catch (err) {
      setError(issueSendErrorText(err instanceof ApiError ? err.code : undefined));
    } finally {
      setBusy(false);
    }
  };

  return (
    <EdgeScroll
      style={q.scroll}
      contentContainerStyle={readable(q.body)}
      keyboardShouldPersistTaps="handled"
    >
      <BackRow join label={backLabel} onPress={onBack} />
      <Band style={q.head}>
        <Text style={q.title} accessibilityRole="header">
          Report a problem
        </Text>
        <Text style={q.lede}>
          Tell us what is wrong and the right person at GroNext picks it up. We reply within 1
          working day.
        </Text>
      </Band>

      <Sheet label="New report">
        <SectionHeader title="New report" />
        <Text style={q.label}>What is it about?</Text>
        <TypePicker
          value={type}
          onPick={(x) => {
            setType(x);
            setSent(null);
            setError('');
          }}
        />
        <Text style={q.label}>What happened?</Text>
        <TextInput
          accessibilityLabel="What happened?"
          style={q.input}
          multiline
          maxLength={ISSUE_TEXT_MAX}
          value={text}
          onChangeText={(v) => {
            setText(v);
            setSent(null);
          }}
          placeholder="For example: invoice IN 2610041 is not in my documents."
          placeholderTextColor={t.ink500}
          textAlignVertical="top"
        />
        <View style={q.hint}>
          <Text style={[q.meta, q.grow]}>Do not include passwords or codes.</Text>
          <Text style={q.meta}>
            {count.toLocaleString('en-IN')} / {ISSUE_TEXT_MAX.toLocaleString('en-IN')}
          </Text>
        </View>
        {type === 'privacy' && (
          <Text style={q.note}>
            A privacy request (a copy of your data, a correction, or closing your login) is
            acknowledged within 1 working day.
          </Text>
        )}
        {error !== '' && (
          <Text style={q.bad} accessibilityRole="alert">
            {error}
          </Text>
        )}
        {sent && (
          <Text style={q.good} accessibilityLiveRegion="polite">
            Sent. Your reference is {issueRef(sent.id)}. {issueReplyLine(sent.type)}.
          </Text>
        )}
        <View style={q.send}>
          <Pill label="Send report" onPress={() => void send()} busy={busy} />
        </View>
      </Sheet>

      <Sheet label="Your reports">
        <SectionHeader title="Your reports" />
        {list.state === 'ok' && list.data ? (
          <ReportList items={list.data.items} />
        ) : list.state === 'loading' ? (
          <SkeletonListRows rows={3} thumb={false} figure={false} />
        ) : (
          <ReportListFailed onRetry={list.retry} />
        )}
      </Sheet>

      <View style={q.pad}>
        <HelpCard lead="Rather talk to us?" />
      </View>
    </EdgeScroll>
  );
}

const q = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: t.floor },
  failed: { gap: 4 },
  retry: { alignSelf: 'flex-start', minHeight: TARGET, justifyContent: 'center' },
  retryText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.link },
  body: { gap: 8, paddingBottom: 24 },
  // right under the back row: one page head with one hairline (no grey gap)
  head: {
    gap: 6,
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: t.line300,
    backgroundColor: t.surface,
  },
  title: { fontFamily: fontFamily.bold, fontSize: 22, lineHeight: 28, color: t.ink900 },
  lede: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 21, color: t.ink700 },
  label: {
    marginTop: 6,
    marginBottom: 8,
    fontFamily: fontFamily.semibold,
    fontSize: 14,
    color: t.ink900,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  input: {
    minHeight: 140,
    padding: 12,
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: r.tile,
    fontFamily: fontFamily.regular,
    fontSize: 16,
    lineHeight: 22,
    color: t.ink900,
    backgroundColor: t.surface,
  },
  hint: { flexDirection: 'row', gap: 12, marginTop: 6 },
  grow: { flex: 1 },
  note: {
    marginTop: 10,
    padding: 10,
    borderRadius: r.tile,
    backgroundColor: t.tile,
    fontFamily: fontFamily.regular,
    fontSize: 14,
    color: t.ink700,
  },
  bad: { marginTop: 10, fontFamily: fontFamily.medium, fontSize: 14, color: t.red700 },
  good: { marginTop: 10, fontFamily: fontFamily.medium, fontSize: 14, color: t.green700 },
  send: { marginTop: 12 },
  row: { gap: 4, paddingVertical: 12 },
  rowSep: { borderTopWidth: 1, borderTopColor: t.line200 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  type: { fontFamily: fontFamily.bold, fontSize: 15, color: t.ink900 },
  badge: { height: 22, paddingHorizontal: 7, borderRadius: r.badge, justifyContent: 'center' },
  badgeText: { fontFamily: fontFamily.semibold, fontSize: 12 },
  meta: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: t.ink600 },
  text: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 21, color: t.ink900 },
  pad: { paddingHorizontal: 16, paddingTop: 8 },
});

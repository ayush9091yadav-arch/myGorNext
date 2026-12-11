import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { Pressable } from '../ui/Press';
import { z } from 'zod';
import {
  ACCOUNT_DELETION_CODE_LINE,
  ACCOUNT_DELETION_DELETED,
  ACCOUNT_DELETION_DELETED_HEAD,
  ACCOUNT_DELETION_FULL_USE,
  ACCOUNT_DELETION_HANDOVER_TEXT,
  ACCOUNT_DELETION_INTRO,
  ACCOUNT_DELETION_KEPT,
  ACCOUNT_DELETION_KEPT_HEAD,
  ACCOUNT_DELETION_NOTE_LABEL,
  ACCOUNT_DELETION_NOTE_MAX,
  ACCOUNT_DELETION_STATE_TEXT,
  ACCOUNT_DELETION_STATUS_LABELS,
  ACCOUNT_DELETION_TITLE,
  ACCOUNT_DELETION_USUAL,
  AccountDeletionCodeResponse,
  AccountDeletionCreated,
  AccountDeletionState,
  OTP_LENGTH,
  accountDeletionErrorText,
  accountDeletionNoteProblem,
  cleanAccountDeletionNote,
  isAccountDeletionOpen,
  type AccountDeletionRequest,
} from '@mygronext/shared';
import { ApiError, apiGet, apiPost } from '../api/client';
import { followDeletionState } from './erased';
import { BackRow } from '../shop/ui';
import { SkeletonListRows } from '../ui/Skeleton';
import { Band, EdgeScroll } from '../ui/Bleed';
import { useReadable } from '../ui/Readable';
import { fontFamily, r, t, TARGET } from '../theme';
import { HelpCard, Pill, SectionHeader, Sheet, istParts } from './ui';
import { pressedFx } from '../ui/ds';

const errorOf = (err: unknown): string =>
  accountDeletionErrorText(err instanceof ApiError ? err.code : 'network');

/** What is deleted, what is kept, how long it takes. Pure. */
export function DeletionInfo() {
  return (
    <View style={q.info}>
      <Text style={q.lede}>{ACCOUNT_DELETION_INTRO}</Text>
      <Text style={q.head}>{ACCOUNT_DELETION_DELETED_HEAD}</Text>
      {ACCOUNT_DELETION_DELETED.map((x) => (
        <Text key={x} style={q.li}>
          {`•  ${x}`}
        </Text>
      ))}
      <Text style={q.head}>{ACCOUNT_DELETION_KEPT_HEAD}</Text>
      <Text style={q.lede}>{ACCOUNT_DELETION_KEPT}</Text>
      <Text style={q.usual}>{ACCOUNT_DELETION_USUAL}</Text>
      <Text style={q.meta}>{ACCOUNT_DELETION_FULL_USE}</Text>
    </View>
  );
}

/** The request form: the optional note and Continue. Pure. */
export function DeletionForm({
  note,
  onNote,
  error,
  busy,
  onContinue,
}: {
  note: string;
  onNote: (v: string) => void;
  error: string;
  busy: boolean;
  onContinue: () => void;
}) {
  const count = [...(cleanAccountDeletionNote(note) ?? '')].length;
  return (
    <Sheet label="Delete my account">
      <SectionHeader title={ACCOUNT_DELETION_TITLE} />
      <DeletionInfo />
      <Text style={q.label}>{ACCOUNT_DELETION_NOTE_LABEL}</Text>
      <TextInput
        accessibilityLabel={ACCOUNT_DELETION_NOTE_LABEL}
        style={q.input}
        multiline
        maxLength={ACCOUNT_DELETION_NOTE_MAX}
        value={note}
        onChangeText={onNote}
        placeholderTextColor={t.ink500}
        textAlignVertical="top"
      />
      <Text style={q.meta}>
        {count.toLocaleString('en-IN')} / {ACCOUNT_DELETION_NOTE_MAX.toLocaleString('en-IN')}
      </Text>
      {error !== '' && (
        <Text style={q.bad} accessibilityRole="alert">
          {error}
        </Text>
      )}
      <View style={q.act}>
        <Pill label="Continue" onPress={onContinue} busy={busy} />
      </View>
    </Sheet>
  );
}

/** The fresh-code step. Pure. */
export function DeletionCode({
  code,
  onCode,
  error,
  busy,
  onConfirm,
  onResend,
  onBack,
  resendLeft,
}: {
  code: string;
  onCode: (v: string) => void;
  error: string;
  busy: boolean;
  onConfirm: () => void;
  onResend: () => void;
  onBack: () => void;
  resendLeft: number;
}) {
  return (
    <Sheet label="Confirm with a code">
      <SectionHeader title="Confirm with a code" />
      <Text style={q.lede}>{ACCOUNT_DELETION_CODE_LINE}</Text>
      <TextInput
        accessibilityLabel="Code"
        style={[q.input, q.code]}
        value={code}
        onChangeText={(v) => onCode(v.replace(/\D/g, '').slice(0, OTP_LENGTH))}
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete="sms-otp"
        maxLength={OTP_LENGTH}
        placeholder={'0'.repeat(OTP_LENGTH)}
        placeholderTextColor={t.ink500}
      />
      {error !== '' && (
        <Text style={q.bad} accessibilityRole="alert">
          {error}
        </Text>
      )}
      <View style={q.act}>
        <Pill label="Delete my account" onPress={onConfirm} busy={busy} />
      </View>
      <View style={q.links}>
        <Pressable
          accessibilityRole="button"
          onPress={onBack}
          style={({ pressed }) => [q.linkBtn, pressed && pressedFx]}
        >
          <Text style={q.link}>Back</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={resendLeft > 0 || busy}
          onPress={onResend}
          style={({ pressed }) => [q.linkBtn, pressed && pressedFx]}
        >
          <Text style={[q.link, resendLeft > 0 && q.linkOff]}>
            {resendLeft > 0 ? `Send a new code in ${resendLeft} s` : 'Send a new code'}
          </Text>
        </Pressable>
      </View>
    </Sheet>
  );
}

/** Where the request stands: the state and its words, Cancel while it waits, Ask again after. Pure. */
export function DeletionStatusView({
  request,
  busy,
  error,
  onCancel,
  onAskAgain,
}: {
  request: AccountDeletionRequest;
  busy: boolean;
  error: string;
  onCancel: () => void;
  onAskAgain: () => void;
}) {
  const open = isAccountDeletionOpen(request.status) && request.handover !== 'not_received';
  const handover = ACCOUNT_DELETION_HANDOVER_TEXT[request.handover];
  return (
    <Sheet label="Your request">
      <SectionHeader title="Your request" />
      <View style={q.stateRow}>
        <Text style={q.state} accessibilityRole="header">
          {request.cancelling
            ? 'Cancelling'
            : request.handover === 'not_received'
              ? 'Not received'
              : ACCOUNT_DELETION_STATUS_LABELS[request.status]}
        </Text>
        <Text style={q.meta}>
          {request.ref}, asked {istParts(request.createdAt).date}
        </Text>
      </View>
      <Text style={q.lede}>
        {request.cancelling
          ? 'Your cancel is on its way to GroNext.'
          : request.handover === 'not_received'
            ? ''
            : ACCOUNT_DELETION_STATE_TEXT[request.status]}
      </Text>
      {open && handover !== null && request.handover === 'sending' && (
        <Text style={q.meta}>{handover}</Text>
      )}
      {request.handover === 'not_received' && <Text style={q.bad}>{handover}</Text>}
      {request.status === 'rejected' && request.reason !== null && (
        <View style={q.reason} accessibilityLabel="GroNext's reason">
          <Text style={q.head}>GroNext says</Text>
          {/* Plain text only: a Text node, never HTML or a link. */}
          <Text style={q.lede}>{request.reason}</Text>
        </View>
      )}
      {error !== '' && (
        <Text style={q.bad} accessibilityRole="alert">
          {error}
        </Text>
      )}
      {open && !request.cancelling && (
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={onCancel}
          style={({ pressed }) => [q.secondary, busy && q.disabled, pressed && pressedFx]}
        >
          <Text style={q.secondaryText}>{busy ? 'Please wait…' : 'Cancel this request'}</Text>
        </Pressable>
      )}
      {!open && request.status !== 'approved' && (
        <View style={q.act}>
          <Pill label="Ask again" onPress={onAskAgain} busy={busy} />
        </View>
      )}
    </Sheet>
  );
}

type Stage = 'loading' | 'failed' | 'form' | 'code' | 'status';

/**
 * Delete my account (Rulings 501-510), opened from You. Any role may ask for its own login to be
 * deleted: the explanation and an optional note, then a fresh code sent to the person's own
 * mobile, then the request's state (Requested with Cancel, Being reviewed, Rejected with GroNext's
 * reason and Ask again, Approved). The person keeps full use of the app while it waits.
 */
export function DeleteAccountScreen({ onBack }: { onBack: () => void }) {
  const readable = useReadable();
  const [stage, setStage] = useState<Stage>('loading');
  const [request, setRequest] = useState<AccountDeletionRequest | null>(null);
  const [note, setNote] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sentAt, setSentAt] = useState(0);
  const [, tick] = useState(0);
  const seen = useRef(false);

  const load = useCallback(async () => {
    setStage('loading');
    try {
      const res = await apiGet('/me/account-deletion', AccountDeletionState);
      followDeletionState(res.data.request);
      setRequest(res.data.request);
      setStage(res.data.request === null ? 'form' : 'status');
    } catch {
      setStage('failed');
    }
  }, []);
  useEffect(() => void load(), [load]);

  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, []);
  const resendLeft = Math.max(0, 60 - Math.floor((Date.now() - sentAt) / 1000));

  // A rejection read once is the notice read.
  useEffect(() => {
    if (stage === 'status' && request?.status === 'rejected' && request.unseen && !seen.current) {
      seen.current = true;
      void apiPost('/me/account-deletion/seen', {}, z.unknown()).catch(() => undefined);
    }
  }, [stage, request]);

  const sendCode = async () => {
    if (busy) return;
    if (accountDeletionNoteProblem(cleanAccountDeletionNote(note)) !== null) {
      setError(accountDeletionErrorText('deletion_note_too_long'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      await apiPost('/me/account-deletion/code', {}, AccountDeletionCodeResponse);
      setSentAt(Date.now());
      setCode('');
      setStage('code');
    } catch (err) {
      setError(errorOf(err));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (busy) return;
    if (code.length !== OTP_LENGTH) {
      setError(accountDeletionErrorText('deletion_code_wrong'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await apiPost(
        '/me/account-deletion',
        { code, ...(note.trim() !== '' && { note }) },
        AccountDeletionCreated,
      );
      setRequest(res.data);
      setNote('');
      setCode('');
      setStage('status');
    } catch (err) {
      setError(errorOf(err));
      if (err instanceof ApiError && err.code !== 'deletion_code_wrong') setCode('');
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await apiPost('/me/account-deletion/cancel', {}, AccountDeletionCreated);
      setRequest(res.data);
    } catch (err) {
      setError(errorOf(err));
      void load();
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
      <BackRow join label="You" onPress={onBack} />
      <Band style={q.top}>
        <Text style={q.title} accessibilityRole="header">
          {ACCOUNT_DELETION_TITLE}
        </Text>
      </Band>
      {stage === 'loading' && (
        <Sheet label="Loading">
          <SkeletonListRows rows={3} thumb={false} />
        </Sheet>
      )}
      {stage === 'failed' && (
        <Sheet label="Not loaded">
          <Text style={q.lede}>This could not be loaded.</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => void load()}
            style={({ pressed }) => [q.linkBtn, pressed && pressedFx]}
          >
            <Text style={q.link}>Try again</Text>
          </Pressable>
        </Sheet>
      )}
      {stage === 'form' && (
        <DeletionForm
          note={note}
          onNote={(v) => {
            setNote(v);
            setError('');
          }}
          error={error}
          busy={busy}
          onContinue={() => void sendCode()}
        />
      )}
      {stage === 'code' && (
        <DeletionCode
          code={code}
          onCode={(v) => {
            setCode(v);
            setError('');
          }}
          error={error}
          busy={busy}
          onConfirm={() => void confirm()}
          onResend={() => void sendCode()}
          onBack={() => {
            setError('');
            setStage('form');
          }}
          resendLeft={resendLeft}
        />
      )}
      {stage === 'status' && request !== null && (
        <DeletionStatusView
          request={request}
          busy={busy}
          error={error}
          onCancel={() => void cancel()}
          onAskAgain={() => {
            setError('');
            seen.current = false;
            setStage('form');
          }}
        />
      )}
      <View style={q.pad}>
        <HelpCard lead="Rather talk to us?" />
      </View>
    </EdgeScroll>
  );
}

const q = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: t.floor },
  body: { gap: 8, paddingBottom: 24 },
  top: {
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: t.line300,
    backgroundColor: t.surface,
  },
  title: { fontFamily: fontFamily.bold, fontSize: 22, lineHeight: 28, color: t.ink900 },
  info: { gap: 6 },
  lede: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 21, color: t.ink700 },
  head: {
    marginTop: 8,
    fontFamily: fontFamily.semibold,
    fontSize: 15,
    lineHeight: 20,
    color: t.ink900,
  },
  li: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 21, color: t.ink700 },
  usual: { marginTop: 6, fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
  meta: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: t.ink600 },
  label: {
    marginTop: 14,
    marginBottom: 8,
    fontFamily: fontFamily.semibold,
    fontSize: 14,
    color: t.ink900,
  },
  input: {
    minHeight: 96,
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
  code: { minHeight: 52, marginTop: 12, fontSize: 22, letterSpacing: 4, textAlign: 'center' },
  bad: { marginTop: 10, fontFamily: fontFamily.medium, fontSize: 14, color: t.red700 },
  act: { marginTop: 14 },
  links: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 },
  linkBtn: { minHeight: TARGET, justifyContent: 'center' },
  link: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.link },
  linkOff: { color: t.ink500 },
  stateRow: { gap: 2 },
  state: { fontFamily: fontFamily.bold, fontSize: 20, lineHeight: 26, color: t.ink900 },
  reason: {
    marginTop: 10,
    padding: 12,
    gap: 4,
    borderRadius: r.tile,
    backgroundColor: t.tile,
  },
  secondary: {
    alignSelf: 'flex-start',
    minHeight: TARGET,
    paddingHorizontal: 16,
    marginTop: 14,
    borderWidth: 1,
    borderColor: t.ink500,
    borderRadius: r.pill,
    justifyContent: 'center',
    backgroundColor: t.surface,
  },
  secondaryText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.ink900 },
  disabled: { opacity: 0.6 },
  pad: { paddingHorizontal: 16, paddingTop: 8 },
});

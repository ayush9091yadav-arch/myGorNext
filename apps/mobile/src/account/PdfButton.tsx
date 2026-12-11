import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../ui/Press';
import { fontFamily, r, t, TARGET } from '../theme';
import { Icon } from './icons';
import { openPdf, pdfMessage, type FileType, type PdfAction } from './pdf';
import { pressedFx } from '../ui/ds';

/**
 * Opens a document PDF in the phone's viewer (Ruling 135), and beside it "Share" hands
 * the same file to the system share sheet to save or send (Ruling 219). Shown only to roles with
 * the PDF permission and, on Documents, only on rows that have a PDF.
 */
export function PdfButton({
  path,
  name,
  label,
  a11y,
  compact,
  full,
  type = 'pdf',
}: {
  /** Owner 27-11 (Amazon's phone order details): the two buttons share the full width. */
  full?: boolean;
  /** Ruling 401: a letter's picture opens and shares the same way. */
  type?: FileType;
  path: string;
  name: string;
  label: string;
  a11y?: string;
  compact?: boolean;
}) {
  const [busy, setBusy] = useState<PdfAction | null>(null);
  const [msg, setMsg] = useState('');
  const run = async (action: PdfAction) => {
    if (busy) return;
    setBusy(action);
    setMsg('');
    setMsg(pdfMessage(await openPdf(path, name, action, type), action));
    setBusy(null);
  };
  const what = a11y ?? label;
  return (
    <View style={full ? s.wrapF : compact ? s.wrapC : s.wrap}>
      <View style={s.row}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={what}
          accessibilityState={{ busy: busy === 'open', disabled: busy !== null }}
          disabled={busy !== null}
          onPress={() => void run('open')}
          style={({ pressed }) => [
            full ? [s.btn, s.btnF] : compact ? s.btnC : s.btn,
            pressed && pressedFx,
          ]}
          hitSlop={compact ? 6 : 0}
        >
          <Icon name="download" size={compact ? 16 : 18} color={compact ? t.link : t.ink900} />
          <Text style={compact ? s.textC : s.text}>{busy === 'open' ? 'Opening…' : label}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Share ${what}`}
          accessibilityHint="Save it to Files or send it"
          accessibilityState={{ busy: busy === 'share', disabled: busy !== null }}
          disabled={busy !== null}
          onPress={() => void run('share')}
          style={({ pressed }) => [
            full ? [s.btn, s.btnF] : compact ? s.btnC : s.btn,
            pressed && pressedFx,
          ]}
          hitSlop={compact ? 6 : 0}
        >
          <Text style={compact ? s.textC : s.text}>
            {busy === 'share' ? 'Preparing…' : 'Share'}
          </Text>
        </Pressable>
      </View>
      {msg !== '' && (
        <Text style={s.msg} accessibilityRole="alert">
          {msg}
        </Text>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { marginTop: 12, alignItems: 'flex-start', gap: 6 },
  wrapC: { alignItems: 'flex-end', gap: 4, marginRight: -10 },
  wrapF: { alignSelf: 'stretch', gap: 6 },
  btnF: { flex: 1, justifyContent: 'center', borderColor: t.line300, borderRadius: r.tile },
  row: { flexDirection: 'row', gap: 8 },
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: TARGET,
    paddingHorizontal: 18,
    borderWidth: 1,
    borderColor: t.ink500,
    borderRadius: r.pill,
    backgroundColor: t.surface,
  },
  text: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
  btnC: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: TARGET, // review P0 point 10 (was 32)
    paddingHorizontal: 10,
    borderRadius: r.pill,
  },
  textC: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.link },
  msg: { fontFamily: fontFamily.regular, fontSize: 13, color: t.red700 },
});

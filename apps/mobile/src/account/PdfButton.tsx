import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { fontFamily, r, t, TARGET } from '../theme';
import { Icon } from './icons';
import { openPdf, pdfMessage } from './pdf';

/**
 * Opens a ledger or document PDF in the phone's viewer (Ruling 135). Shown only to roles with
 * the PDF permission and, on Documents, only on rows that have a PDF.
 */
export function PdfButton({
  path,
  name,
  label,
  a11y,
  compact,
}: {
  path: string;
  name: string;
  label: string;
  a11y?: string;
  compact?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const onPress = async () => {
    if (busy) return;
    setBusy(true);
    setMsg('');
    setMsg(pdfMessage(await openPdf(path, name)));
    setBusy(false);
  };
  return (
    <View style={compact ? s.wrapC : s.wrap}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={a11y ?? label}
        accessibilityState={{ busy, disabled: busy }}
        disabled={busy}
        onPress={() => void onPress()}
        style={compact ? s.btnC : s.btn}
        hitSlop={compact ? 6 : 0}
      >
        <Icon name="download" size={compact ? 16 : 18} color={t.ink900} />
        <Text style={compact ? s.textC : s.text}>{busy ? 'Opening…' : label}</Text>
      </Pressable>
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
  wrapC: { alignItems: 'flex-end', gap: 4 },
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
    minHeight: 32,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: r.pill,
  },
  textC: { fontFamily: fontFamily.semibold, fontSize: 13, color: t.ink900 },
  msg: { fontFamily: fontFamily.regular, fontSize: 13, color: t.red700 },
});

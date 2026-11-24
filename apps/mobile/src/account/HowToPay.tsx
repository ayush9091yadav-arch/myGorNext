import { StyleSheet, Text, View } from 'react-native';
import { payToLines, type PayTo } from '@mygronext/shared';
import { fontFamily, t } from '../theme';
import { SectionHeader, Sheet } from './ui';

/**
 * Ruling 433 (review point 55), as on the web: "How to pay" on Outstanding with the firm's
 * virtual account and / or UPI ID, only when the API sends them (today it sends null). The app
 * has no clipboard module and adds no native dependency, so there is no Copy button here: each
 * value is selectable text (long-press to copy). No gateway, no "Pay now".
 */
export function HowToPay({ payTo }: { payTo: PayTo | null | undefined }) {
  const lines = payToLines(payTo);
  if (lines.length === 0) return null;
  return (
    <Sheet label="How to pay">
      <SectionHeader title="How to pay" />
      <Text style={k.lead}>Pay from your bank or UPI app to:</Text>
      {lines.map((l) => (
        <View key={l.key} style={k.line}>
          <Text style={k.label}>{l.label}</Text>
          <Text style={k.value} selectable>
            {l.value}
          </Text>
        </View>
      ))}
      <Text style={k.hint}>Press and hold a value to copy it.</Text>
    </Sheet>
  );
}

const k = StyleSheet.create({
  lead: { marginBottom: 8, fontFamily: fontFamily.regular, fontSize: 14, color: t.ink700 },
  line: { paddingVertical: 6 },
  label: { fontFamily: fontFamily.regular, fontSize: 12, color: t.ink600 },
  value: { fontFamily: fontFamily.semibold, fontSize: 16, color: t.ink900 },
  hint: { marginTop: 6, fontFamily: fontFamily.regular, fontSize: 12, color: t.ink600 },
});

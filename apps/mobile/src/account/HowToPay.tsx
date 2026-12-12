import { Linking, StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../ui/Press';
import { payToLines, type PayTo } from '@mygronext/shared';
import { Icon } from './icons';
import { fontFamily, t } from '../theme';
import { SectionHeader, Sheet } from './ui';
import { useCallUrl } from '../contact';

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

/**
 * Owner 27-11 ("looks empty"; as on the web): without the firm's account or UPI ID from the API,
 * the ways to pay in plain words and a call to the team for the details. No account number is
 * made up, no gateway, no "Pay now".
 */
export function HowToPayGeneral({ payTo }: { payTo: PayTo | null | undefined }) {
  const callUrl = useCallUrl();
  if (payToLines(payTo).length > 0) return null;
  return (
    <Sheet label="How to pay">
      <SectionHeader title="How to pay" />
      <View style={k.way}>
        <Icon name="building" size={22} color={t.ink700} />
        <Text style={k.wayText}>
          <Text style={k.wayBold}>Bank transfer</Text> — NEFT, RTGS or IMPS from your bank
        </Text>
      </View>
      <View style={k.way}>
        <Icon name="devices" size={22} color={t.ink700} />
        <Text style={k.wayText}>
          <Text style={k.wayBold}>UPI</Text> — from your UPI app
        </Text>
      </View>
      <Text style={k.hint}>For GroNext&apos;s account or UPI details, contact GroNext team.</Text>
      {callUrl && (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="Call GroNext"
          onPress={() => void Linking.openURL(callUrl)}
          style={({ pressed }) => [k.call, pressed && k.pressed]}
        >
          <Icon name="phone" size={18} color={t.ink900} />
          <Text style={k.callText}>Call GroNext</Text>
        </Pressable>
      )}
    </Sheet>
  );
}

const k = StyleSheet.create({
  way: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },
  wayText: { flex: 1, fontFamily: fontFamily.regular, fontSize: 14, color: t.ink700 },
  wayBold: { fontFamily: fontFamily.semibold, color: t.ink900 },
  call: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 44,
    marginTop: 12,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: t.line300,
    backgroundColor: t.surface,
  },
  // owner 12-12-2026: no grey press tint
  pressed: {},
  callText: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
  lead: { marginBottom: 8, fontFamily: fontFamily.regular, fontSize: 14, color: t.ink700 },
  line: { paddingVertical: 6 },
  label: { fontFamily: fontFamily.regular, fontSize: 12, color: t.ink600 },
  value: { fontFamily: fontFamily.semibold, fontSize: 16, color: t.ink900 },
  hint: { marginTop: 6, fontFamily: fontFamily.regular, fontSize: 12, color: t.ink600 },
});

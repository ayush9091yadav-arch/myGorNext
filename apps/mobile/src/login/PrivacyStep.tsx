import { useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { PrivacyNotice } from '@mygronext/shared';
import { fontFamily, ink, TARGET } from '../theme';
import { Button, Lede, Msg, Title } from './ui';

const LANGS = [
  { key: 'en', label: 'English' },
  { key: 'gu', label: 'ગુજરાતી' },
  { key: 'hi', label: 'हिन्दी' },
] as const;
type Lang = (typeof LANGS)[number]['key'];

interface Props {
  privacy: PrivacyNotice;
  error: string;
  onAccept(version: string): Promise<void>;
}

/**
 * First sign-in (security design §10): the notice in English, Gujarati and Hindi. Only
 * "I agree" continues; reading or switching language agrees to nothing. A language whose text
 * is not supplied yet has no tab.
 */
export function PrivacyStep({ privacy, error, onAccept }: Props) {
  const langs = LANGS.filter((l) => privacy[l.key].trim().length > 0);
  const [lang, setLang] = useState<Lang>(langs[0]?.key ?? 'en');
  const [busy, setBusy] = useState(false);

  const accept = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onAccept(privacy.version);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View>
      <Title>Before you start</Title>
      <Lede>How GroNext uses your details on the partner portal.</Lede>
      {langs.length > 1 && (
        <View style={s.tabs} accessibilityRole="tablist">
          {langs.map((l) => {
            const on = l.key === lang;
            return (
              <Pressable
                key={l.key}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                onPress={() => setLang(l.key)}
                style={[s.tab, on && s.tabOn]}
              >
                <Text style={[s.tabText, on && s.tabTextOn]}>{l.label}</Text>
              </Pressable>
            );
          })}
        </View>
      )}
      <ScrollView style={s.notice} contentContainerStyle={s.noticeIn} nestedScrollEnabled>
        {privacy[lang].split('\n\n').map((para) => (
          <Text key={para} style={s.para}>
            {para}
          </Text>
        ))}
        {privacy.dataContact ? (
          <Text style={s.para}>
            Data contact:{' '}
            <Text
              accessibilityRole="link"
              style={s.mail}
              onPress={() => void Linking.openURL(`mailto:${privacy.dataContact}`)}
            >
              {privacy.dataContact}
            </Text>
          </Text>
        ) : null}
      </ScrollView>
      <Msg text={error} bad />
      <Button label="I agree" busy={busy} onPress={() => void accept()} />
    </View>
  );
}

const s = StyleSheet.create({
  tabs: {
    flexDirection: 'row',
    gap: 4,
    borderBottomWidth: 1,
    borderBottomColor: ink.lineSoft,
    marginBottom: 8,
  },
  tab: {
    minHeight: TARGET,
    paddingHorizontal: 12,
    justifyContent: 'center',
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  tabOn: { borderBottomColor: ink.ink },
  tabText: { fontFamily: fontFamily.medium, fontSize: 15, color: ink.ink2 },
  tabTextOn: { fontFamily: fontFamily.semibold, color: ink.ink },
  notice: { maxHeight: 320, backgroundColor: ink.tone, borderRadius: 8 },
  noticeIn: { padding: 14, gap: 10 },
  para: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 21, color: ink.ink2 },
  mail: { color: '#7A5A00', textDecorationLine: 'underline' },
});

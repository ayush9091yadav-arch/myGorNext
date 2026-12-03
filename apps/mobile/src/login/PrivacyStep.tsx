import { useState } from 'react';
import { Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import { FULL_NOTICE_LINK, type PrivacyNotice } from '@mygronext/shared';
import { fontFamily, ink } from '../theme';
import { cappedOnWide } from '../ui/layout';
import { useWindow } from '../ui/useLayout';
import { PrivacyNoticeView } from './PrivacyNoticeView';
import { Button, Lede, Msg, Title } from './ui';

interface Props {
  privacy: PrivacyNotice;
  error: string;
  onAccept(version: string): Promise<void>;
}

/**
 * First sign-in (security design §10): the notice in English. Only
 * "I agree" continues; reading agrees to nothing.
 */
export function PrivacyStep({ privacy, error, onAccept }: Props) {
  const win = useWindow();
  const [busy, setBusy] = useState(false);
  // Ruling 398: "Read the full privacy notice" opens the owner's full text in place.
  const [full, setFull] = useState(false);

  const accept = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onAccept(privacy.version);
    } finally {
      setBusy(false);
    }
  };

  if (full) return <PrivacyNoticeView onBack={() => setFull(false)} />;
  return (
    <View>
      <Title>Before you start</Title>
      <Lede>How GroNext uses your details in myGroNext.</Lede>
      <ScrollView
        style={[
          s.notice,
          win.wide && { maxHeight: cappedOnWide(win.width, 320, win.height * 0.5) },
        ]}
        contentContainerStyle={s.noticeIn}
        nestedScrollEnabled
      >
        {privacy.en.split('\n\n').map((para) => (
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
        <Text accessibilityRole="link" style={s.mail} onPress={() => setFull(true)}>
          {FULL_NOTICE_LINK}
        </Text>
      </ScrollView>
      <Msg text={error} bad />
      <Button label="I agree" busy={busy} onPress={() => void accept()} />
    </View>
  );
}

const s = StyleSheet.create({
  notice: { maxHeight: 320, backgroundColor: ink.tone, borderRadius: 8 },
  noticeIn: { padding: 14, gap: 10 },
  para: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 21, color: ink.ink2 },
  mail: { color: '#7A5A00', textDecorationLine: 'underline' },
});

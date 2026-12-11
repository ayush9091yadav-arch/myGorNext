import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../ui/Press';
import { noticeBlocks, type NoticeSpan } from '@mygronext/shared';
import { cappedOnWide } from '../ui/layout';
import { useWindow } from '../ui/useLayout';
import { fontFamily, ink, TARGET } from '../theme';

const spans = (s: readonly NoticeSpan[]) =>
  s.map((x, i) => (
    <Text key={i} style={x.bold ? n.bold : undefined}>
      {x.text}
    </Text>
  ));

/**
 * Ruling 398: the full myGroNext privacy notice (the owner's text, FULL_PRIVACY_NOTICE_MD),
 * opened from "Read the full privacy notice" on the consent step. Reading it agrees to nothing.
 */
export function PrivacyNoticeView({ onBack }: { onBack: () => void }) {
  const win = useWindow();
  return (
    <View>
      <Pressable accessibilityRole="button" onPress={onBack} style={n.back}>
        <Text style={n.backText}>Back</Text>
      </Pressable>
      <ScrollView
        style={[n.box, win.wide && { maxHeight: cappedOnWide(win.width, 520, win.height * 0.5) }]}
        contentContainerStyle={n.boxIn}
        nestedScrollEnabled
      >
        {noticeBlocks().map((b, i) => {
          if (b.kind === 'rule') return <View key={i} style={n.rule} />;
          if (b.kind === 'heading')
            return (
              <Text
                key={i}
                accessibilityRole="header"
                style={b.level === 1 ? n.h1 : b.level === 2 ? n.h2 : n.h3}
              >
                {spans(b.spans)}
              </Text>
            );
          return (
            <Text key={i} style={n.para}>
              {b.kind === 'item' ? '•  ' : ''}
              {spans(b.spans)}
            </Text>
          );
        })}
      </ScrollView>
    </View>
  );
}

const n = StyleSheet.create({
  back: { minHeight: TARGET, justifyContent: 'center', alignSelf: 'flex-start' },
  backText: { fontFamily: fontFamily.semibold, fontSize: 15, color: '#7A5A00' },
  box: { maxHeight: 520, backgroundColor: ink.tone, borderRadius: 8 },
  boxIn: { padding: 14, gap: 8 },
  h1: { fontFamily: fontFamily.semibold, fontSize: 20, color: ink.ink },
  h2: { fontFamily: fontFamily.semibold, fontSize: 17, color: ink.ink, marginTop: 6 },
  h3: { fontFamily: fontFamily.semibold, fontSize: 15, color: ink.ink },
  para: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 21, color: ink.ink2 },
  bold: { fontFamily: fontFamily.semibold, color: ink.ink },
  rule: { height: 1, backgroundColor: ink.lineSoft, marginVertical: 4 },
});

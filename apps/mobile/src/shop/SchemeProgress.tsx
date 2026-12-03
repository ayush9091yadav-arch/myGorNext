import { Pressable, StyleSheet, Text, View } from 'react-native';
import { schemeProgressOf, type SchemeProgress as Progress } from '@mygronext/shared';
import { Icon } from '../account/icons';
import { fontFamily, t, TARGET } from '../theme';

/**
 * The scheme slot on the product page (owner 27-11-2026, Amazon's "Shop for ₹2,275 more, get
 * ₹300 off" bar): the title, a green bar, a sub-line and a ›. Scheme data is not in myGroNext
 * yet, so no screen passes one today; with no real progress it renders nothing.
 */
export function SchemeProgress({
  scheme,
  onOpen,
}: {
  scheme: Progress | null | undefined;
  onOpen?: () => void;
}) {
  const s = schemeProgressOf(scheme);
  if (!s) return null;
  const pct = s.progress === null ? null : Math.round(s.progress * 100);
  const body = (
    <>
      <View style={x.text}>
        <Text style={x.title}>{s.title}</Text>
        {pct !== null && (
          <View
            style={x.bar}
            accessibilityRole="progressbar"
            accessibilityLabel={s.title}
            accessibilityValue={{ min: 0, max: 100, now: pct }}
          >
            <View style={[x.fill, { width: `${pct}%` }]} />
          </View>
        )}
        {s.sub ? <Text style={x.sub}>{s.sub}</Text> : null}
      </View>
      {onOpen && <Icon name="chevron" size={20} />}
    </>
  );
  return onOpen ? (
    <Pressable accessibilityRole="link" onPress={onOpen} style={x.box}>
      {body}
    </Pressable>
  ) : (
    <View style={x.box}>{body}</View>
  );
}

const x = StyleSheet.create({
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: TARGET,
    padding: 12,
    borderWidth: 1,
    borderColor: t.line200,
    borderRadius: 8,
    backgroundColor: t.surface,
  },
  text: { flex: 1, gap: 6 },
  title: { fontFamily: fontFamily.bold, fontSize: 14, color: t.ink900 },
  bar: { height: 6, borderRadius: 3, overflow: 'hidden', backgroundColor: t.line200 },
  fill: { height: 6, borderRadius: 3, backgroundColor: t.green700 },
  sub: { fontFamily: fontFamily.regular, fontSize: 13, color: t.ink600 },
});

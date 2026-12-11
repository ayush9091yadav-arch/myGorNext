import { Image, Linking, StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../ui/Press';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import logo from '../../assets/brand/mygronext-lockup-light.png';
import { fontFamily, ink, TARGET } from '../theme';
import { BackIcon } from './icons';
import { useCallUrl } from '../contact';

interface Props {
  /** The back button's spoken label ("Change number" or "Back"); no button when absent. */
  back?: string;
  onBack?: () => void;
}

/**
 * The white bar of the later sign-in steps (Ruling 392: a hairline under it, as the app's top
 * bar, no yellow line): the top inset as padding, back
 * chevron, 30pt logo, and "Help" that calls GroNext. Stateless, so it reads the insets only.
 */
export function Bar({ back, onBack }: Props) {
  const callUrl = useCallUrl();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[
        styles.bar,
        {
          paddingTop: insets.top,
          minHeight: 60 + insets.top,
          paddingLeft: 8 + insets.left,
          paddingRight: 8 + insets.right,
        },
      ]}
    >
      {back && onBack ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={back}
          onPress={onBack}
          hitSlop={4}
          style={styles.back}
        >
          <BackIcon />
        </Pressable>
      ) : (
        <View style={styles.backSpace} />
      )}
      <Image
        source={logo}
        style={styles.logo}
        accessible
        accessibilityRole="image"
        accessibilityLabel="myGroNext"
        resizeMode="contain"
      />
      <View style={styles.grow} />
      {callUrl && (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="Help, call GroNext"
          onPress={() => void Linking.openURL(callUrl)}
          style={styles.help}
        >
          <Text style={styles.helpText}>Help</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: ink.white,
    borderBottomWidth: 1,
    borderBottomColor: ink.lineBar,
  },
  back: { minWidth: TARGET, minHeight: TARGET, alignItems: 'center', justifyContent: 'center' },
  backSpace: { width: 8 },
  logo: { height: 25, width: 140, marginLeft: 4 },
  grow: { flex: 1 },
  help: { minHeight: TARGET, minWidth: TARGET, paddingHorizontal: 12, justifyContent: 'center' },
  helpText: { fontFamily: fontFamily.semibold, fontSize: 15, color: ink.ink },
});

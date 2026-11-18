import {
  Montserrat_400Regular,
  Montserrat_500Medium,
  Montserrat_600SemiBold,
  Montserrat_700Bold,
  useFonts,
} from '@expo-google-fonts/montserrat';
import { StatusBar } from 'expo-status-bar';
import { StyleSheet, Text, View, useColorScheme } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { BRAND } from '@mygronext/shared';
import { fontFamily, fontSize, palette, space } from './theme';

function Home() {
  const insets = useSafeAreaInsets();
  const colors = palette(useColorScheme());
  const [fontsLoaded] = useFonts({
    [fontFamily.regular]: Montserrat_400Regular,
    [fontFamily.medium]: Montserrat_500Medium,
    [fontFamily.semibold]: Montserrat_600SemiBold,
    [fontFamily.bold]: Montserrat_700Bold,
  });
  return (
    <View
      style={[
        styles.screen,
        {
          backgroundColor: colors.bg,
          paddingTop: insets.top + space[6],
          paddingBottom: insets.bottom + space[6],
          paddingLeft: insets.left + space[4],
          paddingRight: insets.right + space[4],
        },
      ]}
    >
      <Text
        accessibilityRole="header"
        style={[
          styles.title,
          { color: colors.text },
          fontsLoaded ? { fontFamily: fontFamily.bold } : styles.titleFallback,
        ]}
      >
        {BRAND.name}
      </Text>
    </View>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <Home />
      <StatusBar style="auto" />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, justifyContent: 'flex-start' },
  titleFallback: { fontWeight: '700' },
  title: { fontSize: fontSize['2xl'], lineHeight: fontSize['2xl'] * 1.15 },
});

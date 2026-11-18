import { useFonts } from 'expo-font';
import { Inter_400Regular } from '@expo-google-fonts/inter/400Regular';
import { Inter_500Medium } from '@expo-google-fonts/inter/500Medium';
import { Inter_600SemiBold } from '@expo-google-fonts/inter/600SemiBold';
import { StatusBar } from 'expo-status-bar';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { BRAND } from '@mygronext/shared';
import { fontFamily, fontSize, light as colors, space } from './theme';

function Home() {
  const insets = useSafeAreaInsets();
  const [fontsLoaded] = useFonts({
    [fontFamily.regular]: Inter_400Regular,
    [fontFamily.medium]: Inter_500Medium,
    [fontFamily.semibold]: Inter_600SemiBold,
  });
  return (
    <View
      style={[
        styles.screen,
        {
          backgroundColor: colors.bg,
          paddingTop: insets.top + space[6],
          paddingBottom: insets.bottom + space[6],
          paddingLeft: insets.left + space[5],
          paddingRight: insets.right + space[5],
        },
      ]}
    >
      <Text
        accessibilityRole="header"
        style={[
          styles.title,
          { color: colors.text },
          fontsLoaded ? { fontFamily: fontFamily.semibold } : styles.titleFallback,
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
      <StatusBar style="dark" />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, justifyContent: 'flex-start' },
  titleFallback: { fontWeight: '600' },
  title: { fontSize: fontSize['2xl'], lineHeight: fontSize['2xl'] * 1.2 },
});

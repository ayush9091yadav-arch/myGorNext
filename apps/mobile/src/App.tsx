import { StatusBar } from 'expo-status-bar';
import { StyleSheet, Text, View, useColorScheme } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { BRAND } from '@mygronext/shared';
import { fontSize, palette, space } from './theme';

function Home() {
  const insets = useSafeAreaInsets();
  const colors = palette(useColorScheme());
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
      <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>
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
  title: { fontSize: fontSize['2xl'], fontWeight: '700', lineHeight: fontSize['2xl'] * 1.15 },
});

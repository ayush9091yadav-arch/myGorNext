import { useState } from 'react';
import { Image, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { callUrl, istToday, type Me } from '@mygronext/shared';
import logo from '../assets/brand/mygronext-lockup-light.png';
import { AccountScreen, ROLE_NAME } from './account/AccountScreen';
import { DocumentsScreen } from './account/DocumentsScreen';
import { HomeScreen } from './account/HomeScreen';
import { Icon } from './account/icons';
import { LedgerScreen } from './account/LedgerScreen';
import { tabsFor, type Tab } from './account/model';
import { OutstandingScreen } from './account/OutstandingScreen';
import { TabBar } from './account/TabBar';
import { useSession } from './session';
import { fontFamily, t, TARGET } from './theme';

/**
 * The signed-in app (design 22-11-2026): the band (logo, call GroNext, a visible Log out), the
 * firm strip, the open screen, and the bottom tab bar. The ledger tab only for ledger roles.
 */
export function Home({ me }: { me: Me }) {
  const insets = useSafeAreaInsets();
  const { logout, reload } = useSession();
  const tabs = tabsFor(me.role);
  const [tab, setTab] = useState<Tab>('home');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const today = istToday(new Date());
  const go = (x: Tab) => setTab(tabs.includes(x) ? x : 'home');

  const doLogout = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    const out = await logout();
    if (!out) {
      setError('You were not logged out. Try again.');
      setBusy(false);
    }
  };

  return (
    <View style={s.screen}>
      <View
        style={[
          s.band,
          {
            paddingTop: 8 + insets.top,
            paddingLeft: 16 + insets.left,
            paddingRight: 8 + insets.right,
          },
        ]}
      >
        <Image
          source={logo}
          style={s.logo}
          accessible
          accessibilityRole="image"
          accessibilityLabel="myGroNext"
          resizeMode="contain"
        />
        <View style={s.grow} />
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="Call GroNext"
          onPress={() => void Linking.openURL(callUrl())}
          style={s.icBtn}
        >
          <Icon name="phone" size={22} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ busy }}
          onPress={() => void doLogout()}
          style={s.logout}
        >
          <Text style={s.logoutText}>{busy ? 'Logging out…' : 'Log out'}</Text>
        </Pressable>
      </View>
      <View style={[s.firm, { paddingLeft: 16 + insets.left, paddingRight: 16 + insets.right }]}>
        <Icon name="building" size={18} color={t.ink700} />
        <Text style={s.firmName} numberOfLines={1}>
          {me.firm.name}
        </Text>
        <Text style={s.firmRole}>{ROLE_NAME[me.role]}</Text>
      </View>
      {error !== '' && (
        <Text style={s.error} accessibilityRole="alert">
          {error}
        </Text>
      )}
      {me.newDevice && (
        <View style={s.banner} accessibilityRole="alert">
          <Text style={s.bannerText}>
            New login on <Text style={s.bold}>{me.newDevice.label}</Text>. If it was not you, log it
            out under Account, Your devices.
          </Text>
        </View>
      )}
      <View style={s.grow}>
        {tab === 'home' && <HomeScreen me={me} today={today} go={go} />}
        {tab === 'outstanding' && (
          <OutstandingScreen today={today} mayLedger={tabs.includes('ledger')} go={go} />
        )}
        {tab === 'ledger' && tabs.includes('ledger') && <LedgerScreen today={today} />}
        {tab === 'documents' && <DocumentsScreen today={today} />}
        {tab === 'account' && (
          <AccountScreen me={me} today={today} onAllOut={() => void reload()} />
        )}
      </View>
      <TabBar tabs={tabs} current={tab} onPick={go} />
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.floor },
  band: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingBottom: 8,
    backgroundColor: t.band,
    borderBottomWidth: 1,
    borderBottomColor: t.line300,
  },
  logo: { height: 22, width: 124 },
  grow: { flex: 1 },
  icBtn: { minWidth: TARGET, minHeight: TARGET, alignItems: 'center', justifyContent: 'center' },
  logout: { minHeight: TARGET, paddingHorizontal: 10, justifyContent: 'center' },
  logoutText: { fontFamily: fontFamily.medium, fontSize: 15, color: t.ink900 },
  firm: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 40,
    backgroundColor: t.surface,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
  },
  firmName: { flexShrink: 1, fontFamily: fontFamily.semibold, fontSize: 14, color: t.ink900 },
  firmRole: { fontFamily: fontFamily.regular, fontSize: 12, color: t.ink600 },
  error: {
    padding: 12,
    fontFamily: fontFamily.regular,
    fontSize: 14,
    color: t.red700,
    backgroundColor: t.surface,
  },
  banner: {
    margin: 8,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: t.noteEdge,
    backgroundColor: t.noteBg,
  },
  bannerText: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 21, color: t.ink900 },
  bold: { fontFamily: fontFamily.semibold },
});

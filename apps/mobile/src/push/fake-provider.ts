import { FAKE_APP_TOKEN_PREFIX } from '@mygronext/shared';
import { Platform } from 'react-native';
import type { AppPushProvider } from './provider';

const hex = (n: number) =>
  Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('');

/**
 * Mode `fake` (development and test only, Ruling 324): permission without a prompt and a token
 * that only the fake sender accepts (FAKE_APP_TOKEN_PREFIX, fits both token shapes), in memory.
 */
export function fakeProvider(): AppPushProvider {
  let token: string | null = null;
  return {
    capable: () => true,
    permission: () => Promise.resolve('granted'),
    request: () => Promise.resolve('granted'),
    token() {
      token ??=
        Platform.OS === 'ios'
          ? `${FAKE_APP_TOKEN_PREFIX}${hex(56)}`
          : `${FAKE_APP_TOKEN_PREFIX}${hex(56)}:fake`;
      return Promise.resolve(token);
    },
    onTap: () => () => undefined,
    initialTap: () => Promise.resolve(null),
    onReceive: () => () => undefined,
    canAskAgain: () => Promise.resolve(true),
    setBadge: () => Promise.resolve(),
    forget: () => Promise.resolve(),
  };
}

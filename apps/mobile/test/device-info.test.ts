import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DeviceInfoBody } from '@mygronext/shared';
import { rnMock } from './rn-shim';

// Owner 08-12-2026: the device-info report: what is built, how often it is sent.
const UPDATE = '0B1C2D3E-4F50-4C3B-9A8E-6F1C2B8E1D2A';
const native = vi.hoisted(() => ({
  perm: { granted: false, status: 'undetermined', canAskAgain: true } as Record<string, unknown>,
  os: 'ios' as string,
  version: '1.1.0' as string | undefined,
  capable: true,
  updateId: null as string | null,
  fail: false,
  idiom: 'phone' as string,
}));
vi.mock('react-native', () => {
  const m = rnMock();
  return {
    ...m,
    Platform: {
      get OS() {
        return native.os;
      },
      get constants() {
        return native.os === 'ios'
          ? { interfaceIdiom: native.idiom }
          : { Manufacturer: 'OnePlus', Brand: 'OnePlus', Model: 'KB2001', Release: '14' };
      },
      get Version() {
        return native.os === 'ios' ? '19.2' : 35;
      },
    },
  };
});
vi.mock('expo-notifications', () => ({
  AndroidImportance: { HIGH: 4, DEFAULT: 3 },
  setNotificationHandler: () => undefined,
  getPermissionsAsync: async () => {
    if (native.fail) throw new Error('no module');
    return native.perm;
  },
}));
vi.mock('expo-updates', () => ({
  get updateId() {
    return native.updateId;
  },
  runtimeVersion: '1.1.0',
}));
vi.mock('expo-constants', () => ({
  default: {
    get expoConfig() {
      return {
        version: native.version,
        ios: { buildNumber: '12' },
        android: { versionCode: 34 },
        extra: { apiBaseUrl: 'https://my.gronext.in', push: native.capable },
      };
    },
  },
}));
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'W',
  getItemAsync: async () => 'sid-1',
  setItemAsync: async () => undefined,
  deleteItemAsync: async () => undefined,
}));

const di = await import('../src/push/device-info');

let calls: { url: string; method: string; body: unknown; headers: Headers }[] = [];
let status = 204;
beforeEach(() => {
  calls = [];
  status = 204;
  native.perm = { granted: false, status: 'undetermined', canAskAgain: true };
  native.os = 'ios';
  native.version = '1.1.0';
  native.capable = true;
  native.updateId = null;
  native.fail = false;
  native.idiom = 'phone';
  di.resetDeviceInfoReport();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({
        url,
        method: init.method ?? 'GET',
        body: typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
        headers: init.headers as Headers,
      });
      return status === 204 ? new Response(null, { status: 204 }) : new Response('{}', { status });
    }),
  );
});

describe('buildDeviceInfo', () => {
  it('describes the build and passes the shared validation', () => {
    native.updateId = UPDATE;
    const b = di.buildDeviceInfo('granted');
    expect(b).toEqual({
      appVersion: '1.1.0',
      build: '12',
      updateId: UPDATE.toLowerCase(),
      runtimeVersion: '1.1.0',
      os: 'ios',
      osVersion: '19.2',
      maker: 'Apple',
      model: 'iPhone',
      pushCapable: true,
      pushPermission: 'granted',
    });
    expect(DeviceInfoBody.safeParse(b).success).toBe(true);
  });
  it('an embedded launch has no update id; Android sends the version code and API level; a non-push build says so', () => {
    native.os = 'android';
    native.capable = false;
    expect(di.buildDeviceInfo('unknown')).toMatchObject({
      updateId: null,
      build: '34',
      osVersion: '35',
      os: 'android',
      pushCapable: false,
      pushPermission: 'unknown',
    });
  });
  it('names the phone: Android maker and model, iPad on an iPad, nothing invented on iOS', () => {
    native.os = 'android';
    expect(di.buildDeviceInfo('granted')).toMatchObject({ maker: 'OnePlus', model: 'KB2001' });
    native.os = 'ios';
    native.idiom = 'pad';
    expect(di.buildDeviceInfo('granted')).toMatchObject({ maker: 'Apple', model: 'iPad' });
    native.idiom = 'tv';
    expect(di.buildDeviceInfo('granted')).toMatchObject({ model: null });
  });
  it('sends nothing when the app cannot say its version', () => {
    native.version = undefined;
    expect(di.buildDeviceInfo('granted')).toBeNull();
  });
});

describe('reportDeviceInfo', () => {
  it('PUTs /device-info with the bearer and the app version header', async () => {
    await di.reportDeviceInfo(1000);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      method: 'PUT',
      url: 'https://my.gronext.in/v1/device-info',
      body: { pushPermission: 'undetermined', pushCapable: true },
    });
    expect(calls[0]!.headers.get('authorization')).toBe('Bearer sid-1');
    expect(calls[0]!.headers.get('x-app-version')).toBe('1.1.0');
  });
  it('does not repeat the same report within 30 minutes, sends a changed one at once and the same one after 30', async () => {
    await di.reportDeviceInfo(0);
    await di.reportDeviceInfo(di.DEVICE_INFO_EVERY_MS - 1);
    expect(calls).toHaveLength(1);
    native.perm = { granted: true, status: 'granted', canAskAgain: true };
    await di.reportDeviceInfo(60_000);
    expect(calls).toHaveLength(2);
    await di.reportDeviceInfo(60_000 + di.DEVICE_INFO_EVERY_MS);
    expect(calls).toHaveLength(3);
  });
  it('a failed send is tried again on the next call; nothing ever throws', async () => {
    status = 500;
    await expect(di.reportDeviceInfo(0)).resolves.toBeUndefined();
    status = 204;
    await di.reportDeviceInfo(1);
    expect(calls).toHaveLength(2);
  });
  it('a phone that cannot read its permission reports unknown', async () => {
    native.fail = true;
    await di.reportDeviceInfo(0);
    expect(calls[0]!.body).toMatchObject({ pushPermission: 'unknown' });
  });
});

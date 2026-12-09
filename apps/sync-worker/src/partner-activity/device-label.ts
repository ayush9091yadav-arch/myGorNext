/**
 * The human name of a trusted device for the staff Activity panel (owner 09-12-2026): every app
 * device used to be stored as ua_family "app" and label "Unknown device". The app now reports
 * its phone, OS and build (auth.device_info); a browser keeps the label made at sign-in.
 */
export interface DeviceInfoRow {
  app_version: string;
  os: string;
  os_version: string | null;
  maker: string | null;
  model: string | null;
}

/** Android API level -> Android version (the app sends the API level as osVersion). */
const ANDROID: Readonly<Record<number, string>> = {
  36: '16',
  35: '15',
  34: '14',
  33: '13',
  32: '12L',
  31: '12',
  30: '11',
  29: '10',
  28: '9',
  27: '8.1',
  26: '8.0',
  25: '7.1',
  24: '7.0',
};

export const NO_DETAILS_LABEL = 'Phone app (details after next app open)';

export function osText(os: string, osVersion: string | null): string {
  if (os === 'ios') return osVersion ? `iOS ${osVersion}` : 'iOS';
  if (os !== 'android') return os;
  const n = osVersion !== null && /^[0-9]{1,2}$/.test(osVersion) ? Number(osVersion) : null;
  const v = n !== null ? ANDROID[n] : osVersion;
  return v ? `Android ${v}` : 'Android';
}

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** "iPhone", "OnePlus KB2001", "Samsung SM-S918B"; the platform name when the phone said no more. */
export function phoneName(i: DeviceInfoRow): string {
  const model = i.model?.trim() || null;
  const maker = i.maker?.trim() || null;
  if (i.os === 'ios') return model ?? 'iPhone';
  if (model === null) return maker ? `${cap(maker)} phone` : 'Android phone';
  if (maker === null || model.toLowerCase().startsWith(maker.toLowerCase())) return cap(model);
  return `${cap(maker)} ${model}`;
}

/** Label for an app device: with a report "iPhone · iOS 18.2 · app 1.0.2", without one the plain hint. */
export function appLabel(i: DeviceInfoRow | null): string {
  if (i === null) return NO_DETAILS_LABEL;
  return [phoneName(i), osText(i.os, i.os_version), `app ${i.app_version}`].join(' · ');
}

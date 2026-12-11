import * as RN from 'react-native';

/**
 * Native feel (owner 11-12-2026): a yes / no question as the phone's own dialog (UIAlertController
 * on iOS, the Material dialog on Android), the cancel answer first as both platforms place it and
 * a step that cannot be undone marked destructive (red on iOS). Returns false when there is no
 * native dialog (the web build, the node tests): the caller then shows its own in-page question.
 */
export interface NativeQuestion {
  title: string;
  message?: string;
  ok: string;
  cancel?: string;
  destructive?: boolean;
  onOk: () => void;
  onCancel?: () => void;
}

export function confirmNative(q: NativeQuestion, os: string = RN.Platform?.OS ?? 'web'): boolean {
  let alert: typeof RN.Alert.alert | undefined;
  try {
    alert = (RN as { Alert?: { alert?: typeof RN.Alert.alert } }).Alert?.alert;
  } catch {
    alert = undefined; // a stand-in react-native without Alert (the node tests)
  }
  if ((os !== 'ios' && os !== 'android') || typeof alert !== 'function') return false;
  alert(
    q.title,
    q.message,
    [
      { text: q.cancel ?? 'Cancel', style: 'cancel', onPress: q.onCancel },
      { text: q.ok, style: q.destructive ? 'destructive' : 'default', onPress: q.onOk },
    ],
    { cancelable: true, onDismiss: q.onCancel },
  );
  return true;
}

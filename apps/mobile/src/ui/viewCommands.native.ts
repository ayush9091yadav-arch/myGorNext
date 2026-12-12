/* eslint-disable @typescript-eslint/no-require-imports */
import type { ViewCommands } from './viewCommands';

/** The host View's ripple commands on Android and iOS (see viewCommands.ts). */
export function loadViewCommands(): ViewCommands | null {
  try {
    return (
      (
        require('react-native/Libraries/Components/View/ViewNativeComponent') as {
          Commands?: ViewCommands;
        }
      ).Commands ?? null
    );
  } catch {
    return null;
  }
}

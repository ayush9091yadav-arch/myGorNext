import { LogBox } from 'react-native';

// Development builds only: the known import cycles are harmless; keep their notice off the screen.
// Imported first in index.ts, before the modules whose cycles it is about. A release build never
// shows the notice.
if (typeof __DEV__ !== 'undefined' && __DEV__) LogBox.ignoreLogs(['Require cycle:']);

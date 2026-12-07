import './src/devLogs';
import { registerRootComponent } from 'expo';
import App from './src/App';
import { holdSplash } from './src/security/splash';

// The native start-up screen stays until the app is ready (src/security/splash.ts).
holdSplash();

registerRootComponent(App);

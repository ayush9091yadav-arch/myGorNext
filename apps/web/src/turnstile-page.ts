import { getTurnstileToken } from './login/turnstile';

/**
 * The app's Turnstile token page (turnstile.html, Task 14): the app loads it in a hidden WebView,
 * gets ONE token for the OTP request and reloads the page for the next one. The site key is the
 * one baked into the build (no query parameter), and the page talks only to the app's bridge.
 */
interface Bridge {
  postMessage(message: string): void;
}

export async function runTurnstilePage(): Promise<void> {
  const bridge = (window as { ReactNativeWebView?: Bridge }).ReactNativeWebView;
  if (!bridge) return;
  try {
    // Rendered in #ts; after TURNSTILE_TIMEOUT_MS the check gives up and the app gets an error.
    const token = await getTurnstileToken(document.getElementById('ts') ?? document.body);
    bridge.postMessage(JSON.stringify({ type: 'turnstile', token }));
  } catch {
    bridge.postMessage(JSON.stringify({ type: 'turnstile-error' }));
  }
}

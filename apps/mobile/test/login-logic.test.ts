import { describe, expect, it } from 'vitest';
import { BUNDLED_SLIDE_ALTS } from '@mygronext/shared';
import {
  dragFactor,
  allowTurnstileLoad,
  TURNSTILE_ORIGIN_WHITELIST,
  parseBridgeMessage,
  serverSlides,
  shownSlide,
  swipeResult,
  turnstilePageUrl,
} from '../src/login/logic';

describe('slides', () => {
  it('server slides: sorted by order, relative paths on the portal, https only', () => {
    const out = serverSlides(
      [
        { image: 'https://cdn.example/b.webp', alt: 'B', order: 2 },
        { image: '/s/a.webp', alt: 'A', order: 1 },
        { image: 'http://x/c.webp', alt: 'C', order: 3 },
        { image: '//evil/d.webp', alt: 'D', order: 4 },
        { image: 'javascript:alert(1)', alt: 'E', order: 5 },
      ],
      'https://my.gronext.in',
    );
    expect(out).toEqual([
      { uri: 'https://my.gronext.in/s/a.webp', alt: 'A' },
      { uri: 'https://cdn.example/b.webp', alt: 'B' },
    ]);
  });

  it('the bundled set has the five Ruling 392 alts (no Ruling 58 ordering words)', () => {
    expect(BUNDLED_SLIDE_ALTS).toEqual([
      'All your brands in one place',
      'Customer offers, clear and simple',
      'Find any product in a few taps',
      'Your invoices and outstanding, anytime',
      'Your GroNext team, one call away',
    ]);
    expect(BUNDLED_SLIDE_ALTS.join(' ')).not.toMatch(/order|cart|track/i);
  });
});

describe('swipe', () => {
  it('follows the finger at 0.6x, and 0.25x past either end', () => {
    expect(dragFactor(-10, 0, 5)).toBe(0.6);
    expect(dragFactor(10, 0, 5)).toBe(0.25);
    expect(dragFactor(-10, 4, 5)).toBe(0.25);
    expect(dragFactor(10, 2, 5)).toBe(0.6);
  });

  it('changes past 60 or 15% of the width, otherwise springs back', () => {
    expect(swipeResult(-61, 390, 0, 5)).toBe(1);
    expect(swipeResult(-59, 390, 0, 5)).toBe(1); // threshold min(60, 15% of 390 = 58.5)
    expect(swipeResult(-40, 390, 0, 5)).toBe(0);
    expect(swipeResult(70, 390, 0, 5)).toBe(0); // nothing before the first
    expect(swipeResult(70, 390, 3, 5)).toBe(2);
    expect(swipeResult(-70, 0, 4, 5)).toBe(4);
    expect(swipeResult(-59, 0, 1, 5)).toBe(1); // width unknown: 60
  });
});

describe('Turnstile bridge', () => {
  it('reads the token page messages and nothing else', () => {
    expect(parseBridgeMessage('{"type":"turnstile","token":"t1"}')).toEqual({
      kind: 'token',
      token: 't1',
    });
    expect(parseBridgeMessage('{"type":"turnstile-error"}')).toEqual({ kind: 'error' });
    expect(parseBridgeMessage('{"type":"turnstile-interactive"}')).toEqual({ kind: 'interactive' });
    expect(parseBridgeMessage('{"type":"turnstile-interactive-done"}')).toEqual({
      kind: 'interactive-done',
    });
    for (const bad of [
      '',
      'x',
      '{"type":"turnstile"}',
      '{"type":"turnstile","token":""}',
      '{"type":"other"}',
      'null',
    ])
      expect(parseBridgeMessage(bad)).toBeNull();
  });

  it('the token page is on the portal origin over https', () => {
    expect(turnstilePageUrl('https://my.gronext.in')).toBe('https://my.gronext.in/turnstile.html');
  });

  it('the WebView loads only the token page; only Cloudflare may load inside it', () => {
    const o = 'https://my.gronext.in';
    expect(allowTurnstileLoad('https://my.gronext.in/turnstile.html', true, o)).toBe(true);
    expect(allowTurnstileLoad('https://my.gronext.in.evil.com/turnstile.html', true, o)).toBe(
      false,
    );
    expect(allowTurnstileLoad('https://challenges.cloudflare.com/cdn-cgi/x', true, o)).toBe(false);
    expect(allowTurnstileLoad('https://challenges.cloudflare.com/cdn-cgi/x', false, o)).toBe(true);
    expect(allowTurnstileLoad('https://evil.example/', false, o)).toBe(false);
    expect(allowTurnstileLoad('about:blank', false, o)).toBe(true);
    expect(allowTurnstileLoad('tel:123', true, o)).toBe(false);
    expect(allowTurnstileLoad('about:srcdoc', false, o)).toBe(true);
    // Top frame never leaves the portal origin, even to Cloudflare or a look-alike.
    expect(allowTurnstileLoad('https://challenges.cloudflare.com.evil.com/', false, o)).toBe(false);
    expect(allowTurnstileLoad('http://my.gronext.in/turnstile.html', true, o)).toBe(false);
    expect(allowTurnstileLoad('', true, o)).toBe(false);
    expect(allowTurnstileLoad('javascript:alert(1)', false, o)).toBe(false);
  });

  it('the library whitelist is off, so the library never opens a URL outside the app', () => {
    // react-native-webview compiles '*' to /^.*/ (any origin), which matches every origin.
    expect(TURNSTILE_ORIGIN_WHITELIST).toEqual(['*']);
  });
});

describe('12c M2: a server picture that fails to load', () => {
  type S = { source: { uri: string } | number; alt: string };
  const bundled: S[] = [1, 2, 3, 4, 5].map((n) => ({ source: n, alt: `Bundled ${n}` }));
  const server: S = { source: { uri: 'https://cdn.example/2.webp' }, alt: 'Server 2' };
  const key = (x: S) => (typeof x.source === 'number' ? null : x.source.uri);

  it('shows the bundled slide at its position, picture and alt together', () => {
    expect(shownSlide(server, 1, new Set(), bundled, key)).toBe(server);
    expect(shownSlide(server, 1, new Set(['https://cdn.example/2.webp']), bundled, key)).toEqual({
      source: 2,
      alt: 'Bundled 2',
    });
    // Positions past the bundled set wrap round.
    expect(shownSlide(server, 6, new Set(['https://cdn.example/2.webp']), bundled, key)).toEqual(
      bundled[1],
    );
  });

  it('a bundled picture is never replaced (no fallback loop)', () => {
    expect(shownSlide(bundled[0] as S, 0, new Set(['x']), bundled, key)).toBe(bundled[0]);
  });
});

import { createContext } from 'react';

/**
 * Native feel (owner 11-12-2026): tapping the open tab again scrolls its page to the top, as on
 * iOS and in big Android shopping apps. Each tab's page scrollers (EdgeScroll, EdgeList) register
 * here under the tab they sit in (TabScroll, given by TabFade); the one mounted last (the page on
 * top of that tab's stack) answers.
 */
export const TabScroll = createContext<string | null>(null);

const tops = new Map<string, (() => void)[]>();

/** Adds a page's scroll-to-top under `tab`; returns the undo (on unmount). */
export function registerTop(tab: string, fn: () => void): () => void {
  const list = tops.get(tab) ?? [];
  list.push(fn);
  tops.set(tab, list);
  return () => {
    const l = tops.get(tab) ?? [];
    const i = l.lastIndexOf(fn);
    if (i >= 0) l.splice(i, 1);
  };
}

/** Scrolls the open page of `tab` to the top; false when it has none. */
export function scrollTabToTop(tab: string): boolean {
  const l = tops.get(tab);
  const fn = l?.[l.length - 1];
  if (!fn) return false;
  fn();
  return true;
}

import { useCallback, useEffect, useState } from 'react';

/**
 * Ruling 433 (review point 23): "Grid | List" on product lists at computer widths (1024 px and
 * up). The choice is remembered per viewer in this browser under ONE key holding "grid" or "list"
 * and nothing else (no dealer data; the one exception to the no-browser-storage rule, checked by
 * test/no-browser-storage.test.ts). Every read and write is in try/catch: a private window or
 * blocked storage simply starts on Grid.
 */
export type ListView = 'grid' | 'list';
export const VIEW_KEY = 'mygronext.listView';
const WIDE = '(min-width: 1024px)';

function readView(): ListView {
  try {
    return window.localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid';
  } catch {
    return 'grid';
  }
}

function writeView(v: ListView): void {
  try {
    window.localStorage.setItem(VIEW_KEY, v);
  } catch {
    // storage blocked: the choice lasts for this page only
  }
}

/** True from 1024 px, kept current as the window changes. */
function useDesk(): boolean {
  const q = typeof window !== 'undefined' ? window.matchMedia?.(WIDE) : undefined;
  const [on, setOn] = useState(() => q?.matches ?? false);
  useEffect(() => {
    if (!q) return;
    const f = () => setOn(q.matches);
    q.addEventListener?.('change', f);
    return () => q.removeEventListener?.('change', f);
  }, [q]);
  return on;
}

/**
 * The list's view: `shown` is what the page draws (always "grid" under 1024 px, so a phone is
 * unchanged), `toggle` whether the Grid | List control shows.
 */
export function useListViewPref(): {
  shown: ListView;
  toggle: boolean;
  set: (v: ListView) => void;
} {
  const desk = useDesk();
  const [view, setView] = useState<ListView>(readView);
  const set = useCallback((v: ListView) => {
    setView(v);
    writeView(v);
  }, []);
  return { shown: desk ? view : 'grid', toggle: desk, set };
}

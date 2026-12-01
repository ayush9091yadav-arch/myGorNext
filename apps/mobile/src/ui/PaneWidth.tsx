import { createContext, useContext } from 'react';
import { paneColumns } from './panes';
import { useContentWidth, useGridColumns } from './useLayout';

/**
 * The width of the pane a screen is drawn in, or null when it fills the window (always null on a
 * phone). Sizes that follow the width (product-card columns, rail cards) read it instead of the
 * window, so a card is not sized for 960 pt inside a 420 pt pane.
 */
export const PaneWidthContext = createContext<number | null>(null);

/**
 * The pane width, or null. The tests expand function components by calling them outside a React
 * render, where useContext throws; there is no pane then. In a real render it never throws, so
 * the hook order is the same on every render.
 */
function usePane(): number | null {
  try {
    return useContext(PaneWidthContext);
  } catch {
    return null;
  }
}

/** The pane's width, else the content width. */
export function usePaneContentWidth(): number {
  const pane = usePane();
  const content = useContentWidth();
  return pane ?? content;
}

/**
 * Product-card columns: the window's own count outside a pane; inside one, an even count from the
 * pane's width (and `wide`, which stays the window's, so a 2-column pane is still cards, not rows).
 */
export function usePaneGrid(phone = 2): { cols: number; wide: boolean } {
  const pane = usePane();
  const win = useGridColumns(phone);
  return { cols: pane === null ? win : paneColumns(pane), wide: win > 2 };
}

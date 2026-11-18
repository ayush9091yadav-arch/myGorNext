/** Token values mirror apps/web/src/styles/tokens.css so web and app match. */
export const space = { 1: 4, 2: 8, 3: 12, 4: 16, 5: 24, 6: 32, 7: 48 } as const;
export const radius = { sm: 4, md: 8, lg: 12 } as const;
export const fontSize = { sm: 14, base: 16, lg: 18, xl: 22, '2xl': 28, '3xl': 40 } as const;

export interface Palette {
  bg: string;
  surface: string;
  text: string;
  textMuted: string;
  border: string;
  primary: string;
  onPrimary: string;
  accent: string;
  onAccent: string;
  danger: string;
  focus: string;
}

export const light: Palette = {
  bg: '#f8fafc',
  surface: '#ffffff',
  text: '#0f172a',
  textMuted: '#475569',
  border: '#e2e8f0',
  primary: '#0f172a',
  onPrimary: '#ffffff',
  accent: '#0369a1',
  onAccent: '#ffffff',
  danger: '#dc2626',
  focus: '#0369a1',
};

export const dark: Palette = {
  bg: '#020617',
  surface: '#0f172a',
  text: '#f1f5f9',
  textMuted: '#94a3b8',
  border: '#1e293b',
  primary: '#f1f5f9',
  onPrimary: '#0f172a',
  accent: '#38bdf8',
  onAccent: '#020617',
  danger: '#f87171',
  focus: '#38bdf8',
};

export const palette = (scheme: 'light' | 'dark' | null | undefined): Palette =>
  scheme === 'dark' ? dark : light;

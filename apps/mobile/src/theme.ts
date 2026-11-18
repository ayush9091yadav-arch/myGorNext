/** Token values mirror apps/web/src/styles/tokens.css so web and app match. */
export const space = { 1: 4, 2: 8, 3: 12, 4: 16, 5: 24, 6: 32, 7: 48 } as const;
export const radius = { sm: 4, md: 8, lg: 12 } as const;
export const fontSize = { sm: 14, base: 16, lg: 18, xl: 22, '2xl': 28, '3xl': 40 } as const;

export const brand = { gold: '#FFCC00', grey: '#7C7C7C', white: '#FFFFFF' } as const;

/** Montserrat weights bundled with the app (@expo-google-fonts/montserrat); system font until loaded. */
export const fontFamily = {
  regular: 'Montserrat_400Regular',
  medium: 'Montserrat_500Medium',
  semibold: 'Montserrat_600SemiBold',
  bold: 'Montserrat_700Bold',
} as const;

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
  bg: '#F5F5F4',
  surface: '#FFFFFF',
  text: '#171717',
  textMuted: '#5C5C5C',
  border: '#E2E2E2',
  primary: '#F8A90D',
  onPrimary: '#171717',
  accent: '#8A5A00',
  onAccent: '#FFFFFF',
  danger: '#D92D20',
  focus: '#8A5A00',
};

export const dark: Palette = {
  bg: '#0E0E0F',
  surface: '#171717',
  text: '#F2F2F0',
  textMuted: '#A0A0A0',
  border: '#2E2E2E',
  primary: '#F8A90D',
  onPrimary: '#171717',
  accent: '#F8A90D',
  onAccent: '#171717',
  danger: '#F97066',
  focus: '#F8A90D',
};

export const palette = (scheme: 'light' | 'dark' | null | undefined): Palette =>
  scheme === 'dark' ? dark : light;

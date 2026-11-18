/** Token values mirror apps/web/src/styles/tokens.css so web and app match.
 *  Formal, compact look; light mode only for launch. */
export const space = { 1: 2, 2: 4, 3: 8, 4: 12, 5: 16, 6: 24, 7: 32 } as const;
export const radius = { sm: 3, md: 4, lg: 6 } as const;
/** `input` stays 16 to match web (phones never zoom a 16px field). */
export const fontSize = {
  xs: 12,
  sm: 13,
  base: 14,
  lg: 16,
  xl: 18,
  '2xl': 22,
  '3xl': 26,
  input: 16,
} as const;

export const brand = { gold: '#FFCC00', grey: '#888888', white: '#FFFFFF' } as const;

/** Inter weights bundled with the app (@expo-google-fonts/inter); system font until loaded. */
export const fontFamily = {
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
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

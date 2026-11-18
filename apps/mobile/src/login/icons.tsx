import Svg, { Path } from 'react-native-svg';

/** The same line icons as the web (apps/web/src/login/icons.tsx), drawn with react-native-svg. */
interface P {
  size?: number;
  color?: string;
}

export const BackIcon = ({ size = 24, color = '#000' }: P) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M15 5l-7 7 7 7"
      stroke={color}
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

export const ShieldIcon = ({ size = 16, color = '#0B6B3A' }: P) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6l7-3z"
      stroke={color}
      strokeWidth={2}
      strokeLinejoin="round"
    />
    <Path
      d="M8.5 12l2.5 2.5 4.5-5"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

export const AlertIcon = ({ size = 18, color = '#B42318' }: P) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M12 3a9 9 0 100 18 9 9 0 000-18z" stroke={color} strokeWidth={2} />
    <Path d="M12 7.5v5.5M12 16.5v.01" stroke={color} strokeWidth={2.2} strokeLinecap="round" />
  </Svg>
);

export const CallIcon = ({ size = 18, color = '#000' }: P) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M5 4h3.5l1.5 4.5-2.2 1.4a11 11 0 005.3 5.3l1.4-2.2L19 14.5V18a2 2 0 01-2 2A14 14 0 013 6a2 2 0 012-2z"
      stroke={color}
      strokeWidth={2}
      strokeLinejoin="round"
    />
  </Svg>
);

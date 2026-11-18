import Svg, { Circle, Path, Rect } from 'react-native-svg';

/** The same icons as the web (apps/web/src/login/icons.tsx), drawn with react-native-svg. */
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

/** The trust line's shield: filled green with a white tick. */
export const ShieldIcon = ({ size = 18, color = '#0B6B3A' }: P) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Path d="M12 2.5l7.5 3v6c0 4.6-3.2 8.6-7.5 10-4.3-1.4-7.5-5.4-7.5-10v-6z" fill={color} />
    <Path
      d="M8.5 12l2.5 2.5 4.5-5"
      fill="none"
      stroke="#fff"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

/** The alert mark: a filled circle with a white "!". */
export const AlertIcon = ({ size = 22, color = '#B42318' }: P) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Circle cx={12} cy={12} r={10} fill={color} />
    <Rect x={11} y={6.5} width={2} height={7} rx={1} fill="#fff" />
    <Circle cx={12} cy={16.6} r={1.2} fill="#fff" />
  </Svg>
);

export const CallIcon = ({ size = 20, color = '#000' }: P) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Path
      d="M6.6 3.5h2.6l1.4 4.2-2 1.4a12 12 0 0 0 6.3 6.3l1.4-2 4.2 1.4v2.6a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.6 5.7a2 2 0 0 1 2-2.2z"
      fill={color}
    />
  </Svg>
);

/** The flag in the country code, drawn as in the design (an emoji flag differs per phone). */
export const FlagIN = () => (
  <Svg width={24} height={16} viewBox="0 0 24 16">
    <Rect width={24} height={16} rx={2} fill="#fff" />
    <Path d="M0 2a2 2 0 0 1 2-2h20a2 2 0 0 1 2 2v3.4H0z" fill="#F7931E" />
    <Path d="M0 10.6h24V14a2 2 0 0 1-2 2H2a2 2 0 0 1-2-2z" fill="#128807" />
    <Circle cx={12} cy={8} r={1.9} fill="none" stroke="#1A3A8A" strokeWidth={0.8} />
  </Svg>
);

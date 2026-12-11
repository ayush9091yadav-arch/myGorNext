import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { t } from '../theme';

/**
 * The account screens' icons, the same drawings as the web (apps/web/src/account/icons.tsx):
 * 24 grid, 1.75 stroke, round joins. `filled` fills the parts the web marks "fl" (the open tab).
 */
export type IconName =
  | 'home'
  | 'dues'
  | 'documents'
  | 'account'
  | 'phone'
  | 'bell'
  | 'chevron'
  | 'arrow'
  | 'invoice'
  | 'creditNote'
  | 'goodsReturn'
  | 'receipt'
  | 'journal'
  | 'statement'
  | 'cheque'
  | 'devices'
  | 'check'
  | 'clock'
  | 'trend'
  | 'building'
  | 'shop'
  | 'search'
  | 'laptop'
  | 'tv'
  | 'appliance'
  | 'mixer'
  | 'ac'
  | 'cooler'
  | 'heater'
  | 'fan'
  | 'iron'
  | 'washer'
  | 'dishwasher'
  | 'airfryer'
  | 'server'
  | 'tablet'
  | 'monitor'
  | 'box'
  | 'back'
  | 'arrow-back'
  | 'download'
  | 'close'
  | 'trash'
  | 'calendar'
  | 'help'
  | 'switch'
  | 'cart'
  | 'heart'
  | 'share'
  | 'share-android'
  | 'filter'
  | 'percent'
  | 'truck'
  | 'orders'
  | 'pin'
  | 'letter'
  | 'sparkle'
  | 'repeat'
  | 'brands'
  | 'menu'
  | 'alert'
  | 'gift'
  | 'trophy'
  | 'rupee'
  | 'pause'
  | 'down';

interface P {
  name: IconName;
  size?: number;
  color?: string;
  filled?: boolean;
}

export function Icon({ name, size = 24, color = t.ink900, filled = false }: P) {
  const fill = filled ? t.amber100 : 'none';
  const st = {
    stroke: color,
    strokeWidth: 1.75,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    fill: 'none',
  };
  const fl = { ...st, fill };
  const body = (() => {
    switch (name) {
      // Ruling 400: the Wish List heart; `filled` fills it red (on the list).
      case 'heart':
        return (
          <Path
            {...st}
            fill={filled ? t.red700 : 'none'}
            d="M12 20s-7.5-4.6-7.5-10.1A4.4 4.4 0 0 1 12 7.3a4.4 4.4 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z"
          />
        );
      // Ruling 426: share (a box with an arrow up), as the web's
      case 'share':
        return <Path {...st} d="M12 15V4M8 7.5 12 3.5l4 4M6 11H5v9h14v-9h-1" />;
      // Ruling 450: Android's share glyph (three joined dots), as the web's
      case 'share-android':
        return (
          <>
            <Circle {...st} cx={18} cy={5.5} r={2.5} />
            <Circle {...st} cx={6} cy={12} r={2.5} />
            <Circle {...st} cx={18} cy={18.5} r={2.5} />
            <Path {...st} d="m8.2 10.8 7.6-4.1M8.2 13.2l7.6 4.1" />
          </>
        );
      case 'home':
        return (
          <Path {...fl} d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z" />
        );
      case 'dues':
        return (
          <>
            <Rect {...fl} x={3.5} y={6} width={17} height={13} rx={2} />
            <Path {...st} d="M3.5 10h17M7.5 14.5h3M7 6V4.5h10V6" />
          </>
        );
      case 'documents':
        return (
          <>
            <Path
              {...fl}
              d="M6 3.5h8l4.5 4.5v12a.5.5 0 0 1-.5.5H6a.5.5 0 0 1-.5-.5V4a.5.5 0 0 1 .5-.5z"
            />
            <Path {...st} d="M14 3.5V8h4.5M8.5 12.5h7M8.5 16h5" />
          </>
        );
      case 'account':
        return (
          <>
            <Circle {...fl} cx={12} cy={8.5} r={3.75} />
            <Path {...fl} d="M4.75 20a7.25 7.25 0 0 1 14.5 0z" />
          </>
        );
      case 'bell':
        return (
          <>
            <Path {...fl} d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z" />
            <Path {...st} d="M10 20.5a2.2 2.2 0 0 0 4 0" />
          </>
        );
      case 'phone':
        return (
          <Path
            {...st}
            d="M6.6 3.8 9 3.5l1.6 4-2 1.3a10.5 10.5 0 0 0 6.6 6.6l1.3-2 4 1.6-.3 2.4a2 2 0 0 1-2.2 1.7A15.5 15.5 0 0 1 4.9 6a2 2 0 0 1 1.7-2.2z"
          />
        );
      // Ruling 401: Letters (an envelope).
      case 'letter':
        return (
          <>
            <Rect {...fl} x={3.5} y={5.5} width={17} height={13} rx={1.5} />
            <Path {...st} d="m4 7 8 6 8-6" />
          </>
        );
      // Every brand, no one brand featured (owner 24-11).
      case 'brands':
        return (
          <>
            <Rect {...fl} x={3.75} y={3.75} width={7} height={7} rx={2} />
            <Rect {...st} x={13.25} y={3.75} width={7} height={7} rx={2} />
            <Rect {...st} x={3.75} y={13.25} width={7} height={7} rx={2} />
            <Rect {...fl} x={13.25} y={13.25} width={7} height={7} rx={2} />
          </>
        );
      // Ruling 433 (review point 80): Buy again, the repeat arrows.
      case 'repeat':
        return (
          <>
            <Path {...st} d="M16.5 3 19.5 6l-3 3" />
            <Path {...st} d="M4.5 11.5V10a4 4 0 0 1 4-4h11" />
            <Path {...st} d="M7.5 21l-3-3 3-3" />
            <Path {...st} d="M19.5 12.5V14a4 4 0 0 1-4 4h-11" />
          </>
        );
      // Ruling 424: New launches (a sparkle).
      case 'sparkle':
        return (
          <>
            <Path
              {...st}
              d="M12 3.5c.6 3.9 2.6 5.9 6.5 6.5-3.9.6-5.9 2.6-6.5 6.5-.6-3.9-2.6-5.9-6.5-6.5 3.9-.6 5.9-2.6 6.5-6.5z"
            />
            <Path {...st} d="M18.5 15.5v4M16.5 17.5h4" />
          </>
        );
      case 'arrow':
        return <Path {...st} d="M5 12h13.5M13 6.5l5.5 5.5-5.5 5.5" />;
      case 'chevron':
        return <Path {...st} d="m9.5 6 6 6-6 6" />;
      case 'invoice':
        return (
          <Path
            {...st}
            d="M6 3.5h12v17l-2.5-1.5-2 1.5-2-1.5-2 1.5-2-1.5L6 20.5zM9 8.5h6M9 12h6M9 15.5h3.5"
          />
        );
      case 'creditNote':
        return <Path {...st} d="M6 3.5h8l4.5 4.5v12.5H6zM14 3.5V8h4.5M9 14h6" />;
      case 'goodsReturn':
        return (
          <Path
            {...st}
            d="M4.5 8.5 12 4.5l7.5 4v8L12 20.5l-7.5-4zM4.5 8.5 12 12.5l7.5-4M12 12.5v8M9.5 16.5 7.5 15l2-1.5"
          />
        );
      case 'receipt':
        return (
          <>
            <Rect {...st} x={3.5} y={6.5} width={17} height={11} rx={2} />
            <Path {...st} d="M10 9.5h4M10 12h4M10 15.5l2.5-1" />
          </>
        );
      case 'journal':
        return <Path {...st} d="M5 8.5h13.5M15 5l3.5 3.5L15 12M19 15.5H5.5M9 12l-3.5 3.5L9 19" />;
      case 'statement':
        return <Path {...st} d="M8 3.5h10.5v14H8zM5.5 6.5V20.5H16M11 8h4.5M11 11h4.5M11 14h2.5" />;
      case 'cheque':
        return (
          <>
            <Rect {...st} x={3} y={6} width={18} height={12} rx={2} />
            <Path {...st} d="M6.5 14.5c1-1.5 2-1.5 2.5 0s1.5 1.5 2.5 0M14.5 14.5h3M6.5 9.5h11" />
          </>
        );
      case 'devices':
        return (
          <>
            <Rect {...st} x={3} y={5} width={13} height={9.5} rx={1.5} />
            <Path {...st} d="M1.5 18h15" />
            <Rect {...st} x={17.5} y={8.5} width={5} height={10} rx={1.2} />
          </>
        );
      case 'calendar':
        return (
          <>
            <Rect {...st} x={4} y={5.5} width={16} height={14.5} rx={2} />
            <Path {...st} d="M4 10h16M8.5 3.5v4M15.5 3.5v4" />
          </>
        );
      case 'help':
        return (
          <>
            <Circle {...st} cx={12} cy={12} r={8.5} />
            <Path {...st} d="M9.6 9.6a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.6M12 17.2v.1" />
          </>
        );
      case 'switch':
        return <Path {...st} d="M5 8.5h13.5M15 5l3.5 3.5L15 12M19 15.5H5.5M9 12l-3.5 3.5L9 19" />;
      case 'check':
        return <Path {...st} d="m5 12.5 4.5 4.5L19 7.5" />;
      // Review P1 point 64: the error block's icon, a circled "!".
      case 'alert':
        return (
          <>
            <Circle {...st} cx={12} cy={12} r={8.5} />
            <Path {...st} d="M12 7.5v5.5M12 16.4v.1" />
          </>
        );
      // Ruling 438: a Trending search (a line going up).
      case 'trend':
        return <Path {...st} d="m3.5 16.5 5.5-5.5 4 4 7.5-7.5M15 7.5h5.5V13" />;
      case 'clock':
        return (
          <>
            <Circle {...st} cx={12} cy={12} r={8.5} />
            <Path {...st} d="M12 7.5V12l3 2" />
          </>
        );
      case 'building':
        return (
          <Path
            {...st}
            d="M4.5 20V5.5a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1V20M14.5 9.5h4a1 1 0 0 1 1 1V20M3 20h18M8 8.5h3M8 12h3M8 15.5h3"
          />
        );
      case 'shop':
        return (
          <>
            <Path {...fl} d="M5 11.5V19a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7.5" />
            <Path
              {...st}
              d="M3.5 9.5 5 4.5h14l1.5 5a2.83 2.83 0 0 1-5.67 0 2.83 2.83 0 0 1-5.66 0 2.83 2.83 0 0 1-5.67 0zM10 20v-4.5h4V20"
            />
          </>
        );
      case 'search':
        return (
          <>
            <Circle {...st} cx={10.5} cy={10.5} r={6} />
            <Path {...st} d="m15 15 5 5" />
          </>
        );
      case 'laptop':
        return (
          <>
            <Rect {...fl} x={5} y={5} width={14} height={10} rx={1} />
            <Path {...st} d="M2.5 18.5h19M4.5 15h15l1.5 3.5M4.5 15 3 18.5" />
          </>
        );
      case 'tv':
        return (
          <>
            <Rect {...fl} x={3} y={4.5} width={18} height={12} rx={1.5} />
            <Path {...st} d="M8.5 20h7M12 16.5V20" />
          </>
        );
      case 'ac':
        return (
          <>
            <Rect {...fl} x={2} y={6} width={20} height={8} rx={2} />
            <Path {...st} d="M5 11h14M7 17v2.5M12 17v3.5M17 17v2.5" />
          </>
        );
      case 'cooler':
        return (
          <>
            <Rect {...fl} x={5} y={3} width={14} height={18} rx={2} />
            <Path {...st} d="M8 7h8M8 10h8M8 13h8M9 21v-2M15 21v-2" />
          </>
        );
      case 'heater':
        return (
          <>
            <Rect {...fl} x={6.5} y={2.5} width={11} height={15} rx={5.5} />
            <Circle {...st} cx="12" cy="9" r="1.6" />
            <Path {...st} d="M10 17.5v3.5M14 17.5v3.5" />
          </>
        );
      case 'fan':
        return (
          <>
            <Circle {...fl} cx="12" cy="10" r="7" />
            <Circle {...st} cx="12" cy="10" r="1.3" />
            <Path {...st} d="M12 8.7V4.6M13.1 10.7l3.6 2.1M10.9 10.7l-3.6 2.1M12 17v4M8 21h8" />
          </>
        );
      case 'iron':
        return (
          <>
            <Path {...fl} d="M3.5 18h17c0-4.4-3.4-8-8.5-8H7.5z" />
            <Path {...st} d="M9 10V6.5h7.5M7 14.5h0" />
          </>
        );
      case 'washer':
        return (
          <>
            <Rect {...fl} x={4} y={3} width={16} height={18} rx={2} />
            <Circle {...st} cx="12" cy="13.5" r="4.3" />
            <Path {...st} d="M4 7h16M7 5h2.5" />
          </>
        );
      case 'dishwasher':
        return (
          <>
            <Rect {...fl} x={4} y={3} width={16} height={18} rx={2} />
            <Path {...st} d="M4 8h16M7 5.5h3M8.5 12h7" />
          </>
        );
      case 'airfryer':
        return (
          <>
            <Path {...fl} d="M6 7.5h12l-1.2 12.5H7.2z" />
            <Path {...st} d="M8 4h8M9.5 13h5" />
          </>
        );
      case 'server':
        return (
          <>
            <Rect {...fl} x={4} y={3} width={16} height={7.5} rx={1.5} />
            <Rect {...fl} x={4} y={13.5} width={16} height={7.5} rx={1.5} />
            <Path {...st} d="M7.5 6.75h1.5M7.5 17.25h1.5M12 10.5v3" />
          </>
        );
      case 'tablet':
        return (
          <>
            <Rect {...fl} x={5} y={2.5} width={14} height={19} rx={2} />
            <Path {...st} d="M11 18.5h2" />
          </>
        );
      case 'monitor':
        return (
          <>
            <Rect {...fl} x={3} y={4} width={18} height={12} rx={1.5} />
            <Path {...st} d="M12 16v4M8 20h8" />
          </>
        );
      case 'mixer':
        return (
          <>
            <Path {...fl} d="M7.5 5h9l-1.6 8.5H9.1z" />
            <Path {...st} d="M7 3.5h10M16.3 6.5h1.9v4.2h-2.6" />
            <Rect {...fl} x={6} y={14.5} width={12} height={6} rx={1.5} />
            <Circle {...st} cx="12" cy="17.5" r="1.1" />
          </>
        );
      case 'appliance':
        return (
          <>
            <Rect {...fl} x={6} y={3} width={12} height={18} rx={1.5} />
            <Path {...st} d="M6 10h12M9 6v2M9 13v3" />
          </>
        );
      case 'cart':
        return (
          <>
            <Path
              {...fl}
              d="M6.5 7h13.5l-1.6 7.2a1.5 1.5 0 0 1-1.46 1.17H9.1a1.5 1.5 0 0 1-1.47-1.2z"
            />
            <Path {...st} d="M3 4h2.2l2.4 10.2M6.5 7h13.5" />
            <Circle {...st} cx="10" cy="19.5" r="1.3" />
            <Circle {...st} cx="17" cy="19.5" r="1.3" />
          </>
        );
      case 'pin':
        return (
          <>
            <Path {...fl} d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z" />
            <Circle {...st} cx={12} cy={10} r={2.25} />
          </>
        );
      case 'orders':
        return (
          <>
            <Path
              {...fl}
              d="M6 4h12a1 1 0 0 1 1 1v15l-3-1.6-2.5 1.6-1.5-1-1.5 1L8 18.4 5 20V5a1 1 0 0 1 1-1z"
            />
            <Path {...st} d="M9 9h6M9 12.5h6" />
          </>
        );
      case 'box':
        return (
          <>
            <Path {...fl} d="M4 7.5 12 4l8 3.5v9L12 20l-8-3.5z" />
            <Path {...st} d="M4 7.5 12 11l8-3.5M12 11v9" />
          </>
        );
      case 'back':
        return <Path {...st} d="m14.5 6-6 6 6 6" />;
      // native feel: Android's back (Material "arrow_back"); iOS keeps the chevron above
      case 'arrow-back':
        return <Path {...st} d="M19.5 12h-15M10.5 18l-6-6 6-6" />;
      case 'download':
        return <Path {...st} d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14" />;
      case 'close':
        return <Path {...st} d="M6 6l12 12M18 6 6 18" />;
      // owner 27-11 (Amazon cart): the stepper's − at 1 is a bin
      case 'trash':
        return (
          <Path {...st} d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5M10.5 10.5v6M13.5 10.5v6" />
        );
      // owner 27-11: a store's sections (three lines, Amazon's ☰)
      case 'menu':
        return <Path {...st} d="M4 6.5h16M4 12h16M4 17.5h16" />;
      case 'filter':
        return (
          <>
            <Path {...st} d="M4 7h9M17 7h3M4 17h3M11 17h9" />
            <Circle {...st} cx={15} cy={7} r={2} />
            <Circle {...st} cx={9} cy={17} r={2} />
          </>
        );
      // Schemes v2 (04-12-2026), the web's drawings: a free piece, a target's cup, money, paused
      case 'gift':
        return (
          <>
            <Path {...st} d="M4 9h16v3H4zM5.5 12v8h13v-8M12 9v11" />
            <Path {...st} d="M12 9c-1.5-3.5-5-4-5-1.5S10 9 12 9c2 0 5 0 5-1.5S13.5 5.5 12 9" />
          </>
        );
      case 'trophy':
        return (
          <>
            <Path {...st} d="M8 4.5h8v5a4 4 0 0 1-8 0z" />
            <Path {...st} d="M8 6.5H5.5v1.5A3 3 0 0 0 8.5 11M16 6.5h2.5v1.5a3 3 0 0 1-3 3" />
            <Path {...st} d="M12 13.5v3.5M8.5 20h7M9.5 20l.5-3h4l.5 3" />
          </>
        );
      case 'rupee':
        return <Path {...st} d="M7 5h10M7 9h10M10 5c5 0 5 8 0 8H8l7 6.5" />;
      case 'pause':
        return (
          <>
            <Circle {...st} cx={12} cy={12} r={8.5} />
            <Path {...st} d="M10 9v6M14 9v6" />
          </>
        );
      case 'down':
        return <Path {...st} d="m6.5 9.5 5.5 5.5 5.5-5.5" />;
      case 'percent':
        return (
          <>
            <Path {...st} d="M18 6 6 18" />
            <Circle {...st} cx={7.5} cy={7.5} r={2.2} />
            <Circle {...st} cx={16.5} cy={16.5} r={2.2} />
          </>
        );
      case 'truck':
        return (
          <>
            <Path {...fl} d="M2.5 6.5h11v9.5h-11z" />
            <Path {...st} d="M13.5 9.5h4l3 3.2V16h-7" />
            <Circle {...st} cx="6.5" cy="17.5" r="1.6" />
            <Circle {...st} cx="16.5" cy="17.5" r="1.6" />
          </>
        );
    }
  })();
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {body}
    </Svg>
  );
}

export const DOC_GLYPH: Readonly<Record<string, IconName>> = {
  IN: 'invoice',
  CN: 'creditNote',
  GR: 'goodsReturn',
  RCT: 'receipt',
  JE: 'journal',
};

/**
 * One icon set for the account screens: 24px grid, 1.75 stroke, round joins, drawn in
 * currentColor. `fill` parts (class "fl") fill in only where the CSS asks (the open tab).
 * Decorative: every icon is aria-hidden; the control beside it carries the name.
 */
const PATHS = {
  home: (
    <>
      <path
        className="fl"
        d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z"
      />
    </>
  ),
  dues: (
    <>
      <rect className="fl" x="3.5" y="6" width="17" height="13" rx="2" />
      <path d="M3.5 10h17M7.5 14.5h3" />
      <path d="M7 6V4.5h10V6" />
    </>
  ),
  documents: (
    <>
      <path
        className="fl"
        d="M6 3.5h8l4.5 4.5v12a.5.5 0 0 1-.5.5H6a.5.5 0 0 1-.5-.5V4a.5.5 0 0 1 .5-.5z"
      />
      <path d="M14 3.5V8h4.5M8.5 12.5h7M8.5 16h5" />
    </>
  ),
  account: (
    <>
      <circle className="fl" cx="12" cy="8.5" r="3.75" />
      <path className="fl" d="M4.75 20a7.25 7.25 0 0 1 14.5 0z" />
    </>
  ),
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="6" />
      <path d="m15 15 5 5" />
    </>
  ),
  phone: (
    <path d="M6.6 3.8 9 3.5l1.6 4-2 1.3a10.5 10.5 0 0 0 6.6 6.6l1.3-2 4 1.6-.3 2.4a2 2 0 0 1-2.2 1.7A15.5 15.5 0 0 1 4.9 6a2 2 0 0 1 1.7-2.2z" />
  ),
  bell: (
    <>
      <path className="fl" d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z" />
      <path d="M10 20.5a2.2 2.2 0 0 0 4 0" />
    </>
  ),
  chevron: <path d="m9.5 6 6 6-6 6" />,
  down: <path d="m6.5 9.5 5.5 5.5 5.5-5.5" />,
  arrow: <path d="M4.5 12h14.5M13.5 6.5 19 12l-5.5 5.5" />,
  // Ruling 439: the full-screen search's way back (the arrow, mirrored)
  back: <path d="M19.5 12H5M10.5 6.5 5 12l5.5 5.5" />,
  download: <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14" />,
  building: (
    <>
      <path d="M4.5 20V5.5a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1V20M14.5 9.5h4a1 1 0 0 1 1 1V20M3 20h18" />
      <path d="M8 8.5h3M8 12h3M8 15.5h3" />
    </>
  ),
  calendar: (
    <>
      <rect x="4" y="5.5" width="16" height="14.5" rx="2" />
      <path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" />
    </>
  ),
  invoice: (
    <>
      <path d="M6 3.5h12v17l-2.5-1.5-2 1.5-2-1.5-2 1.5-2-1.5L6 20.5z" />
      <path d="M9 8.5h6M9 12h6M9 15.5h3.5" />
    </>
  ),
  creditNote: (
    <>
      <path d="M6 3.5h8l4.5 4.5v12.5H6z" />
      <path d="M14 3.5V8h4.5M9 14h6" />
    </>
  ),
  goodsReturn: (
    <>
      <path d="M4.5 8.5 12 4.5l7.5 4v8L12 20.5l-7.5-4z" />
      <path d="M4.5 8.5 12 12.5l7.5-4M12 12.5v8" />
      <path d="M9.5 16.5 7.5 15l2-1.5" />
    </>
  ),
  receipt: (
    <>
      <rect x="3.5" y="6.5" width="17" height="11" rx="2" />
      <path d="M10 9.5h4M10 12h2.5c1 0 1.5.6 1.5 1.2S13.5 14.5 12.5 14.5L10 15.5M10 12h4" />
    </>
  ),
  journal: (
    <>
      <path d="M5 8.5h13.5M15 5l3.5 3.5L15 12M19 15.5H5.5M9 12l-3.5 3.5L9 19" />
    </>
  ),
  statement: (
    <>
      <path d="M8 3.5h10.5v14H8z" />
      <path d="M5.5 6.5V20.5H16M11 8h4.5M11 11h4.5M11 14h2.5" />
    </>
  ),
  cheque: (
    <>
      <rect x="3" y="6" width="18" height="12" rx="2" />
      <path d="M6.5 14.5c1-1.5 2-1.5 2.5 0s1.5 1.5 2.5 0M14.5 14.5h3M6.5 9.5h11" />
    </>
  ),
  devices: (
    <>
      <rect x="3" y="5" width="13" height="9.5" rx="1.5" />
      <path d="M1.5 18h15" />
      <rect x="17.5" y="8.5" width="5" height="10" rx="1.2" />
    </>
  ),
  switch: (
    <>
      <path d="M5 8.5h13.5M15 5l3.5 3.5L15 12M19 15.5H5.5M9 12l-3.5 3.5L9 19" />
    </>
  ),
  logout: (
    <>
      <path d="M13.5 4.5h-7a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h7M10.5 12H20M16.5 8.5 20 12l-3.5 3.5" />
    </>
  ),
  help: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M9.6 9.6a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.6M12 17.2v.1" />
    </>
  ),
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  info: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5.5M12 7.8v.1" />
    </>
  ),
  close: <path d="M6 6l12 12M18 6 6 18" />,
  truck: (
    <>
      <path className="fl" d="M2.5 6.5h11v9.5h-11z" />
      <path d="M13.5 9.5h4l3 3.2V16h-7" />
      <circle cx="6.5" cy="17.5" r="1.6" />
      <circle cx="16.5" cy="17.5" r="1.6" />
    </>
  ),
  /** Review P1 point 64: the error block's icon, a circled "!". */
  alert: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5v5.5M12 16.4v.1" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  // Ruling 438: a Trending search (a line going up)
  trend: <path d="m3.5 16.5 5.5-5.5 4 4 7.5-7.5M15 7.5h5.5V13" />,
  shop: (
    <>
      <path className="fl" d="M5 11.5V19a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7.5" />
      <path d="M3.5 9.5 5 4.5h14l1.5 5a2.83 2.83 0 0 1-5.67 0 2.83 2.83 0 0 1-5.66 0 2.83 2.83 0 0 1-5.67 0zM10 20v-4.5h4V20" />
    </>
  ),
  laptop: (
    <>
      <rect className="fl" x="5" y="5" width="14" height="10" rx="1" />
      <path d="M2.5 18.5h19M4.5 15h15l1.5 3.5" />
      <path d="M4.5 15 3 18.5" />
    </>
  ),
  tv: (
    <>
      <rect className="fl" x="3" y="4.5" width="18" height="12" rx="1.5" />
      <path d="M8.5 20h7M12 16.5V20" />
    </>
  ),
  appliance: (
    <>
      <rect className="fl" x="6" y="3" width="12" height="18" rx="1.5" />
      <path d="M6 10h12M9 6v2M9 13v3" />
    </>
  ),
  // owner 28-11: a mixer grinder / juicer (a jar on its motor base) for those without a photo
  mixer: (
    <>
      <path className="fl" d="M7.5 5h9l-1.6 8.5H9.1z" />
      <path d="M7 3.5h10M16.3 6.5h1.9v4.2h-2.6" />
      <rect className="fl" x="6" y="14.5" width="12" height="6" rx="1.5" />
      <circle cx="12" cy="17.5" r="1.1" />
    </>
  ),
  // owner 28-11: an outline per product type for products without a photo
  ac: (
    <>
      <rect className="fl" x="2" y="6" width="20" height="8" rx="2" />
      <path d="M5 11h14M7 17v2.5M12 17v3.5M17 17v2.5" />
    </>
  ),
  cooler: (
    <>
      <rect className="fl" x="5" y="3" width="14" height="18" rx="2" />
      <path d="M8 7h8M8 10h8M8 13h8M9 21v-2M15 21v-2" />
    </>
  ),
  heater: (
    <>
      <rect className="fl" x="6.5" y="2.5" width="11" height="15" rx="5.5" />
      <circle cx="12" cy="9" r="1.6" />
      <path d="M10 17.5v3.5M14 17.5v3.5" />
    </>
  ),
  fan: (
    <>
      <circle className="fl" cx="12" cy="10" r="7" />
      <circle cx="12" cy="10" r="1.3" />
      <path d="M12 8.7V4.6M13.1 10.7l3.6 2.1M10.9 10.7l-3.6 2.1M12 17v4M8 21h8" />
    </>
  ),
  iron: (
    <>
      <path className="fl" d="M3.5 18h17c0-4.4-3.4-8-8.5-8H7.5z" />
      <path d="M9 10V6.5h7.5M7 14.5h0" />
    </>
  ),
  washer: (
    <>
      <rect className="fl" x="4" y="3" width="16" height="18" rx="2" />
      <circle cx="12" cy="13.5" r="4.3" />
      <path d="M4 7h16M7 5h2.5" />
    </>
  ),
  dishwasher: (
    <>
      <rect className="fl" x="4" y="3" width="16" height="18" rx="2" />
      <path d="M4 8h16M7 5.5h3M8.5 12h7" />
    </>
  ),
  airfryer: (
    <>
      <path className="fl" d="M6 7.5h12l-1.2 12.5H7.2z" />
      <path d="M8 4h8M9.5 13h5" />
    </>
  ),
  server: (
    <>
      <rect className="fl" x="4" y="3" width="16" height="7.5" rx="1.5" />
      <rect className="fl" x="4" y="13.5" width="16" height="7.5" rx="1.5" />
      <path d="M7.5 6.75h1.5M7.5 17.25h1.5M12 10.5v3" />
    </>
  ),
  tablet: (
    <>
      <rect className="fl" x="5" y="2.5" width="14" height="19" rx="2" />
      <path d="M11 18.5h2" />
    </>
  ),
  monitor: (
    <>
      <rect className="fl" x="3" y="4" width="18" height="12" rx="1.5" />
      <path d="M12 16v4M8 20h8" />
    </>
  ),
  box: (
    <>
      <path className="fl" d="M4 7.5 12 4l8 3.5v9L12 20l-8-3.5z" />
      <path d="M4 7.5 12 11l8-3.5M12 11v9" />
    </>
  ),
  // Plan 13: the cart in the band, and the Orders tab.
  cart: (
    <>
      <path
        className="fl"
        d="M6.5 7h13.2l-1.6 7.2a1.5 1.5 0 0 1-1.5 1.2H9.2a1.5 1.5 0 0 1-1.5-1.2z"
      />
      <path d="M3 4h2.2l1.3 3m0 0h13.2l-1.6 7.2a1.5 1.5 0 0 1-1.5 1.2H9.2a1.5 1.5 0 0 1-1.5-1.2z" />
      <circle cx="9.5" cy="19.5" r="1.25" />
      <circle cx="17" cy="19.5" r="1.25" />
    </>
  ),
  orders: (
    <>
      <path
        className="fl"
        d="M6 4h12a1 1 0 0 1 1 1v15l-3-1.6-2.5 1.6-1.5-1-1.5 1L8 18.4 5 20V5a1 1 0 0 1 1-1z"
      />
      <path d="M6 4h12a1 1 0 0 1 1 1v15l-3-1.6-2.5 1.6-1.5-1-1.5 1L8 18.4 5 20V5a1 1 0 0 1 1-1zM9 9h6M9 12.5h6" />
    </>
  ),
  // Ruling 400: the Wish List heart (filled by the CSS when the product is on the list).
  heart: (
    <path
      className="fl"
      d="M12 20s-7.5-4.6-7.5-10.1A4.4 4.4 0 0 1 12 7.3a4.4 4.4 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z"
    />
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  // Ruling 401: Letters (an envelope) and Share (the file viewer).
  letter: (
    <>
      <rect x="3.5" y="5.5" width="17" height="13" rx="1.5" />
      <path d="m4 7 8 6 8-6" />
    </>
  ),
  share: <path d="M12 15V4M8 7.5 12 3.5l4 4M6 11H5v9h14v-9h-1" />,
  // Ruling 450: Android's (and the web's) share glyph, three joined dots
  'share-android': (
    <>
      <circle cx="18" cy="5.5" r="2.5" />
      <circle cx="6" cy="12" r="2.5" />
      <circle cx="18" cy="18.5" r="2.5" />
      <path d="m8.2 10.8 7.6-4.1M8.2 13.2l7.6 4.1" />
    </>
  ),
  minus: <path d="M5 12h14" />,
  /* owner 27-11 (Amazon cart): the stepper's − at 1 is a bin */
  trash: <path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5M10.5 10.5v6M13.5 10.5v6" />,
  /* Ruling 433: the list's Grid | List views */
  grid: (
    <>
      <rect x="4" y="4" width="6.5" height="6.5" rx="1" />
      <rect x="13.5" y="4" width="6.5" height="6.5" rx="1" />
      <rect x="4" y="13.5" width="6.5" height="6.5" rx="1" />
      <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1" />
    </>
  ),
  list: <path d="M4 6.5h16M4 12h16M4 17.5h16" />,
  filter: (
    <>
      <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
      <circle cx="15" cy="7" r="2" />
      <circle cx="9" cy="17" r="2" />
    </>
  ),
  // Ruling 424: New launches (a sparkle)
  // Ruling 433 (review point 80): Buy again, the repeat arrows
  repeat: (
    <>
      <path d="M16.5 3 19.5 6l-3 3" />
      <path d="M4.5 11.5V10a4 4 0 0 1 4-4h11" />
      <path d="M7.5 21l-3-3 3-3" />
      <path d="M19.5 12.5V14a4 4 0 0 1-4 4h-11" />
    </>
  ),
  sparkle: (
    <>
      <path d="M12 3.5c.6 3.9 2.6 5.9 6.5 6.5-3.9.6-5.9 2.6-6.5 6.5-.6-3.9-2.6-5.9-6.5-6.5 3.9-.6 5.9-2.6 6.5-6.5z" />
      <path d="M18.5 15.5v4M16.5 17.5h4" />
    </>
  ),
  // Every brand, no one brand featured (owner 24-11: a generic entry never shows one brand)
  brands: (
    <>
      <rect className="fl" x="3.75" y="3.75" width="7" height="7" rx="2" />
      <rect x="13.25" y="3.75" width="7" height="7" rx="2" />
      <rect x="3.75" y="13.25" width="7" height="7" rx="2" />
      <rect className="fl" x="13.25" y="13.25" width="7" height="7" rx="2" />
    </>
  ),
  shield: <path d="M12 3.5 5 6v5.5c0 4.2 3 7.6 7 9 4-1.4 7-4.8 7-9V6zM9 12l2.2 2.2L15.5 10" />,
  gift: (
    <>
      <path d="M4 9h16v3H4zM5.5 12v8h13v-8M12 9v11" />
      <path d="M12 9c-1.5-3.5-5-4-5-1.5S10 9 12 9c2 0 5 0 5-1.5S13.5 5.5 12 9" />
    </>
  ),
  card: (
    <>
      <rect x="3" y="5.5" width="18" height="13" rx="2" />
      <path d="M3 10h18M6.5 15h4" />
    </>
  ),
  users: (
    <>
      <circle cx="9" cy="8.5" r="3" />
      <path d="M3.5 19c.5-3 2.7-5 5.5-5s5 2 5.5 5" />
      <path d="M15.5 5.8a3 3 0 0 1 0 5.4M17.5 14.3c1.6.7 2.7 2.3 3 4.7" />
    </>
  ),
  percent: (
    <>
      <path d="M18 6 6 18" />
      <circle cx="7.5" cy="7.5" r="2.2" />
      <circle cx="16.5" cy="16.5" r="2.2" />
    </>
  ),
  // Amazon-v2 (owner 27-11): the voice search, the store menu and the place line
  mic: (
    <>
      <rect className="fl" x="9" y="3.5" width="6" height="11" rx="3" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5" />
    </>
  ),
  menu: (
    <>
      <path d="M4 6.5h16M4 12h16M4 17.5h16" />
    </>
  ),
  /* Schemes v2 (04-12-2026): a target slab's cup, money (₹) and a paused scheme */
  trophy: (
    <>
      <path d="M8 4.5h8v5a4 4 0 0 1-8 0z" />
      <path d="M8 6.5H5.5v1.5A3 3 0 0 0 8.5 11M16 6.5h2.5v1.5a3 3 0 0 1-3 3" />
      <path d="M12 13.5v3.5M8.5 20h7M9.5 20l.5-3h4l.5 3" />
    </>
  ),
  rupee: <path d="M7 5h10M7 9h10M10 5c5 0 5 8 0 8H8l7 6.5" />,
  pause: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M10 9v6M14 9v6" />
    </>
  ),
  pin: (
    <>
      <path className="fl" d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z" />
      <circle cx="12" cy="10" r="2.3" />
    </>
  ),
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({
  name,
  size = 24,
  className,
}: {
  name: IconName;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      className={className ? `ic ${className}` : 'ic'}
      aria-hidden="true"
      viewBox="0 0 24 24"
      width={size}
      height={size}
    >
      {PATHS[name]}
    </svg>
  );
}

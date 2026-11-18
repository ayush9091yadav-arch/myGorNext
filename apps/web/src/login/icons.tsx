/** Icons drawn in the design file (docs/design/login.html); decorative, so hidden from readers. */

export const AlertIcon = () => (
  <svg className="alert-ic" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
    <circle cx="12" cy="12" r="10" fill="currentColor" />
    <rect x="11" y="6.5" width="2" height="7" rx="1" fill="#fff" />
    <circle cx="12" cy="16.6" r="1.2" fill="#fff" />
  </svg>
);

export const ShieldIcon = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
    <path d="M12 2.5l7.5 3v6c0 4.6-3.2 8.6-7.5 10-4.3-1.4-7.5-5.4-7.5-10v-6z" fill="currentColor" />
    <path
      d="M8.5 12l2.5 2.5 4.5-5"
      fill="none"
      stroke="#fff"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export const CallIcon = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
    <path
      d="M6.6 3.5h2.6l1.4 4.2-2 1.4a12 12 0 0 0 6.3 6.3l1.4-2 4.2 1.4v2.6a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.6 5.7a2 2 0 0 1 2-2.2z"
      fill="currentColor"
    />
  </svg>
);

export const PasteIcon = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
    <rect
      x="5.5"
      y="4.5"
      width="13"
      height="16"
      rx="2"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    />
    <path
      d="M9 4.5V3.5h6v1M9 11h6M9 15h4"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    />
  </svg>
);

/** The done step's tick: the stroke is drawn in (login.css `.tick path`). */
export const TickIcon = () => (
  <svg className="tick" viewBox="0 0 32 32" width="32" height="32" aria-hidden="true">
    <path
      d="M8 16.5l5.5 5.5L24.5 10.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="3.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export const BackIcon = () => (
  <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
    <path
      d="M15 5l-7 7 7 7"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/** The locked screen's padlock (design: state=locked). */
export const LockIcon = () => (
  <svg viewBox="0 0 32 32" width="32" height="32" aria-hidden="true">
    <rect x="6" y="14" width="20" height="14" rx="3" fill="currentColor" />
    <path
      d="M10.5 14v-3.5a5.5 5.5 0 0 1 11 0V14"
      fill="none"
      stroke="currentColor"
      strokeWidth="3"
    />
  </svg>
);

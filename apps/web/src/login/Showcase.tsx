import {
  LOGIN_BRANDS,
  LOGIN_HEADLINE,
  LOGIN_SCENE_ALT,
  LOGIN_SCENE_SIZE,
  LOGIN_VALUES,
} from '@mygronext/shared';
import scene from '../assets/login/scene.webp';

/**
 * Ruling 434: the number step's still showcase. One scene of official brand renders (a Toshiba
 * refrigerator, a Dell laptop, a Bosch washer; hero-art SOURCES.md) in a box of its own ratio,
 * and the headline. Phones: under the logo row, over the form; computers: the left column.
 */
export function ShowcaseTop() {
  return (
    <div className="show-top">
      <div className="show-pic">
        <img
          src={scene}
          alt={LOGIN_SCENE_ALT}
          width={LOGIN_SCENE_SIZE.width}
          height={LOGIN_SCENE_SIZE.height}
          decoding="async"
          fetchPriority="high"
          draggable={false}
        />
      </div>
      <p className="show-head">{LOGIN_HEADLINE}</p>
    </div>
  );
}

/** The three facts and the brands A to Z, as text. Phones: under the form; computers: left. */
export function ShowcaseMore() {
  return (
    <div className="show-more">
      <ul className="show-facts" aria-label="What you can do on myGroNext">
        {LOGIN_VALUES.map((line, i) => (
          <li key={line}>
            <FactIcon index={i} />
            {line}
          </li>
        ))}
      </ul>
      <div className="show-brands">
        <p id="show-brands-t">Brands on myGroNext</p>
        <ul aria-labelledby="show-brands-t">
          {LOGIN_BRANDS.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** Line icons for the facts (stock box, delivery van, firms); decorative. */
function FactIcon({ index }: { index: number }) {
  const paths = [
    <>
      <path d="M3.5 7.5 12 3l8.5 4.5v9L12 21l-8.5-4.5z" />
      <path d="M3.5 7.5 12 12l8.5-4.5M12 12v9" />
    </>,
    <>
      <path d="M2.5 6h11v10h-11zM13.5 9.5h4l3 3.5v3h-7" />
      <circle cx="6.5" cy="17.5" r="1.8" />
      <circle cx="17" cy="17.5" r="1.8" />
    </>,
    <>
      <path d="M3.5 20.5h17M5.5 20.5V8l6-3.5v16M11.5 9.5h7v11" />
      <path d="M8 10v.01M8 13.5v.01M8 17v.01M15 13v.01M15 16.5v.01" />
    </>,
  ];
  return (
    <svg
      className="show-ic"
      viewBox="0 0 24 24"
      width="22"
      height="22"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[index]}
    </svg>
  );
}

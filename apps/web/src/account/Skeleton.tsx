import type { CSSProperties, ReactNode } from 'react';
import './skeleton.css';

/** Class names, skipping the false ones (ui.tsx's `cx`, kept here so ui.tsx can re-export us). */
const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');
const px = (v: number | string | undefined) => (typeof v === 'number' ? `${v}px` : v);

/**
 * Ruling 406: one grey block of a skeleton. `--skel-fill`, pulsing over `--skel-pulse` down to
 * .55 opacity; still (no animation at all) when the person asks for reduced motion. Always
 * hidden from screen readers: the skeleton around it says "Loading…" once.
 */
export function SkeletonBlock({
  width,
  height,
  radius,
  className,
}: {
  width?: number | string;
  height?: number | string;
  radius?: number | string;
  className?: string;
}) {
  const style: CSSProperties = {};
  if (width !== undefined) style.width = px(width);
  if (height !== undefined) style.height = px(height);
  if (radius !== undefined) style.borderRadius = px(radius);
  return <span className={cx('sk', className)} style={style} aria-hidden="true" />;
}

/** The shapes a page loads in: each looks like what will replace it (no jump when it comes). */
export type SkeletonShape = 'rows' | 'rail' | 'grid' | 'page' | 'orders' | 'outstanding' | 'table';

/** A product card's place: the square photo, two name lines, the price line. */
function CardBlock() {
  return (
    <span className="sk-card">
      <SkeletonBlock className="sk-photo" />
      <SkeletonBlock height={12} />
      <SkeletonBlock height={12} width="70%" />
      <SkeletonBlock height={16} width="45%" />
    </span>
  );
}

const times = (n: number, f: (i: number) => ReactNode) => Array.from({ length: n }, (_, i) => f(i));

function Shape({
  shape,
  rows,
  className,
}: {
  shape: SkeletonShape;
  rows: number;
  className?: string;
}) {
  switch (shape) {
    case 'rail':
      return (
        <div className={cx('mod rail-mod sk-rail', className)} aria-hidden="true">
          <SkeletonBlock className="sk-title" height={18} width={160} />
          <div className="sk-rail-row">
            {times(Math.max(rows, 4), (i) => (
              <CardBlock key={i} />
            ))}
          </div>
        </div>
      );
    case 'grid':
      return (
        <div className={cx('sk-grid', className)} aria-hidden="true">
          {times(Math.max(rows, 6), (i) => (
            <CardBlock key={i} />
          ))}
        </div>
      );
    case 'page':
      return (
        <div className={cx('mod sk-page', className)} aria-hidden="true">
          <SkeletonBlock className="sk-photo sk-page-photo" />
          <div className="sk-page-side">
            <SkeletonBlock height={22} width="90%" />
            <SkeletonBlock height={22} width="60%" />
            <SkeletonBlock height={14} width="35%" />
            <SkeletonBlock height={28} width="40%" className="sk-gap" />
            <SkeletonBlock height={44} radius="var(--r-pill)" className="sk-gap" />
            {times(4, (i) => (
              <SkeletonBlock key={i} height={14} width={i % 2 ? '70%' : '100%'} />
            ))}
          </div>
        </div>
      );
    case 'orders':
      return (
        <div className={cx('mod sk-orders', className)} aria-hidden="true">
          {times(rows, (i) => (
            <div key={i} className="sk-order">
              <SkeletonBlock width={52} height={52} radius="var(--r-tile)" />
              <span className="sk-order-body">
                <SkeletonBlock height={15} width="40%" />
                <SkeletonBlock height={12} width="60%" />
                <SkeletonBlock height={12} width="35%" />
              </span>
              <SkeletonBlock height={16} width={72} />
            </div>
          ))}
        </div>
      );
    case 'outstanding':
      return (
        <div className={cx('sk-outstanding', className)} aria-hidden="true">
          <div className="sk-money">
            <SkeletonBlock height={14} width={140} />
            <SkeletonBlock height={34} width={220} />
            <SkeletonBlock height={12} radius="var(--r-pill)" className="sk-gap" />
          </div>
          <div className="sk-chips">
            {times(4, (i) => (
              <SkeletonBlock key={i} height={32} width={84} radius="var(--r-pill)" />
            ))}
          </div>
          <div className="mod sk-table">
            {times(rows, (i) => (
              <div key={i} className="sk-trow">
                <SkeletonBlock height={14} width="60%" />
                <SkeletonBlock height={14} width={72} />
                <SkeletonBlock height={14} width={88} />
              </div>
            ))}
          </div>
        </div>
      );
    case 'table':
      // Documents: a list of rows (number and date, a figure, a status), no photo.
      return (
        <div className={cx('mod sk-table', className)} aria-hidden="true">
          {times(rows, (i) => (
            <div key={i} className="sk-trow">
              <SkeletonBlock height={14} width="60%" />
              <SkeletonBlock height={14} width={72} />
              <SkeletonBlock height={14} width={88} />
            </div>
          ))}
        </div>
      );
    case 'rows':
      return (
        <div className={cx('skel', className)} aria-hidden="true">
          {times(rows, (i) => (
            <SkeletonBlock key={i} className="skel-line" />
          ))}
        </div>
      );
  }
}

/**
 * C26 (Ruling 406): a placeholder the shape of the module, shown while it loads. The blocks are
 * hidden from screen readers; one visually hidden status says "Loading…".
 */
export function Skeleton({
  shape = 'rows',
  rows = shape === 'outstanding' ? 5 : 3,
  className,
  label = 'Loading…',
}: {
  shape?: SkeletonShape;
  rows?: number;
  className?: string;
  label?: string;
}) {
  return (
    <div className="sk-wrap">
      <span className="sr-only" role="status">
        {label}
      </span>
      <Shape shape={shape} rows={rows} className={className} />
    </div>
  );
}

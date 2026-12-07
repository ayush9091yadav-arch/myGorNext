import { useState } from 'react';
import { HP_SPEC_ROWS_SHOWN, type ProductHp } from '@mygronext/shared';
import { Icon } from '../account/icons';
import { cx } from '../account/ui';
import { ProductCarousel } from './Carousel';

/**
 * HP product content on a product page (owner 07-12-2026, "Build up"): what HP says about the
 * item, from the catalogue feed's `hp` object, shown under our own blocks and never instead of
 * our price, stock, warranty or name. Each block renders nothing when HP sent nothing for it.
 * Pictures are in the gallery (ProductPage); links open on HP's own hosts.
 */

/** "About this item" from HP: the overview and the key selling points. */
export function HpAbout({ hp }: { hp: ProductHp | undefined }) {
  if (!hp) return null;
  const hasText = hp.overview !== undefined || hp.ksps.length > 0 || hp.inTheBox !== undefined;
  if (!hasText) return null;
  return (
    <section className="pp-about pp-hp" aria-labelledby="h-hp-about">
      <h2 id="h-hp-about" className="pp-sub">
        About this item
      </h2>
      {hp.overview !== undefined && <p className="pp-hp-overview">{hp.overview}</p>}
      {hp.ksps.length > 0 && (
        <ul className="pp-points pp-hp-ksps">
          {hp.ksps.map((k) => (
            <li key={k.headline}>
              <b>{k.headline}</b>
              {k.description !== undefined && k.description !== '' && <span> {k.description}</span>}
            </li>
          ))}
        </ul>
      )}
      {hp.inTheBox !== undefined && (
        <p className="pp-hp-box">
          <b>In the box:</b> {hp.inTheBox}
        </p>
      )}
    </section>
  );
}

/** HP's grouped specifications; collapsed after HP_SPEC_ROWS_SHOWN rows. */
export function HpSpecs({ hp }: { hp: ProductHp | undefined }) {
  const [all, setAll] = useState(false);
  if (!hp) return null;
  const rows: { group: string; name: string; value: string }[] = [
    ...hp.keySpecs.map((k) => ({ group: 'Key specifications', name: k.name, value: k.value })),
    ...hp.specGroups.flatMap((g) => g.items.map((i) => ({ group: g.group, ...i }))),
  ];
  if (rows.length === 0) return null;
  const more = rows.length > HP_SPEC_ROWS_SHOWN;
  const shown = more && !all ? rows.slice(0, HP_SPEC_ROWS_SHOWN) : rows;
  const groups = [...new Set(shown.map((r) => r.group))];
  return (
    <section className="pp-specs pdp-sec pp-hp-specs" aria-labelledby="h-hp-specs">
      <h2 id="h-hp-specs" className="pdp-sec-title">
        Technical details
      </h2>
      <div id="pp-hp-spec-list">
        {groups.map((g) => (
          <table key={g} className="spec-table pp-hp-table" aria-label={g}>
            <caption className="pp-hp-group">{g}</caption>
            <tbody>
              {shown
                .filter((r) => r.group === g)
                .map((r, i) => (
                  <tr key={`${r.name}-${i}`}>
                    <th scope="row">{r.name}</th>
                    <td>{r.value}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        ))}
      </div>
      {more && (
        <button
          type="button"
          className="pp-more"
          aria-expanded={all}
          aria-controls="pp-hp-spec-list"
          onClick={() => setAll((x) => !x)}
        >
          <Icon name="chevron" size={14} className={cx('pp-more-ic', all && 'up')} />
          {all ? 'Show fewer' : `Show all ${rows.length} details`}
        </button>
      )}
    </section>
  );
}

/** HP's data sheets and guides: PDF links that open on HP's host, in a new tab. */
export function HpDocuments({ hp }: { hp: ProductHp | undefined }) {
  if (!hp || hp.documents.length === 0) return null;
  return (
    <section className="pp-specs pdp-sec pp-hp-docs" aria-labelledby="h-hp-docs">
      <h2 id="h-hp-docs" className="pdp-sec-title">
        Documents
      </h2>
      <ul className="pp-hp-doclist">
        {hp.documents.map((d) => (
          <li key={d.url}>
            <a href={d.url} target="_blank" rel="noopener noreferrer">
              <Icon name="invoice" size={16} />
              <span>{d.title}</span>
              <span className="pp-hp-doctype">{d.type} (opens in a new tab)</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** "Goes well with": HP's companions that are in our catalogue, as our own product cards. */
export function HpGoesWith({ hp }: { hp: ProductHp | undefined }) {
  if (!hp || hp.companions.length === 0) return null;
  return (
    <div className="pdp-rows">
      <ProductCarousel id="pp-hp-goes" title="Goes well with" items={hp.companions} />
    </div>
  );
}

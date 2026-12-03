import { Fragment, useEffect, type ReactNode } from 'react';
import logo from '../assets/brand/mygronext-lockup-light.svg';
import { POLICY, type LegalDoc, type PolicyBlock } from './content';
import './privacy.css';

/** The paths that show the public privacy policy ("/privacy", "/privacy/", "/privacy.html"). */
export function isPrivacyPath(pathname: string): boolean {
  return /^\/privacy(\/|\.html)?$/.test(pathname);
}

/**
 * Inline marks in the policy text: `**bold**`, `[[placeholder]]` (the owner still has to fill
 * it; shown highlighted) and `[text](href)` links. Nothing else is markup.
 */
export function inline(text: string): ReactNode[] {
  return text
    .split(/(\*\*[^*]+\*\*|\[\[[^\]]+\]\]|\[[^\]]+\]\([^)\s]+\))/)
    .filter((part) => part !== '')
    .map((part, i) => {
      const bold = /^\*\*([^*]+)\*\*$/.exec(part);
      if (bold) return <strong key={i}>{bold[1]}</strong>;
      const hole = /^\[\[([^\]]+)\]\]$/.exec(part);
      if (hole)
        return (
          <mark key={i} className="pp-fill" title="To be filled in by GroNext">
            [{hole[1]}]
          </mark>
        );
      const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part);
      if (link)
        return (
          <a key={i} href={link[2]}>
            {link[1]}
          </a>
        );
      return <Fragment key={i}>{part}</Fragment>;
    });
}

function Block({ block }: { block: PolicyBlock }) {
  if (typeof block === 'string') return <p>{inline(block)}</p>;
  if ('sub' in block) return <h3>{block.sub}</h3>;
  if ('list' in block)
    return (
      <ul>
        {block.list.map((item) => (
          <li key={item}>{inline(item)}</li>
        ))}
      </ul>
    );
  return (
    <div className="pp-table" role="region" aria-label={block.caption} tabIndex={0}>
      <table>
        <caption>{block.caption}</caption>
        <thead>
          <tr>
            {block.head.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {block.rows.map((row) => (
            <tr key={row[0]}>
              {row.map((cell, i) =>
                i === 0 ? (
                  <th key={i} scope="row">
                    {inline(cell)}
                  </th>
                ) : (
                  <td key={i} data-label={block.head[i]}>
                    {inline(cell)}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * A public myGroNext legal page: a plain web page, readable without signing in, with no app shell
 * (no tabs, no session, no API call). The privacy policy (/privacy) and the terms of use (/terms)
 * both render through it, so they look and print alike.
 */
export function LegalPage({ doc }: { doc: LegalDoc }) {
  useEffect(() => {
    document.title = doc.pageTitle;
  }, [doc.pageTitle]);
  return (
    <div className="pp">
      <header className="pp-top">
        <div className="pp-top-in">
          <a href="/" className="pp-logo" aria-label="myGroNext home">
            <img src={logo} alt="myGroNext" width={148} height={26} />
          </a>
          <button type="button" className="pp-print" onClick={() => window.print()}>
            Print
          </button>
        </div>
      </header>
      <main className="pp-main">
        <article className="pp-card" lang="en-IN">
          <h1>{doc.title}</h1>
          <p className="pp-date">
            <span>
              Effective date: <strong>{inline(doc.effective)}</strong>
            </span>
            <span>
              Last updated: <strong>{doc.lastUpdated}</strong>
            </span>
          </p>
          {doc.intro?.map((b, i) => (
            <Block key={i} block={b} />
          ))}
          <aside className="pp-short" aria-labelledby="pp-short-h">
            <h2 id="pp-short-h">{doc.summaryTitle ?? 'Summary'}</h2>
            <ul>
              {doc.summary.map((line) => (
                <li key={line}>{inline(line)}</li>
              ))}
            </ul>
          </aside>
          <nav className="pp-toc" aria-label="On this page">
            <h2>On this page</h2>
            <ol>
              {doc.sections.map((s) => (
                <li key={s.id}>
                  <a href={`#${s.id}`}>{s.title}</a>
                </li>
              ))}
            </ol>
          </nav>
          {doc.sections.map((s, n) => (
            <section key={s.id} id={s.id} aria-labelledby={`${s.id}-h`}>
              <h2 id={`${s.id}-h`}>
                <span className="pp-n">{n + 1}.</span> {s.title}
              </h2>
              {s.blocks.map((b, i) => (
                <Block key={i} block={b} />
              ))}
            </section>
          ))}
        </article>
      </main>
      <footer className="pp-foot">
        <p>
          &copy; {new Date().getFullYear()} {doc.company}. CIN {doc.cin}.
        </p>
        <p>myGroNext is GroNext&apos;s ordering app for its Business Partners.</p>
        <p>
          {doc.otherPage && (
            <>
              <a href={doc.otherPage.href}>{doc.otherPage.label}</a>
              {' · '}
            </>
          )}
          <a href="/">Sign in to myGroNext</a>
        </p>
      </footer>
    </div>
  );
}

/**
 * The public myGroNext privacy policy (owner 26-11-2026), https://my.gronext.in/privacy. The text
 * is `POLICY` in content.ts, grounded in the data inventory of 26-11-2026.
 */
export function PrivacyPolicyPage() {
  return <LegalPage doc={POLICY} />;
}

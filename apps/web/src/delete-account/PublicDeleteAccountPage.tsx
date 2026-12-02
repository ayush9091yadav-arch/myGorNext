import { useEffect } from 'react';
import {
  ACCOUNT_DELETION_DELETED,
  ACCOUNT_DELETION_DELETED_HEAD,
  ACCOUNT_DELETION_FULL_USE,
  ACCOUNT_DELETION_INTRO,
  ACCOUNT_DELETION_KEPT,
  ACCOUNT_DELETION_KEPT_HEAD,
  ACCOUNT_DELETION_SIGN_IN,
  ACCOUNT_DELETION_USUAL,
} from '@mygronext/shared';
import logo from '../assets/brand/mygronext-lockup-light.svg';
import '../privacy/privacy.css';
import './delete-account-public.css';

/** The paths that show the public page ("/delete-account", "/delete-account/", ".html"). */
export function isDeleteAccountPath(pathname: string): boolean {
  return /^\/delete-account(\/|\.html)?$/.test(pathname);
}

/** Where "Sign in to request" goes: the normal sign-in, which then opens the request form. */
export const SIGN_IN_TO_REQUEST_HREF = '/#delete-account';

export const PUBLIC_PAGE_TITLE = 'Delete your myGroNext account | myGroNext';

/**
 * The public "delete your account" page (Google Play asks for one outside the app; Ruling 507),
 * https://my.gronext.in/delete-account: a plain web page, readable without signing in and without
 * the app, with no session and no API call. It says what happens (the same words as the app), and
 * "Sign in to request" goes through the normal sign-in and lands on the request form.
 */
export function PublicDeleteAccountPage() {
  useEffect(() => {
    document.title = PUBLIC_PAGE_TITLE;
  }, []);
  return (
    <div className="pp da">
      <header className="pp-top">
        <div className="pp-top-in">
          <a href="/" className="pp-logo" aria-label="myGroNext home">
            <img src={logo} alt="myGroNext" width={148} height={26} />
          </a>
        </div>
      </header>
      <main className="pp-main">
        <article className="pp-card" lang="en-IN">
          <h1>Delete your myGroNext account</h1>
          <p>
            myGroNext is the ordering app of GroNext Future Private Limited for its Business
            Partners. {ACCOUNT_DELETION_INTRO}
          </p>

          <h2>How to ask</h2>
          <ol className="da-steps">
            <li>Sign in to myGroNext with your mobile number (a code comes on WhatsApp).</li>
            <li>
              Open <strong>You</strong>, then <strong>Delete my account</strong> (in the app, the
              same, or the button below). Add a note if you like.
            </li>
            <li>Confirm with a fresh code sent to your mobile number.</li>
            <li>
              GroNext checks the request: the Sales Manager reviews it and the Credit Head approves
              or rejects it. You see where it stands, and you can cancel it until it is decided.
            </li>
          </ol>
          <p className="da-cta">
            <a className="da-btn" href={SIGN_IN_TO_REQUEST_HREF}>
              {ACCOUNT_DELETION_SIGN_IN}
            </a>
          </p>

          <h2>{ACCOUNT_DELETION_DELETED_HEAD}</h2>
          <ul>
            {ACCOUNT_DELETION_DELETED.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>

          <h2>{ACCOUNT_DELETION_KEPT_HEAD}</h2>
          <p>{ACCOUNT_DELETION_KEPT}</p>

          <h2>How long it takes</h2>
          <p>
            <strong>{ACCOUNT_DELETION_USUAL}</strong> When GroNext approves it, your login is
            deleted within minutes and you are signed out on every device. If GroNext cannot approve
            it, you are told why, and you may ask again. {ACCOUNT_DELETION_FULL_USE}
          </p>

          <h2>Cannot sign in?</h2>
          <p>
            Ask your GroNext salesperson to raise it for you. More on how myGroNext treats your data
            is in the <a href="/privacy">privacy policy</a>.
          </p>
        </article>
      </main>
    </div>
  );
}

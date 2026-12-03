import { LegalPage } from '../privacy/PrivacyPolicyPage';
import { TERMS } from './content';

/** The paths that show the public terms of use ("/terms", "/terms/", "/terms.html"). */
export function isTermsPath(pathname: string): boolean {
  return /^\/terms(\/|\.html)?$/.test(pathname);
}

/** The public myGroNext terms of use (owner 03-12-2026), https://my.gronext.in/terms. */
export function TermsPage() {
  return <LegalPage doc={TERMS} />;
}

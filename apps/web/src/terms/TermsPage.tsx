import { LegalPage } from '../privacy/PrivacyPolicyPage';
import { TERMS } from './content';

export { isTermsPath } from './paths';

/** The public myGroNext terms of use (owner 03-12-2026), https://my.gronext.in/terms. */
export function TermsPage() {
  return <LegalPage doc={TERMS} />;
}

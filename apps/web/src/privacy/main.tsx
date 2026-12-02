import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { PrivacyPolicyPage } from './PrivacyPolicyPage';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '../styles/tokens.css';
import '../styles/base.css';

// The public privacy policy page (privacy.html, served at /privacy). No session, no API call.
const root = document.getElementById('root');
if (!root) throw new Error('missing #root');
createRoot(root).render(
  <StrictMode>
    <PrivacyPolicyPage />
  </StrictMode>,
);

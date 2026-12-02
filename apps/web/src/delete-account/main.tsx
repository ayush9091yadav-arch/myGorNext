import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { PublicDeleteAccountPage } from './PublicDeleteAccountPage';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '../styles/tokens.css';
import '../styles/base.css';

// The public delete-account page (delete-account.html, served at /delete-account). No session, no API call.
const root = document.getElementById('root');
if (!root) throw new Error('missing #root');
createRoot(root).render(
  <StrictMode>
    <PublicDeleteAccountPage />
  </StrictMode>,
);

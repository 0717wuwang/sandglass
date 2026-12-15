import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { installFontPreference } from './platform/fonts';
import { installOverlayScrollbar } from './platform/overlayScrollbar';

installFontPreference();
installOverlayScrollbar();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);

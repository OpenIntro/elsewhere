import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { installClientErrorReporting } from './game/clientErrors.js';
// Brief VR: this file is always the entry chunk, so its import.meta.url names the build (net/buildInfo.ts).
import { setEntryModuleUrl } from './net/buildInfo.js';
import { RootErrorBoundary } from './ui/ErrorScreen.js';
import './styles.css';

// Uncaught errors / unhandled rejections are recorded (locally) so the error screen and chip can show them.
installClientErrorReporting();
setEntryModuleUrl(import.meta.url);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RootErrorBoundary>
      <App />
    </RootErrorBoundary>
  </StrictMode>,
);

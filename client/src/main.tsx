import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { installClientErrorReporting } from './game/clientErrors.js';
import { RootErrorBoundary } from './ui/ErrorScreen.js';
import './styles.css';

// Uncaught errors / unhandled rejections are recorded (locally) so the error screen and chip can show them.
installClientErrorReporting();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RootErrorBoundary>
      <App />
    </RootErrorBoundary>
  </StrictMode>,
);

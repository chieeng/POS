import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { startConnectionCheck } from './lib/connection';
// The design's font, Figtree (the owner's pick, Dec 26, 2026), bundled with the app so it looks the same
// offline (NFR-03). Only the subsets a page uses are downloaded. Its ₱ is in styles/index.css.
import '@fontsource-variable/figtree';
import './styles/index.css';

const root = document.getElementById('root');
if (!root) throw new Error('Root element not found');

// Online or offline for real, not just "connected to Wi-Fi" (lib/connection.ts).
startConnectionCheck();

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/assistant/wght.css';
import './features/pisga/theme/tokens.css';
import './features/pisga/theme/base.css';
import './features/pisga/theme/motion.css';
import './features/pisga/components/components.css';
import { installFonts } from './features/pisga/theme/fonts';
import { App } from './App';

installFonts();

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

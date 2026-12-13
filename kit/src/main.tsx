import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './tokens.css';
import './components.css';
import './screens/screens.css';
import './page/kit.css';
import { KitPage } from './page/KitPage';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <KitPage />
  </StrictMode>,
);

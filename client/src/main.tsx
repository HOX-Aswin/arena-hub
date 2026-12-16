import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { ViewPerspectiveProvider } from './hooks/useViewPerspective';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ViewPerspectiveProvider>
      <App />
    </ViewPerspectiveProvider>
  </StrictMode>
);

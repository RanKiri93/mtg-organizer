import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';
import { router } from './router';
import { CardPreviewProvider } from './components/CardPreview';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <CardPreviewProvider>
      <RouterProvider router={router} />
    </CardPreviewProvider>
  </StrictMode>,
);

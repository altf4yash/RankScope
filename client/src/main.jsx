import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { Toaster } from '@/components/ui/sonner';
import { ConfirmHost } from '@/components/confirm';
import { TooltipProvider } from '@/components/ui/tooltip';
import App from './App';
import { AuthProvider } from '@/lib/auth';
import './index.css';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <TooltipProvider>
        <AuthProvider>
          <App />
        </AuthProvider>
        <Toaster position="bottom-right" richColors />
        <ConfirmHost />
      </TooltipProvider>
    </BrowserRouter>
  </StrictMode>,
);

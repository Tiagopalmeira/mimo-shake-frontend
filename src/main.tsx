import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter/latin-700.css';
import '@fontsource/bricolage-grotesque/latin-500.css';
import '@fontsource/bricolage-grotesque/latin-700.css';
import '@fontsource/bricolage-grotesque/latin-800.css';
import './index.css';
import { App } from '@/app/App';
import { ApiError, isRetryable } from '@/lib/api/client';
import { setCommandKick } from '@/lib/commands/commands';
import { syncEngine } from '@/lib/sync';

// Todo comando local (venda, sangria…) dispara uma tentativa de envio imediata.
setCommandKick(() => syncEngine.kick());

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Não depende de navigator.onLine: a tela mostra "sem internet" quando a chamada falha.
      networkMode: 'always',
      retry: (count, err) => isRetryable(err) && !(err instanceof ApiError && err.status < 500) && count < 1,
      refetchOnWindowFocus: false,
      staleTime: 30_000,
    },
    mutations: { networkMode: 'always', retry: false },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);

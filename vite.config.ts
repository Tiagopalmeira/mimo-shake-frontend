/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { fileURLToPath, URL } from 'node:url';

// Endereço da API: aceita VITE_API_URL ou API_URL (como configurado no Render). Sem barra no fim.
const apiUrl = (process.env.VITE_API_URL || process.env.API_URL || '').trim().replace(/\/+$/, '');

export default defineConfig({
  define: apiUrl ? { 'import.meta.env.VITE_API_URL': JSON.stringify(apiUrl) } : {},
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  plugins: [
    react(),
    VitePWA({
      // Nunca recarregar sozinho: a atualização só acontece quando o operador aceita,
      // e o aviso fica escondido enquanto há uma venda em andamento.
      registerType: 'prompt',
      injectRegister: false,
      // Envia cookies ao buscar o manifesto (necessário em previews protegidos da Vercel).
      useCredentials: true,
      includeAssets: ['favicon.svg', 'icons/apple-touch-icon.png'],
      manifest: {
        name: 'Mimo Shake',
        short_name: 'Mimo Shake',
        description: 'PDV e gestão da sorveteria — funciona sem internet',
        lang: 'pt-BR',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'any',
        background_color: '#F4F1EC',
        theme_color: '#2B1D18',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Só o app shell é guardado pelo service worker. Os dados offline ficam no IndexedDB (Dexie);
        // chamadas à API nunca são cacheadas aqui.
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,ico,webmanifest}'],
        navigateFallback: '/index.html',
        cleanupOutdatedCaches: true,
        runtimeCaching: [],
      },
      devOptions: { enabled: false },
    }),
  ],
  test: {
    environment: 'node',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    restoreMocks: true,
  },
});

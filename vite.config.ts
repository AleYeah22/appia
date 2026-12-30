import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: './',
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Appia · Planificador de viajes', short_name: 'Appia', lang: 'es', start_url: './', scope: './', display: 'standalone',
        description: 'Planifica viajes sobre el mapa y llévalos contigo sin conexión.',
        theme_color: '#0f3d4a', background_color: '#eef2f2',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        maximumFileSizeToCacheInBytes: 4_000_000,
        // Solo se conserva el mapa abierto ya visto. Nada de Google se guarda.
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/tiles\.openfreemap\.org\/(styles|planet$)/, handler: 'NetworkFirst',
            options: { cacheName: 'mapa-estilo', networkTimeoutSeconds: 4 },
          },
          {
            urlPattern: /^https:\/\/tiles\.openfreemap\.org\//, handler: 'CacheFirst',
            options: { cacheName: 'mapa-visto', expiration: { maxEntries: 3000, maxAgeSeconds: 60 * 86400, purgeOnQuotaError: true } },
          },
        ],
      },
    }),
  ],
  test: { include: ['tests/unit/**/*.test.ts'], setupFiles: ['tests/unit/setup.ts'] },
});

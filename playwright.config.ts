import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir: 'tests/e2e', fullyParallel: true, workers: 4, timeout: 25000, expect: { timeout: 6000 },
  use: { baseURL: 'http://localhost:4179', locale: 'es-AR', actionTimeout: 6000, trace: 'retain-on-failure' },
  webServer: { command: 'VITE_GOOGLE_CLIENT_ID=prueba npx vite build --outDir dist-e2e --logLevel error && npx vite preview --outDir dist-e2e --port 4179 --strictPort', url: 'http://localhost:4179', reuseExistingServer: false },
  projects: [
    { name: 'computadora', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } }, testIgnore: /movil/ },
    { name: 'celular', use: { ...devices['Pixel 7'] }, testMatch: /movil/ },
  ],
});

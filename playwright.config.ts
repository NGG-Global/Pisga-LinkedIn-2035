import { defineConfig } from '@playwright/test';

// End-to-end tests run against LOCAL services only:
//   real  - production build (with its CSP) + the activity API handler + local PostgreSQL
//   mock  - the Mock adapter (demo mode), no server at all
// Start the database first: scripts/local-db.sh start

const API_ORIGIN = 'http://127.0.0.1:8787';
const APP_ORIGIN = 'http://localhost:4173';
const MOCK_ORIGIN = 'http://localhost:4174';

const env = (extra: Record<string, string>): Record<string, string> => ({
  ...(process.env as Record<string, string>),
  ...extra,
});

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: [['list']],
  use: { locale: 'he-IL', trace: 'off', screenshot: 'only-on-failure' },
  projects: [
    { name: 'real', testMatch: /real\/.*\.spec\.ts$/, use: { baseURL: APP_ORIGIN } },
    { name: 'mock', testMatch: /mock\/.*\.spec\.ts$/, use: { baseURL: MOCK_ORIGIN } },
  ],
  webServer: [
    {
      command: 'npx tsx server/dev-server.ts --fresh',
      url: `${API_ORIGIN}/pisga-2035-api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: env({ PISGA_DEV_API_QUIET: '1', PISGA2035_ALLOWED_ORIGINS: APP_ORIGIN }),
    },
    {
      command: 'npx vite build --outDir dist-e2e && npx vite preview --outDir dist-e2e --port 4173 --strictPort',
      url: APP_ORIGIN,
      reuseExistingServer: false,
      timeout: 120_000,
      env: env({
        VITE_ACTIVITY_MODE: 'real',
        VITE_ACTIVITY_API_URL: `${API_ORIGIN}/pisga-2035-api`,
        VITE_APP_BASE_URL: APP_ORIGIN,
        VITE_POLL_INTERVAL_MS: '1000',
      }),
    },
    {
      command: 'npx vite --port 4174 --strictPort',
      url: MOCK_ORIGIN,
      reuseExistingServer: false,
      timeout: 60_000,
      env: env({ VITE_ACTIVITY_MODE: 'mock', VITE_ACTIVITY_API_URL: '' }),
    },
  ],
});

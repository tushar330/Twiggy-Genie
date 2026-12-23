import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: 'tests',
  testMatch: '**/*.spec.ts',
  workers: 1,
  timeout: 45000,
  use: {
    baseURL: 'http://127.0.0.1:5173',
    channel: process.platform === 'win32' ? 'chrome' : undefined,
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'npm run server',
      url: 'http://127.0.0.1:3000/healthz',
      env: { PORT: '3000', DB_PATH: ':memory:', LLM_PROVIDER: 'rules', ORDER_STEP_MS: '2000' },
      timeout: 60000,
    },
    { command: 'npm run web -- --host 127.0.0.1 --strictPort', url: 'http://127.0.0.1:5173', timeout: 60000 },
  ],
})

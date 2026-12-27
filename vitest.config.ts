import { defineConfig } from 'vitest/config';
export default defineConfig({
  resolve: { alias: { '@': import.meta.dirname } },
  // The files share one database when DATABASE_URL is set, and some tests close a restaurant or change a price for a moment.
  test: { fileParallelism: false, testTimeout: 30_000, env: { GENIE_SILENCE_MS: '1000' }, hookTimeout: 60_000, include: ['tests/**/*.test.ts'] },
});

import { defineConfig } from 'vitest/config';
export default defineConfig({
  resolve: { alias: { '@': import.meta.dirname } },
  test: { testTimeout: 30_000, env: { GENIE_SILENCE_MS: '1000' }, hookTimeout: 60_000, include: ['tests/**/*.test.ts'] },
});

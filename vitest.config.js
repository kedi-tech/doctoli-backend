import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.js'],
    testTimeout: 180_000,
    hookTimeout: 60_000,
    fileParallelism: false,
    // Tests never send real SMS.
    env: { SMS_PROVIDER: 'console' },
  },
});

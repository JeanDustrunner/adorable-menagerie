import { defineConfig } from 'vitest/config';

export default defineConfig(() => ({
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/tools/review-gate',
  test: {
    name: 'review-gate',
    watch: false,
    environment: 'node',
    include: ['specs/**/*.spec.mts'],
    reporters: ['default'],
    // Each test drives real git in temporary repositories.
    testTimeout: 20_000,
    // Coverage runs only with `--coverage` (CI does; see ADR-0006 in the
    // docs repo). The thresholds then fail the run below 80% of src/.
    coverage: {
      reportsDirectory: '../../coverage/tools/review-gate',
      provider: 'v8' as const,
      include: ['src/**'],
      thresholds: {
        statements: 80,
        branches: 80,
        functions: 80,
        lines: 80,
      },
    },
  },
}));

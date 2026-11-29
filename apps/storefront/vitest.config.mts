import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig(() => ({
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/apps/storefront',
  plugins: [react()],
  test: {
    name: 'storefront',
    watch: false,
    globals: true,
    environment: 'jsdom',
    include: [
      '{src,app,pages,specs}/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}',
    ],
    reporters: ['default'],
    // Coverage runs only with `--coverage` (CI does; see ADR-0006 in the
    // docs repo). The thresholds then fail the run below 80% of src/.
    coverage: {
      reportsDirectory: '../../coverage/apps/storefront',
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

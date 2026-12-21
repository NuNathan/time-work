import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Tests that need a test runner beyond node:test: the Convex functions, run
// against convex-test's in-memory backend, and the phone's sync engine. The
// shared calculations and website helpers keep their node:test suites.
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'convex',
          include: ['tests/convex/**/*.test.ts'],
          environment: 'edge-runtime',
          server: { deps: { inline: ['convex-test'] } },
        },
      },
      {
        resolve: {
          alias: {
            '@react-native-async-storage/async-storage': fileURLToPath(
              new URL('./apps/mobile/tests/async-storage.ts', import.meta.url),
            ),
          },
        },
        test: {
          name: 'mobile',
          include: ['apps/mobile/tests/**/*.test.ts'],
          environment: 'node',
        },
      },
    ],
  },
});

import { defineConfig } from 'vitest/config';

/**
 * Integration tests import node:sqlite, a Node builtin. Vite's resolver drops
 * the `node:` prefix, so we mark it external explicitly and run under Node.
 */
export default defineConfig({
  plugins: [
    {
      name: 'keep-node-builtins-external',
      enforce: 'pre',
      resolveId(id) {
        if (id === 'sqlite' || id === 'node:sqlite') {
          return { id: 'node:sqlite', external: true };
        }
        return null;
      },
    },
  ],
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30_000,
    pool: 'forks',
    poolOptions: { forks: { singleFork: true } },
  },
});

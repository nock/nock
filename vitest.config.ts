import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    setupFiles: ['tests/setup.js'],
    include: ['tests/**/*.js'],
    exclude: ['tests/setup.js', 'tests/servers/**', 'tests/got/got_client.js'],
    isolate: false,
    pool: 'forks',
    fileParallelism: false,
    coverage: {
      provider: 'v8',
      include: ['index.ts', 'lib/**/*.ts'],
      reporter: ['text', 'lcov'],
    },
  },
})

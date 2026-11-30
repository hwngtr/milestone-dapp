import { defineConfig } from 'vite'

import { foldkit } from '@foldkit/vite-plugin'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [tailwindcss(), foldkit()],
  server: {
    fs: {
      allow: ['../..'],
    },
  },
  optimizeDeps: {
    entries: ['src/entry.ts'],
  },
  build: {
    chunkSizeWarningLimit: 600,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'pixi',
              test: /node_modules[\\/]pixi\.js/,
              includeDependenciesRecursively: true,
              priority: 20,
            },
            {
              name: 'viem',
              test: /node_modules[\\/]viem/,
              includeDependenciesRecursively: true,
              priority: 10,
            },
          ],
        },
      },
    },
  },
})

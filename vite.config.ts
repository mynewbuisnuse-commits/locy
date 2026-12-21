// LOCY — this app was made by Abalayla (Ammar)
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build as viteBuild } from 'vite'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

function harnessPlugin(): Plugin {
  return {
    name: 'locy-harness',
    apply: 'build',
    async closeBundle() {
      await viteBuild({
        configFile: false,
        logLevel: 'warn',
        publicDir: false,
        build: {
          outDir: path.resolve(process.cwd(), 'dist/harness'),
          emptyOutDir: true,
          copyPublicDir: false,
          target: 'node20',
          lib: {
            entry: path.resolve(process.cwd(), 'src/harness/index.ts'),
            formats: ['es'],
            fileName: () => 'index.js',
          },
          rollupOptions: { external: [/^node:/] },
          minify: true,
          sourcemap: false,
        },
      })
    },
  }
}

export default defineConfig({
  base: './',
  publicDir: 'public',
  plugins: [react(), harnessPlugin()],
  resolve: {
    alias: {
      '@': path.resolve(process.cwd(), 'src'),
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'chrome140',
    sourcemap: false,
    cssCodeSplit: true,
    rollupOptions: {
      input: {
        main: path.resolve(__dirname, 'index.html'),
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    host: '127.0.0.1',
    watch: {
      ignored: ['**/pack/**', '**/vendor/**', '**/dist/**'],
    },
  },
})

import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const ROOT = import.meta.dirname
const SRC_DIR = resolve(ROOT, 'src')

// Pre-bundles the editor chrome (JS/TSX only) for shelfmade serve; see GitHub #25.
// Run as part of shelfmade's own package build, never by an end user's install.
export default defineConfig({
  root: ROOT,
  resolve: { alias: { '@': SRC_DIR } },
  plugins: [react()],
  build: {
    outDir: 'dist/client',
    emptyOutDir: true,
    manifest: true,
    // the largest chunk here is dynamically imported, so its size doesn't affect initial page weight
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      input: {
        'book-page': resolve(SRC_DIR, 'client/book-page.tsx'),
        'index-page': resolve(SRC_DIR, 'client/index-page.tsx'),
      },
      output: {
        manualChunks: (id) => {
          if (id.includes('/node_modules/react/') || id.includes('/node_modules/react-dom/'))
            return 'vendor-react'
          if (id.includes('radix-ui')) return 'vendor-radix-ui'
          // Own code shared by both entries; unmatched, it auto-names after whichever icon lands in it first
          if (id.includes('/src/generated/icons/') || id.includes('/src/components/'))
            return 'chrome-shared'
          if (id.includes('/src/client/Editor.tsx')) return 'editor'
        },
      },
    },
  },
})

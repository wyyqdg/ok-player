import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = resolve(__dirname)

// Backend debug pages that don't start with /api
const backendPages = [
  '/api.html',
  '/qrlogin.html',
  '/unblock_test.html',
  '/cloud.html',
  '/playlist_import.html',
  '/api_decrypt.html',
  '/listen_together_host.html',
  '/playlist_cover_update.html',
  '/avatar_update.html',
  '/scrobble.html',
  '/yidun.html',
  '/free_listen.html',
  '/ugc.html',
  '/ugc_lottery.html',
]

export default defineConfig({
  plugins: [react()],
  root,
  server: {
    allowedHosts: ['.monkeycode-ai.online', 'dhr.kdns.fr', '.kdns.fr', 'ayyqyyan.ccwu.cc', '.ccwu.cc'],
    proxy: {
      '/listen-status': {
        target: 'http://localhost:8001',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/listen-status/, ''),
      },
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
        rewrite: (path) => {
          // Don't rewrite backend debug pages that start with /api
          if (backendPages.some(p => path.startsWith(p))) {
            return path
          }
          return path.replace(/^\/api/, '')
        }
      },
      // Proxy backend debug pages (non-/api paths)
      ...Object.fromEntries(
        backendPages
          .filter(p => !p.startsWith('/api'))
          .map(p => [p, {
            target: 'http://localhost:3000',
            changeOrigin: true,
          }])
      ),
      '/audio_match_demo': {
        target: 'http://localhost:3000',
        changeOrigin: true
      },
      '/docs': {
        target: 'http://localhost:3000',
        changeOrigin: true
      }
    }
  }
})

import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Destino de /api en desarrollo. Por defecto el backend de desarrollo (:4000)
// para NO tocar producción. Si alguna vez querés apuntar a otro lado:
//   VITE_API_TARGET=http://localhost:8081 npm run dev
const apiTarget = process.env.VITE_API_TARGET || 'http://localhost:4000'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Las verificaciones paralelas usan una caché propia para no reemplazar React en desarrollo.
  cacheDir: process.env.VITE_CACHE_DIR || 'node_modules/.vite',
  optimizeDeps: { entries: ['index.html', 'flow-preview.html'] },
  // Permite acceder desde otros dispositivos de la red (LAN).
  server: {
    host: true,
    watch: { ignored: ['**/tools/**', '**/release/**', '**/test-results/**', '**/server/data/**'] },
    // En modo desarrollo, redirige las llamadas /api al backend de desarrollo.
    proxy: {
      '/api': apiTarget,
    },
  },
  preview: {
    host: true,
    proxy: {
      '/api': apiTarget,
    },
  },
})

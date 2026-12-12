import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// في التطوير المحلي: طلبات /api تُمرَّر إلى خادم الـ API المحلي (npm run dev:api) على المنفذ 8788
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: { '/api': process.env.PBM_API_ORIGIN ?? 'http://localhost:8788' },
  },
  build: { outDir: 'dist', sourcemap: false },
})

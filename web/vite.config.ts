import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// في التطوير المحلي: طلبات /api تُمرَّر إلى ASP.NET Core على المنفذ 5080
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: { '/api': process.env.PBM_API_ORIGIN ?? 'http://localhost:5080' },
  },
  build: { outDir: 'dist', sourcemap: false },
})

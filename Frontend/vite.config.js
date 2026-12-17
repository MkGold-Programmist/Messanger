import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// В разработке запросы /api проксируются на локальный FastAPI (uvicorn на :8000).
// `npm run analyze` — сборка с картой бандла (dist/stats.html): видно, что сколько весит.
export default defineConfig(async () => {
  const plugins = [react(), tailwindcss()]
  if (process.env.ANALYZE) {
    const { visualizer } = await import('rollup-plugin-visualizer')
    plugins.push(visualizer({ filename: 'dist/stats.html', gzipSize: true, brotliSize: true, template: 'treemap' }))
  }
  return {
    plugins,
    server: {
      proxy: {
        '/api': { target: process.env.VITE_DEV_API ?? 'http://127.0.0.1:8000', changeOrigin: true },
      },
    },
  }
})

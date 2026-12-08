import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { prefetchAllRoutes, trackViewTransitions } from './lib/nav'

trackViewTransitions()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// Приложение загрузилось — снова разрешаем одну автоматическую перезагрузку при устаревших чанках.
setTimeout(() => {
  try {
    sessionStorage.removeItem('bastion:chunk-reload')
  } catch {
    /* хранилище недоступно */
  }
}, 15000)

// После старта в свободное время подгружаем код остальных разделов — переходы без задержки.
prefetchAllRoutes()

// Замеры скорости (web-vitals) — грузятся в свободное время и не мешают первому экрану.
const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 1500))
idle(() => import('./lib/vitals').then((m) => m.startVitals()).catch(() => {}))

import { initializeLocale } from './lib/i18n.js'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// Шрифты — со своего домена: без блокирующего запроса к Google Fonts при первой загрузке
// (в России он бывает медленным) и без утечки адресов сотрудников третьей стороне.
import '@fontsource/golos-text/cyrillic-400.css'
import '@fontsource/golos-text/latin-400.css'
import '@fontsource/golos-text/cyrillic-500.css'
import '@fontsource/golos-text/latin-500.css'
import '@fontsource/golos-text/cyrillic-600.css'
import '@fontsource/golos-text/latin-600.css'
import '@fontsource/golos-text/cyrillic-700.css'
import '@fontsource/golos-text/latin-700.css'
import '@fontsource/unbounded/latin-500.css'
import '@fontsource/unbounded/latin-700.css'
import './index.css'
import './glass.css'
import './appearance.css'
import './productivity.css'
import './chat-surfaces.css'
import './design-system.css'
import './motion.css'
import App from './App.jsx'
import { trackViewTransitions } from './lib/nav'

trackViewTransitions()

initializeLocale().then(() => {
  createRoot(document.getElementById('root')).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
})

// Приложение загрузилось — снова разрешаем одну автоматическую перезагрузку при устаревших чанках.
setTimeout(() => {
  try {
    sessionStorage.removeItem('bastion:chunk-reload')
  } catch {
    /* хранилище недоступно */
  }
}, 15000)

// Замеры скорости (web-vitals) — грузятся в свободное время и не мешают первому экрану.
const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 1500))
idle(() => import('./lib/vitals').then((m) => m.startVitals()).catch(() => {}))

// Тема применяется до отрисовки, чтобы не было «вспышки» светлой темы.
try {
  var t = localStorage.getItem('bastion.theme') || 'system'
  var dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.classList.toggle('dark', dark)
  // Свой цвет мессенджера — тоже до отрисовки (значения — как в src/lib/accent.js).
  var A = { prism: ['#345eef', '#587dff'], graphite: ['#343942', '#616a7a'], orange: ['#e2560b', '#ff7a1a'], green: ['#14904a', '#22c55e'], emerald: ['#0b8a7a', '#14c4ac'], sky: ['#0b7fc0', '#2bb2f5'], blue: ['#2457e0', '#4f7dff'], violet: ['#7034e0', '#9566ff'], pink: ['#d0246f', '#ff4f9a'], midnight: ['#304b82', '#4263a8'], jade: ['#23684c', '#287c59'], copper: ['#9b482d', '#a95336'], plum: ['#80406b', '#94517f'], lagoon: ['#176979', '#237987'], indigo: ['#5041a5', '#6453b8'] }
  var saved = localStorage.getItem('bastion.accent') || 'prism'
  var acc = saved === 'red' ? null : (Object.prototype.hasOwnProperty.call(A, saved) ? A[saved] : A.prism)
  if (acc && !Object.prototype.hasOwnProperty.call(A, saved)) saved = 'prism'
  if (acc) {
    document.documentElement.setAttribute('data-accent', saved)
    document.documentElement.style.setProperty('--b-light', acc[0])
    document.documentElement.style.setProperty('--b-dark', acc[1])
  }
} catch {
  // localStorage недоступен — останется тема по умолчанию
}

// Быстрый старт: сеанс начинаем восстанавливать сразу, параллельно с загрузкой JS-бандла.
// Если API «проснулся» после простоя, это экономит время скачивания и разбора скриптов.
// src/lib/api.js подхватывает этот же запрос (refresh-токен одноразовый — второго запроса нет).
try {
  if (window.fetch) {
    var boot = fetch('/api/auth/refresh', { method: 'POST', headers: { 'X-Bastion': '1' }, credentials: 'include' })
    boot.catch(function () {}) // нет сети — ошибку покажет приложение, а не консоль
    window.__bootAuth = boot
  }
} catch {
  // старый браузер — сеанс восстановит само приложение
}

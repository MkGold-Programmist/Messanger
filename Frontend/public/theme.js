// Тема применяется до отрисовки, чтобы не было «вспышки» светлой темы.
try {
  var t = localStorage.getItem('bastion.theme') || 'system'
  var dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.classList.toggle('dark', dark)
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

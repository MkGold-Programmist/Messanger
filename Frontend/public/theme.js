// Тема применяется до отрисовки, чтобы не было «вспышки» светлой темы.
try {
  var t = localStorage.getItem('bastion.theme') || 'system'
  var dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.classList.toggle('dark', dark)
} catch {
  // localStorage недоступен — останется тема по умолчанию
}

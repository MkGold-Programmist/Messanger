// Свои замеры скорости: время от нажатия до первого кадра с результатом.
// Без зависимостей — отправка (lib/vitals) подгружается только когда замер готов.
export const measureFrom = (metric, t0) => {
  if (!t0 || typeof performance === 'undefined') return
  requestAnimationFrame(() =>
    setTimeout(() => {
      const dt = performance.now() - t0
      import('./vitals').then((m) => m.reportMetric(metric, dt)).catch(() => {})
    }, 0),
  )
}

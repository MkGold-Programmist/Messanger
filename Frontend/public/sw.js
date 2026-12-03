/* Bastion service worker: push-уведомления и быстрый повторный запуск. */
const CACHE = 'bastion-shell-v1'

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/', '/icons/icon-192.png', '/icons/badge-72.png'])).catch(() => {}))
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key)
      await self.clients.claim()
    })(),
  )
})

// Кэш только для статики: /assets/* имеют хэш в имени и никогда не меняются.
// API и данные переписки в кэш не попадают — это корпоративные данные.
self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return

  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/wallpapers/') || url.pathname.startsWith('/icons/')) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) caches.open(CACHE).then((c) => c.put(req, res.clone()))
            return res
          }),
      ),
    )
    return
  }
  if (req.mode === 'navigate') {
    // Сеть в приоритете; без сети — сохранённая оболочка приложения.
    event.respondWith(
      fetch(req)
        .then((res) => {
          caches.open(CACHE).then((c) => c.put('/', res.clone()))
          return res
        })
        .catch(() => caches.match('/')),
    )
  }
})

self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = { title: 'Bastion', body: event.data ? event.data.text() : '' }
  }
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const visible = wins.filter((w) => w.visibilityState === 'visible')
      // Открыт именно этот чат и окно на экране — уведомление не нужно.
      if (data.url && visible.some((w) => w.focused && new URL(w.url).pathname === data.url)) return
      // Приложение на экране, но открыт другой чат — покажем внутри приложения.
      if (visible.some((w) => w.focused)) {
        visible.forEach((w) => w.postMessage({ type: 'bastion:push', data }))
        return
      }
      await self.registration.showNotification(data.title || 'Bastion', {
        body: data.body || '',
        tag: data.tag || undefined,
        renotify: Boolean(data.tag),
        icon: '/icons/icon-192.png',
        badge: '/icons/badge-72.png',
        data: { url: data.url || '/' },
        vibrate: [80, 40, 80],
      })
    })(),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = event.notification.data?.url || '/'
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const win = wins.find((w) => new URL(w.url).origin === self.location.origin)
      if (win) {
        await win.focus()
        win.postMessage({ type: 'bastion:navigate', url })
        return
      }
      await self.clients.openWindow(url)
    })(),
  )
})

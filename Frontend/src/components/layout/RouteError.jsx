import { tr } from '../../lib/i18n.js'
import { useEffect } from 'react'
import { useNavigate, useRouteError } from 'react-router-dom'
import { Button } from '../ui/kit'
import Icon from '../ui/Icon'

// После нового деплоя старые чанки исчезают с сервера: такую ошибку лечит одна перезагрузка.
const isStaleChunk = (e) => /dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk/i.test(String(e?.message || e))

// Экран вместо белой страницы, если какой-то раздел упал. Внутри приложения
// падает только сам раздел — список чатов и навигация остаются на месте.
const RouteError = ({ inline = false }) => {
  const error = useRouteError()
  const navigate = useNavigate()

  useEffect(() => {
    console.error(error)
    if (isStaleChunk(error)) {
      const key = 'bastion:chunk-reload'
      try {
        if (sessionStorage.getItem(key) !== '1') {
          sessionStorage.setItem(key, '1')
          window.location.reload()
        }
      } catch {
        /* приватный режим — просто покажем экран */
      }
    }
  }, [error])

  return (
    <div className={`${inline ? 'flex-1' : 'h-dvh'} grid place-items-center bg-bg p-6`}>
      <div className="max-w-sm text-center">
        <span className="mx-auto w-14 h-14 rounded-2xl bg-accent-soft text-accent-ink grid place-items-center">
          <Icon name="shield" className="w-7 h-7" />
        </span>
        <h1 className="mt-4 text-xl font-extrabold">{tr("Этот экран не открылся")}</h1>
        <p className="mt-2 text-sm text-muted">
          {tr("Переписка в порядке — сбой только в интерфейсе. Попробуйте ещё раз; если повторится, обновите страницу.")}
        </p>
        {error?.message && <p className="mt-3 text-xs text-faint font-mono break-words">{String(error.message).slice(0, 160)}</p>}
        <div className="mt-5 flex justify-center gap-2">
          <Button variant="soft" onClick={() => navigate('/', { replace: true })}>{tr("К чатам")}</Button>
          <Button onClick={() => window.location.reload()}>{tr("Обновить")}</Button>
        </div>
      </div>
    </div>
  )
}

export default RouteError

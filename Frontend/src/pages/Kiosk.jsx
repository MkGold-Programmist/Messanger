// Киоск у входа в офис: меняющийся QR-код для отметки прихода. Открывается на планшете
// по секретной ссылке из «Время → Офисы», вход в аккаунт не нужен.
import { useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import QRCode from 'qrcode'
import { api } from '../lib/api'
import { Avatar, Logo } from '../components/ui/kit'
import Icon from '../components/ui/Icon'

const greeting = (d) => {
  const h = d.getHours()
  return h < 5 ? 'Доброй ночи' : h < 12 ? 'Доброе утро' : h < 18 ? 'Добрый день' : 'Добрый вечер'
}

const Clock = () => {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(id)
  }, [])
  return (
    <div>
      <p className="font-display font-bold text-[clamp(56px,11vw,128px)] leading-none tabular-nums tracking-tight">
        {now.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}
        <span className="text-white/35 text-[0.42em] align-top ml-1">{String(now.getSeconds()).padStart(2, '0')}</span>
      </p>
      <p className="text-white/60 text-[clamp(16px,2.2vw,24px)] mt-2 first-letter:uppercase">
        {now.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' })}
      </p>
    </div>
  )
}

const Kiosk = () => {
  const { key } = useParams()
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [qr, setQr] = useState(null)
  const [hello, setHello] = useState(null)
  const known = useRef(null)
  const timer = useRef(0)

  // Опрос раз в 3 секунды + точно в момент смены кода.
  useEffect(() => {
    let alive = true
    const load = async () => {
      clearTimeout(timer.current)
      try {
        const d = await api.get(`/api/kiosk/${encodeURIComponent(key)}`)
        if (!alive) return
        setError(null)
        setData(d)
        // Новые отметки — большое приветствие на экране.
        const ids = d.recent.map((r) => `${r.id}:${r.at}`)
        if (known.current) {
          const fresh = d.recent.find((r) => !known.current.has(`${r.id}:${r.at}`))
          if (fresh) setHello({ ...fresh, k: Date.now() })
        }
        known.current = new Set(ids)
        timer.current = setTimeout(load, Math.min(3000, d.expires_in * 1000 + 150))
      } catch (e) {
        if (!alive) return
        setError(e.status === 404 ? 'Ссылка киоска устарела или неверна. Откройте новую из раздела «Время → Офисы».' : 'Нет связи с сервером — пробуем снова…')
        timer.current = setTimeout(load, 5000)
      }
    }
    load()
    return () => {
      alive = false
      clearTimeout(timer.current)
    }
  }, [key])

  useEffect(() => {
    if (!data?.code) return
    const url = `${window.location.origin}/timeman?qr=${encodeURIComponent(data.code)}`
    QRCode.toDataURL(url, { margin: 1, width: 640, errorCorrectionLevel: 'M', color: { dark: '#0b0b0d', light: '#ffffff' } }).then(setQr)
  }, [data?.code])

  useEffect(() => {
    if (!hello) return
    const id = setTimeout(() => setHello(null), 4500)
    return () => clearTimeout(id)
  }, [hello])

  // Экран не гаснет, пока киоск открыт.
  useEffect(() => {
    let lock
    const take = async () => {
      try {
        if (document.visibilityState === 'visible') lock = await navigator.wakeLock?.request('screen')
      } catch {
        /* не поддерживается */
      }
    }
    take()
    document.addEventListener('visibilitychange', take)
    return () => {
      document.removeEventListener('visibilitychange', take)
      lock?.release?.()
    }
  }, [])

  return (
    <div className="kiosk h-dvh w-full overflow-hidden text-white relative isolate select-none">
      <div className="kiosk-glow" aria-hidden="true" />
      <div className="relative h-full grid lg:grid-cols-[1.1fr_1fr] gap-8 p-[clamp(20px,4vw,56px)] items-center">
        <div className="flex flex-col gap-[clamp(20px,4vh,48px)] min-w-0">
          <div className="flex items-center gap-3">
            <Logo size={44} />
            <div className="min-w-0">
              <p className="font-bold text-[20px] truncate">{data?.office.name || 'Офис'}</p>
              {data?.office.address && <p className="text-white/50 text-[14px] truncate">{data.office.address}</p>}
            </div>
          </div>
          <Clock />
          <div className="hidden lg:block">
            <p className="text-white/50 text-[15px] font-semibold uppercase tracking-[0.14em]">Сегодня в офисе</p>
            <p className="font-display font-bold text-[56px] leading-none mt-1 tabular-nums">{data?.here ?? '—'}</p>
            <div className="flex flex-wrap gap-2 mt-4">
              {data?.recent.map((r) => (
                <span key={`${r.id}${r.at}`} className="kiosk-chip inline-flex items-center gap-2 h-10 pl-1 pr-3.5 rounded-full">
                  <Avatar name={r.name} id={r.id} size={32} />
                  <span className="font-semibold text-[14px]">{r.name}</span>
                  <span className="text-white/45 text-[13px] tabular-nums">{new Date(r.at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}</span>
                </span>
              ))}
            </div>
          </div>
        </div>

        <div className="flex flex-col items-center gap-5">
          <div className="kiosk-card rounded-[36px] p-[clamp(16px,2.4vw,28px)] w-full max-w-[460px]">
            <div className="relative bg-white rounded-[24px] p-3 aspect-square grid place-items-center overflow-hidden">
              {qr && !error ? <img key={data.code} src={qr} alt="QR-код для отметки прихода" className="w-full h-full kiosk-qr" draggable={false} /> : <Icon name="qr" className="w-24 h-24 text-black/20" />}
            </div>
            {data && !error && (
              <div className="mt-4 h-1.5 rounded-full bg-white/10 overflow-hidden">
                <div key={data.code} className="h-full rounded-full kiosk-timer" style={{ animationDuration: `${data.expires_in}s` }} />
              </div>
            )}
          </div>
          <div className="text-center max-w-[460px]">
            <p className="font-bold text-[clamp(18px,2.2vw,24px)]">Наведите камеру телефона на код</p>
            <p className="text-white/55 text-[15px] mt-1">Отметка прихода в CompWork. Код меняется каждые {data?.period || 20} секунд — фото не сработает.</p>
            {error && <p className="mt-3 text-[15px] text-[#ff8a92]">{error}</p>}
          </div>
        </div>
      </div>

      {hello && (
        <div key={hello.k} className="kiosk-hello absolute inset-x-0 bottom-[8vh] mx-auto w-fit max-w-[92vw] flex items-center gap-4 rounded-[28px] pl-3 pr-7 py-3">
          <Avatar name={hello.name} id={hello.id} size={64} />
          <div>
            <p className="font-display font-bold text-[clamp(22px,3vw,34px)] leading-tight">
              {greeting(new Date(hello.at))}, {hello.name}! 👋
            </p>
            <p className="text-white/60 text-[15px]">Приход отмечен в {new Date(hello.at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}</p>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.())}
        className="absolute top-4 right-4 w-10 h-10 rounded-full grid place-items-center text-white/40 hover:text-white hover:bg-white/10 cursor-pointer"
        aria-label="Во весь экран"
        title="Во весь экран"
      >
        <Icon name="expand" className="w-5 h-5" />
      </button>
    </div>
  )
}

export default Kiosk

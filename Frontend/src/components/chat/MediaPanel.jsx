import { useEffect, useRef, useState } from 'react'
import { absoluteUrl, api } from '../../lib/api'
import { uploadFile } from '../../lib/files'
import { BASTION_STICKERS, COMFORT_STICKERS, stickerByName, loadStickers, recentStickers } from '../../lib/stickers'
import { loadGifs, setGifs } from '../../lib/extras'
import { klipySearch, klipyShare } from '../../lib/klipy'
import { Spinner } from '../ui/kit'
import Icon from '../ui/Icon'
import { BastionSticker, StickerView } from './Sticker'

const Section = ({ title, children }) => (
  <section className="mb-2">
    <h4 className="sticky top-0 z-[1] bg-panel/95 backdrop-blur px-1 py-1 text-[13px] font-bold text-muted">{title}</h4>
    <div className="grid grid-cols-[repeat(auto-fill,minmax(64px,1fr))] sm:grid-cols-[repeat(auto-fill,minmax(76px,1fr))] gap-1">{children}</div>
  </section>
)

// Долгое нажатие (телефон) или правый клик — в избранное / из избранного.
const StickerCell = ({ ref_, file, title, onPick, onFav, fav }) => {
  const timer = useRef(null)
  const longFired = useRef(false)
  return (
    <button
      type="button"
      aria-label={title}
      title={`${title}${fav ? ' · в избранном' : ''} — правый клик: ${fav ? 'убрать из избранного' : 'в избранное'}`}
      onClick={() => {
        if (longFired.current) {
          longFired.current = false
          return
        }
        onPick(ref_)
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        onFav(ref_)
      }}
      onTouchStart={() => {
        longFired.current = false
        timer.current = setTimeout(() => {
          longFired.current = true
          navigator.vibrate?.(12)
          onFav(ref_)
        }, 480)
      }}
      onTouchEnd={() => clearTimeout(timer.current)}
      onTouchMove={() => clearTimeout(timer.current)}
      className="relative aspect-square rounded-xl hover:bg-hover active:scale-95 transition grid place-items-center cursor-pointer p-0.5"
    >
      {ref_.startsWith('bastion/') ? <BastionSticker name={ref_.slice(8)} size={58} caption={false} /> : <StickerView sticker={ref_} file={file} size={58} />}
      {fav && <span className="absolute top-0.5 right-0.5 text-[10px]">⭐</span>}
    </button>
  )
}

const StickersTab = ({ onSticker, onError }) => {
  const [data, setData] = useState(null)
  const [recent] = useState(recentStickers)
  useEffect(() => {
    loadStickers().then(setData).catch(() => setData({ packs: [], favorites: [] }))
  }, [])
  const files = {}
  for (const p of data?.packs || []) for (const s of p.stickers) files[s.ref] = s.file
  const favs = data?.favorites || []
  const known = (ref) => ref.startsWith('bastion/') || files[ref]
  const toggleFav = async (ref) => {
    try {
      const r = await api.post('/api/stickers/favorites', { ref })
      const next = r.favorite ? [ref, ...favs] : favs.filter((x) => x !== ref)
      setData((d) => ({ ...d, favorites: next }))
      loadStickers(true).catch(() => {})
    } catch (e) {
      onError(e.message)
    }
  }
  const cell = (ref, title) => <StickerCell key={ref} ref_={ref} file={files[ref]} title={title} onPick={onSticker} onFav={toggleFav} fav={favs.includes(ref)} />
  const titleOf = (ref) => (ref.startsWith('bastion/') ? stickerByName[ref.slice(8)]?.label || 'Стикер' : 'Стикер')

  return (
    <div className="max-h-72 overflow-y-auto px-2 pb-2">
      {recent.filter(known).length > 0 && <Section title="Недавние">{recent.filter(known).slice(0, 12).map((r) => cell(r, titleOf(r)))}</Section>}
      {favs.filter(known).length > 0 && <Section title="Избранные">{favs.filter(known).map((r) => cell(r, titleOf(r)))}</Section>}
      <Section title="Команда Comfort">{COMFORT_STICKERS.map((s) => cell(`bastion/${s.name}`, s.label))}</Section>
      <Section title="Бастик">{BASTION_STICKERS.map((s) => cell(`bastion/${s.name}`, s.label))}</Section>
      {!data ? (
        <div className="py-3 grid place-items-center"><Spinner className="w-5 h-5" /></div>
      ) : (
        data.packs.filter((p) => p.stickers.length).map((p) => <Section key={p.id} title={p.title}>{p.stickers.map((s) => cell(s.ref, s.emoji || p.title))}</Section>)
      )}
    </div>
  )
}

const GifTile = ({ src, mime, onClick, onRemove, label }) => (
  <div className="relative group">
    <button type="button" onClick={onClick} className="block w-full aspect-[4/3] rounded-lg overflow-hidden bg-hover cursor-pointer active:scale-95 transition" aria-label={label}>
      {mime?.startsWith('video/') ? (
        <video src={src} muted autoPlay loop playsInline className="w-full h-full object-cover" />
      ) : (
        <img src={src} alt="" loading="lazy" className="w-full h-full object-cover" />
      )}
    </button>
    {onRemove && (
      <button
        type="button"
        onClick={onRemove}
        className="absolute top-1 right-1 w-6 h-6 rounded-full bg-black/60 text-white grid place-items-center opacity-0 group-hover:opacity-100 focus:opacity-100 transition cursor-pointer"
        aria-label="Убрать из коллекции"
      >
        <Icon name="x" className="w-3.5 h-3.5" />
      </button>
    )}
  </div>
)

const GifTab = ({ onGif, onError }) => {
  const [data, setData] = useState(null)
  const [q, setQ] = useState('')
  const [results, setResults] = useState(null)
  const [provider, setProvider] = useState('')
  const [busy, setBusy] = useState(false)
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState('')
  const fileRef = useRef(null)
  const klipy = data?.search_enabled && data?.provider === 'klipy' && data?.klipy?.key ? data.klipy : null

  useEffect(() => {
    loadGifs(true).then(setData).catch(() => setData({ items: [], search_enabled: false }))
  }, [])

  // Klipy: поиск и «популярное» прямо из браузера; GIPHY — через наш сервер.
  useEffect(() => {
    if (!data?.search_enabled) return
    const term = q.trim()
    if (!klipy && !term) return
    const ctrl = new AbortController()
    const t = setTimeout(async () => {
      setSearching(true)
      try {
        const r = klipy ? await klipySearch(klipy, term, 1, ctrl.signal) : await api.get('/api/gifs/search', { q: term })
        if (ctrl.signal.aborted) return
        setResults(r.items)
        setProvider(klipy ? 'KLIPY' : r.provider || '')
        setSearchError('')
      } catch (e) {
        if (e.name !== 'AbortError' && !ctrl.signal.aborted) setSearchError(e.message)
      } finally {
        if (!ctrl.signal.aborted) setSearching(false)
      }
    }, term ? 350 : 0)
    return () => {
      ctrl.abort()
      clearTimeout(t)
    }
  }, [q, data?.search_enabled, klipy])

  const update = (items) => {
    setData((d) => ({ ...d, items }))
    setGifs(items)
  }
  const upload = async (file) => {
    if (!file) return
    if (!/^(image\/gif|video\/(mp4|webm)|image\/webp)$/.test(file.type)) return onError('Подойдёт GIF или короткое видео MP4/WebM')
    if (file.size > 8 * 1024 * 1024) return onError('GIF должен быть не больше 8 МБ')
    setBusy(true)
    try {
      const f = await uploadFile(file)
      const r = await api.post('/api/gifs', { file_id: f.id })
      update(r.items)
    } catch (e) {
      onError(e.message)
    } finally {
      setBusy(false)
    }
  }
  const remove = async (fileId) => {
    try {
      update((await api.del(`/api/gifs/${fileId}`)).items)
    } catch (e) {
      onError(e.message)
    }
  }
  const pickExternal = async (item) => {
    if (klipy) {
      onGif({ klipy: { url: item.url, preview: item.preview, w: item.w, h: item.h, title: item.title || null, slug: item.slug } })
      klipyShare(klipy, item.slug)
      return
    }
    setBusy(true)
    try {
      const r = await api.post('/api/gifs/import', { url: item.url })
      onGif(r.file)
      loadGifs(true).then(setData).catch(() => {})
    } catch (e) {
      onError(e.message)
    } finally {
      setBusy(false)
    }
  }
  const showResults = results && (klipy || q.trim())

  return (
    <div className="max-h-72 overflow-y-auto px-2 pb-2">
      <div className="sticky top-0 z-[1] bg-panel/95 backdrop-blur flex gap-1.5 py-1.5">
        {data?.search_enabled ? (
          <label className="flex-1 min-w-0 flex items-center gap-2 h-9 px-3 rounded-xl bg-hover">
            <Icon name="search" className="w-4 h-4 text-faint" />
            <input value={q} onChange={(e) => { setQ(e.target.value); if (!klipy && !e.target.value.trim()) setResults(null) }} placeholder={klipy ? 'Search KLIPY' : 'Поиск GIF'} className="flex-1 min-w-0 bg-transparent outline-none text-[16px] sm:text-[14px]" aria-label="Поиск GIF" />
            {searching && <Spinner className="w-4 h-4 shrink-0" />}
          </label>
        ) : (
          <p className="flex-1 self-center text-[12px] text-faint px-1">Ваша коллекция: загружайте свои GIF или сохраняйте из чатов</p>
        )}
        <button type="button" onClick={() => fileRef.current?.click()} disabled={busy} className="h-9 px-3 rounded-xl bg-accent-soft text-accent-ink text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60">
          {busy ? <Spinner className="w-4 h-4" /> : <Icon name="plus" className="w-4 h-4" />} GIF
        </button>
        <input ref={fileRef} type="file" accept="image/gif,video/mp4,video/webm,image/webp" hidden onChange={(e) => { upload(e.target.files?.[0]); e.target.value = '' }} />
      </div>
      {searchError && (
        <p role="alert" className="mb-1.5 px-3 py-2 rounded-xl bg-danger/10 text-danger text-[12.5px] font-semibold">{searchError}</p>
      )}
      {!data ? (
        <div className="py-4 grid place-items-center"><Spinner className="w-5 h-5" /></div>
      ) : showResults ? (
        <>
          {results.length ? (
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-1">
              {results.map((r) => <GifTile key={r.id} src={r.preview} label={r.title || 'GIF'} onClick={() => pickExternal(r)} />)}
            </div>
          ) : (
            <p className="py-6 text-center text-[13px] text-muted">Ничего не нашлось</p>
          )}
          {provider && <p className="text-[10.5px] text-faint text-right mt-1">{provider === 'KLIPY' ? 'Powered by KLIPY' : `Поиск через ${provider}`}</p>}
        </>
      ) : data.items.length ? (
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-1">
          {data.items.map((g) => (
            <GifTile key={g.id} src={absoluteUrl(g.file.url)} mime={g.file.mime} label="Отправить GIF" onClick={() => onGif(g.file)} onRemove={() => remove(g.file.id)} />
          ))}
        </div>
      ) : (
        <p className="py-6 text-center text-[13px] text-muted">
          Здесь будут ваши GIF.
          <br />
          Нажмите «+ GIF» или «Сохранить GIF» в меню сообщения.
        </p>
      )}
    </div>
  )
}

const MediaPanel = ({ tab, onSticker, onGif, onError }) =>
  tab === 'gif' ? <GifTab onGif={onGif} onError={onError} /> : <StickersTab onSticker={onSticker} onError={onError} />

export default MediaPanel

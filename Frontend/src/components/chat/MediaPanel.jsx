import { tr } from '../../lib/i18n.js'
import { useEffect, useMemo, useRef, useState } from 'react'
import { absoluteUrl, api } from '../../lib/api'
import { uploadFile } from '../../lib/files'
import { BASTION_STICKERS, COMPWORK_PACKS, matchesSticker, loadStickers, recentStickers, stickerByName } from '../../lib/stickers'
import { loadGifs, setGifs } from '../../lib/extras'
import { klipySearch, klipyShare } from '../../lib/klipy'
import { Spinner } from '../ui/kit'
import Icon from '../ui/Icon'
import { BastionSticker, CompWorkSticker, StickerView } from './Sticker'
import './stickerClub.css'

const Section = ({ title, description, children }) => (
  <section className="cw-sticker-section">
    <div className="cw-sticker-section-title"><h4>{title}</h4>{description && <p>{description}</p>}</div>
    <div className="cw-sticker-grid">{children}</div>
  </section>
)

// Send and favorite are separate keyboard-accessible controls. Right click still works.
const StickerCell = ({ ref_, file, title, onPick, onFav, fav, busy }) => (
  <div className="cw-sticker-cell">
    <button type="button" aria-label={tr("Отправить: {value0}", { value0: title })} title={title} onClick={()=>onPick(ref_)} onContextMenu={e=>{e.preventDefault();if(!busy)onFav(ref_)}} className="cw-sticker-send">
      {ref_.startsWith('bastion/cw-') && stickerByName[ref_.slice(8)] ? <CompWorkSticker name={ref_.slice(8)} size={60} caption={false}/> : ref_.startsWith('bastion/') ? <BastionSticker name={ref_.slice(8)} size={60} caption={false}/> : <StickerView sticker={ref_} file={file} size={60}/>}
      <span>{title}</span>
    </button>
    <button type="button" className="cw-sticker-fav" aria-label={`${fav?'Убрать из избранного':'В избранное'}: ${title}`} aria-pressed={fav} disabled={busy} onClick={()=>onFav(ref_)}>
      <Icon name="star" className="w-4 h-4"/>
    </button>
  </div>
)

const StickersTab = ({ onSticker, onError }) => {
  const [data, setData] = useState(null)
  const [recent] = useState(recentStickers)
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('all')
  const [busy, setBusy] = useState(false)
  const [failed,setFailed] = useState(false)
  const lock = useRef(false)
  useEffect(() => {
    let live = true
    loadStickers(true).then(d=>{if(live)setData(d)}).catch(()=>{if(live)setFailed(true)})
    return ()=>{live=false}
  }, [])
  const files = useMemo(()=>Object.fromEntries((data?.packs||[]).flatMap(p=>p.stickers.map(s=>[s.ref,{...s,title:s.emoji||p.title}]))),[data?.packs])
  const favs = useMemo(()=>new Set(data?.favorites||[]),[data?.favorites])
  const known = ref => ref.startsWith('bastion/') ? Boolean(stickerByName[ref.slice(8)]) : Boolean(files[ref])
  const titleOf = ref => stickerByName[ref.slice(8)]?.label || files[ref]?.title || 'Стикер'
  const match = ref => matchesSticker(ref.startsWith('bastion/') ? stickerByName[ref.slice(8)] || {} : {label:titleOf(ref)},query)
  const visible = refs => refs.filter(known).filter(match)
  const toggleFav = async ref => {
    if (lock.current || !data) return
    lock.current=true
    setBusy(true)
    try {
      const r = await api.post('/api/stickers/favorites',{ref})
      setData(d=>({...d,favorites:r.favorite?[ref,...d.favorites.filter(x=>x!==ref)]:d.favorites.filter(x=>x!==ref)}))
    } catch(e) {onError(e.message)}
    finally {lock.current=false;setBusy(false)}
  }
  const cell = ref => <StickerCell key={ref} ref_={ref} file={files[ref]?.file} title={titleOf(ref)} onPick={onSticker} onFav={toggleFav} fav={favs.has(ref)} busy={busy||!data}/>
  const sections = [
    {id:'recent',title:'Недавние',refs:recent.slice(0,12)},
    {id:'favorites',title:'Избранные',refs:[...favs]},
    ...COMPWORK_PACKS.map(p=>({...p,refs:p.stickers.map(s=>s.ref)})),
    {id:'legacy',title:'Бастик · классика',refs:BASTION_STICKERS.map(s=>'bastion/'+s.name)},
    ...(data?.packs||[]).map(p=>({id:'pack-'+p.id,title:p.title,refs:p.stickers.map(s=>s.ref)})),
  ].filter(s=>category==='all'||s.id===category).map(s=>({...s,refs:visible(s.refs)})).filter(s=>s.refs.length)
  const tabs=[['all','Все'],['recent','Недавние'],['favorites','Избранное'],['crew','Команда'],['work','В деле'],['manga','Манга'],['meme','Мемы'],['legacy','Классика'],...(data?.packs||[]).map(p=>['pack-'+p.id,p.title])]
  return (
    <div className="cw-sticker-club">
      <div className="cw-sticker-toolbar">
        <label className="cw-sticker-search"><Icon name="search" className="w-4 h-4"/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder={tr("Найти стикер или эмоцию")} aria-label={tr("Поиск стикеров")}/>{query&&<button type="button" onClick={()=>setQuery('')} aria-label={tr("Очистить поиск")}><Icon name="x" className="w-4 h-4"/></button>}</label>
        <div className="cw-sticker-tabs" role="group" aria-label={tr("Наборы стикеров")}>{tabs.map(([id,title])=><button key={id} type="button" aria-pressed={category===id} onClick={()=>setCategory(id)}>{title}</button>)}</div>
      </div>
      <div className="cw-sticker-scroll">
        {sections.map(s=><Section key={s.id} title={s.title} description={s.description}>{s.refs.map(cell)}</Section>)}
        {!sections.length&&<p className="cw-sticker-empty">{query?tr("Ничего не нашлось. Попробуйте другое слово."):category==='favorites'?tr("Нажмите на звёздочку, чтобы сохранить стикер."):tr("Здесь пока нет стикеров.")}</p>}
        {!data&&!failed&&<div className="py-3 grid place-items-center"><Spinner className="w-5 h-5"/></div>}
        {failed&&<p className="cw-sticker-empty" role="status">{tr("Сетевые наборы недоступны. Встроенные стикеры можно отправлять.")}</p>}
      </div>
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
        aria-label={tr("Убрать из коллекции")}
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
            <input value={q} onChange={(e) => { setQ(e.target.value); if (!klipy && !e.target.value.trim()) setResults(null) }} placeholder={klipy ? 'Search KLIPY' : tr("Поиск GIF")} className="flex-1 min-w-0 bg-transparent outline-none text-[16px] sm:text-[14px]" aria-label={tr("Поиск GIF")} />
            {searching && <Spinner className="w-4 h-4 shrink-0" />}
          </label>
        ) : (
          <p className="flex-1 self-center text-[12px] text-faint px-1">{tr("Ваша коллекция: загружайте свои GIF или сохраняйте из чатов")}</p>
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
            <p className="py-6 text-center text-[13px] text-muted">{tr("Ничего не нашлось")}</p>
          )}
          {provider && <p className="text-[10.5px] text-faint text-right mt-1">{provider === 'KLIPY' ? 'Powered by KLIPY' : tr("Поиск через {value0}", { value0: provider })}</p>}
        </>
      ) : data.items.length ? (
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-1">
          {data.items.map((g) => (
            <GifTile key={g.id} src={absoluteUrl(g.file.url)} mime={g.file.mime} label={tr("Отправить GIF")} onClick={() => onGif(g.file)} onRemove={() => remove(g.file.id)} />
          ))}
        </div>
      ) : (
        <p className="py-6 text-center text-[13px] text-muted">
          {tr("Здесь будут ваши GIF.")}
          <br />
          {tr("Нажмите «+ GIF» или «Сохранить GIF» в меню сообщения.")}
        </p>
      )}
    </div>
  )
}

const MediaPanel = ({ tab, onSticker, onGif, onError }) =>
  tab === 'gif' ? <GifTab onGif={onGif} onError={onError} /> : <StickersTab onSticker={onSticker} onError={onError} />

export default MediaPanel

import { tr } from '../lib/i18n.js'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, absoluteUrl } from '../lib/api'
import { uploadFile } from '../lib/files'
import { dayLabel, plural, timeHM } from '../lib/format'
import { celebrationEmoji, celebrationTitle, feedSeen, THANKS_BADGES, whenLabel } from '../lib/social'
import { useApp } from '../context/AppContext'
import { Avatar, Button, Empty, Spinner } from '../components/ui/kit'
import Icon from '../components/ui/Icon'
import RichText from '../components/chat/RichText'
import { AvatarStack, PageHeader, PeopleField, Segmented } from '../components/work/ui'
import CongratsModal from '../components/social/Congrats'
import { StoriesBar } from '../components/social/Stories'
import { useSearchParams } from 'react-router-dom'
import './feedPolish.css'

const FILTERS = [
  { id: 'all', icon: 'grid', get label() { return tr('Все') } },
  { id: 'announce', get label() { return tr('Объявления') }, icon: 'megaphone' },
  { id: 'thanks', get label() { return tr('Благодарности') }, icon: 'heart' },
  { id: 'celebrate', get label() { return tr('Поздравления') }, icon: 'gift' },
  { id: 'post', get label() { return tr('Посты') }, icon: 'feed' },
]

const KIND_META = {
  announce: { get label() { return tr('Объявление') }, icon: 'megaphone', cls: 'bg-accent text-accent-fg' },
  thanks: { get label() { return tr('Благодарность') }, icon: 'heart', cls: 'bg-[#f2b02d]/18 text-[#a86b00] dark:text-[#f2c45d]' },
  celebrate: { get label() { return tr('Поздравление') }, icon: 'gift', cls: 'bg-[#8b5cf6]/15 text-[#6d3fd6] dark:text-[#b49cff]' },
}

const when = (iso) => `${dayLabel(iso)}, ${timeHM(iso)}`

// ---------- Новый пост ----------
const PostComposer = ({ onPosted }) => {
  const { user, isAdmin, toast } = useApp()
  const [kind, setKind] = useState('post')
  const [text, setText] = useState('')
  const [people, setPeople] = useState([])
  const [badge, setBadge] = useState('🏆')
  const [file, setFile] = useState(null)
  const [busy, setBusy] = useState(false)
  const [focused, setFocused] = useState(false)
  const fileRef = useRef(null)
  const preview = file ? URL.createObjectURL(file) : null
  useEffect(() => () => preview && URL.revokeObjectURL(preview), [preview])

  const kinds = [
    { id: 'post', label: tr('Пост'), icon: 'feed' },
    { id: 'thanks', label: tr('Поблагодарить'), icon: 'heart' },
    ...(isAdmin ? [{ id: 'announce', label: tr('Объявление'), icon: 'megaphone' }] : []),
  ]
  const placeholder = kind === 'thanks' ? 'За что благодарите? Например: «Спасибо за помощь с отчётом в выходные!»' : kind === 'announce' ? 'Важное для всей компании — его закрепят наверху ленты' : tr("Что нового?")
  const ready = text.trim() && (kind !== 'thanks' || people.length)

  const submit = async () => {
    if (!ready) return
    setBusy(true)
    try {
      let fileId = null
      if (file) fileId = (await uploadFile(file)).id
      const post = await api.post('/api/feed', { kind, text: text.trim(), file_id: fileId, thanks_to: people.map((p) => p.id), badge: kind === 'thanks' ? badge : null })
      setText('')
      setPeople([])
      setFile(null)
      setKind('post')
      setFocused(false)
      onPosted(post)
      toast(kind === 'thanks' ? tr("Благодарность отправлена — коллеги получат уведомление") : tr("Опубликовано"))
    } catch (e) {
      toast(e.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  const expanded = focused || text || kind !== 'post'
  return (
    <div className="rounded-2xl bg-panel border border-line p-3 sm:p-4">
      <div className="flex gap-3">
        <Avatar src={user.avatar} name={user.display_name} id={user.id} size={40} />
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onFocus={() => setFocused(true)}
          onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === 'Enter' && submit()}
          rows={expanded ? 3 : 1}
          maxLength={6000}
          placeholder={placeholder}
          aria-label={tr("Текст публикации")}
          className="flex-1 min-h-10 py-2 bg-transparent outline-none resize-none text-[15px] placeholder:text-faint"
        />
      </div>
      {expanded && (
        <div className="mt-2 space-y-3 animate-fade">
          {kind === 'thanks' && (
            <div className="rounded-xl bg-hover/60 p-3 space-y-3">
              <PeopleField label={tr("Кого благодарите")} value={people} onChange={setPeople} exclude={[user.id]} addLabel="Выбрать коллег" />
              <div>
                <span className="block text-[13px] font-semibold text-muted mb-1.5">{tr("Значок")}</span>
                <div className="flex flex-wrap gap-1.5">
                  {THANKS_BADGES.map(([b, label]) => (
                    <button
                      key={b}
                      type="button"
                      onClick={() => setBadge(b)}
                      title={label}
                      className={`h-9 px-2.5 rounded-full text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer border transition ${badge === b ? 'bg-accent-soft border-accent text-accent-ink' : 'border-line hover:bg-hover'}`}
                    >
                      <span className="text-lg leading-none">{b}</span>
                      <span className="hidden sm:inline">{label}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
          {preview && (
            <div className="relative w-fit">
              <img src={preview} alt="" className="max-h-48 rounded-xl" />
              <button type="button" onClick={() => setFile(null)} className="absolute top-1.5 right-1.5 w-7 h-7 rounded-full bg-black/60 text-white grid place-items-center cursor-pointer" aria-label={tr("Убрать картинку")}>
                <Icon name="x" className="w-4 h-4" />
              </button>
            </div>
          )}
          <div className="flex items-center gap-2 flex-wrap">
            <Segmented items={kinds} value={kind} onChange={setKind} />
            <button type="button" onClick={() => fileRef.current?.click()} className="w-9 h-9 rounded-full grid place-items-center text-muted hover:text-fg hover:bg-hover cursor-pointer" aria-label={tr("Добавить картинку")} title={tr("Картинка")}>
              <Icon name="image" className="w-5 h-5" />
            </button>
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) setFile(f); e.target.value = '' }} />
            <Button className="ml-auto" loading={busy} disabled={!ready} onClick={submit}>
              {kind === 'thanks' ? tr("{value0} Поблагодарить", { value0: badge }) : tr("Опубликовать")}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

// ---------- Пост ----------
const PostCard = ({ post, onChange, onRemove, delay = 0 }) => {
  const { user, isAdmin, toast } = useApp()
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(post.text)
  const [menu, setMenu] = useState(false)
  const meta = KIND_META[post.kind]

  const like = async () => {
    onChange({ ...post, liked: !post.liked, likes: post.likes + (post.liked ? -1 : 1) })
    try {
      onChange(await api.post(`/api/feed/${post.id}/like`))
    } catch (e) {
      toast(e.message, 'error')
    }
  }
  const sendComment = async () => {
    if (!comment.trim()) return
    setBusy(true)
    try {
      onChange(await api.post(`/api/feed/${post.id}/comments`, { text: comment.trim() }))
      setComment('')
    } catch (e) {
      toast(e.message, 'error')
    } finally {
      setBusy(false)
    }
  }
  const allComments = async () => {
    try {
      onChange(await api.get(`/api/feed/${post.id}`))
    } catch (e) {
      toast(e.message, 'error')
    }
  }
  const delComment = async (id) => {
    try {
      onChange(await api.del(`/api/feed/comments/${id}`))
    } catch (e) {
      toast(e.message, 'error')
    }
  }
  const save = async () => {
    try {
      onChange(await api.patch(`/api/feed/${post.id}`, { text: draft.trim() }))
      setEditing(false)
    } catch (e) {
      toast(e.message, 'error')
    }
  }
  const pin = async () => {
    try {
      onChange(await api.patch(`/api/feed/${post.id}`, { pinned: !post.pinned }), true)
    } catch (e) {
      toast(e.message, 'error')
    }
  }
  const remove = async () => {
    if (!window.confirm(tr("Удалить публикацию?"))) return
    try {
      await api.del(`/api/feed/${post.id}`)
      onRemove(post.id)
    } catch (e) {
      toast(e.message, 'error')
    }
  }

  return (
    <article className={`row-in rounded-2xl bg-panel border ${post.pinned ? 'border-accent/50' : 'border-line'} overflow-hidden`} style={{ animationDelay: `${delay}ms` }}>
      {post.kind === 'thanks' || post.kind === 'celebrate' ? (
        <div className={`px-4 py-3 flex items-center gap-3 ${post.kind === 'thanks' ? 'bg-[linear-gradient(120deg,#fff4d6,#ffe1c7)] dark:bg-[linear-gradient(120deg,#3a2e12,#3b2418)]' : 'bg-[linear-gradient(120deg,#efe6ff,#ffe0f0)] dark:bg-[linear-gradient(120deg,#2a2140,#3a1d2e)]'}`}>
          <span className="text-4xl drop-shadow-sm" aria-hidden="true">{post.kind === 'thanks' ? post.badge || '🏆' : '🎉'}</span>
          <div className="min-w-0 flex-1">
            <p className="text-[12px] font-bold opacity-70">{post.kind === 'thanks' ? tr("Спасибо") : tr("Поздравляем")}</p>
            <div className="flex items-center gap-2 mt-0.5 flex-wrap">
              <AvatarStack users={post.thanks_to} size={26} max={5} />
              <span className="font-bold text-[14px] truncate">{post.thanks_to.map((u) => u.display_name).join(', ')}</span>
            </div>
          </div>
        </div>
      ) : null}
      <div className="p-4">
        <header className="flex items-center gap-3">
          <Avatar src={post.author?.avatar} name={post.author?.display_name} id={post.author?.id} size={40} />
          <div className="min-w-0 flex-1">
            <p className="font-bold text-[14.5px] truncate">{post.author?.display_name || tr("Сотрудник")}</p>
            <p className="text-[12px] text-muted flex items-center gap-1.5 flex-wrap">
              {when(post.created_at)}
              {post.edited_at && <span>{tr("· изм.")}</span>}
              {meta && (
                <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[11px] font-bold ${meta.cls}`}>
                  <Icon name={meta.icon} className="w-3 h-3" />
                  {meta.label}
                </span>
              )}
              {post.pinned && <span className="inline-flex items-center gap-0.5 text-accent-ink font-semibold"><Icon name="pin" className="w-3 h-3" />{tr("закреплено")}</span>}
            </p>
          </div>
          {(post.can_edit || isAdmin) && (
            <div className="relative">
              <button type="button" onClick={() => setMenu((v) => !v)} className="w-8 h-8 rounded-full grid place-items-center text-muted hover:bg-hover cursor-pointer" aria-label={tr("Действия с публикацией")} aria-expanded={menu}>
                <Icon name="more" className="w-5 h-5" />
              </button>
              {menu && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setMenu(false)} />
                  <div className="absolute right-0 top-9 z-20 w-48 py-1.5 rounded-xl bg-panel border border-line shadow-[var(--shadow)] animate-pop">
                    {post.author?.id === user.id && (
                      <button type="button" onClick={() => { setMenu(false); setDraft(post.text); setEditing(true) }} className="w-full flex items-center gap-2.5 px-3 py-2 text-[14px] hover:bg-hover cursor-pointer">
                        <Icon name="edit" className="w-4 h-4 text-muted" /> {tr("Изменить")}
                      </button>
                    )}
                    {isAdmin && (
                      <button type="button" onClick={() => { setMenu(false); pin() }} className="w-full flex items-center gap-2.5 px-3 py-2 text-[14px] hover:bg-hover cursor-pointer">
                        <Icon name="pin" className="w-4 h-4 text-muted" /> {post.pinned ? tr("Открепить") : tr("Закрепить")}
                      </button>
                    )}
                    <button type="button" onClick={() => { setMenu(false); remove() }} className="w-full flex items-center gap-2.5 px-3 py-2 text-[14px] text-danger hover:bg-hover cursor-pointer">
                      <Icon name="trash" className="w-4 h-4" /> {tr("Удалить")}
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </header>
        {editing ? (
          <div className="mt-3">
            <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={4} maxLength={6000} className="w-full rounded-xl bg-hover px-3 py-2 text-[15px] outline-none resize-y" aria-label={tr("Текст публикации")} />
            <div className="flex justify-end gap-2 mt-2">
              <Button variant="ghost" onClick={() => setEditing(false)}>{tr("Отмена")}</Button>
              <Button disabled={!draft.trim()} onClick={save}>{tr("Сохранить")}</Button>
            </div>
          </div>
        ) : (
          <p className="mt-3 text-[15px] leading-relaxed whitespace-pre-wrap break-words"><RichText text={post.text} /></p>
        )}
        {post.file?.url && post.file.mime?.startsWith('image/') && (
          <a href={absoluteUrl(post.file.url)} target="_blank" rel="noopener noreferrer" className="block mt-3 rounded-xl overflow-hidden bg-hover">
            <img src={absoluteUrl(post.file.url)} alt="" loading="lazy" className="w-full max-h-[420px] object-cover" />
          </a>
        )}

        <div className="mt-3 flex items-center gap-2">
          <button
            type="button"
            onClick={like}
            aria-pressed={post.liked}
            className={`h-9 px-3 rounded-full inline-flex items-center gap-1.5 text-[13.5px] font-semibold cursor-pointer transition ${post.liked ? 'bg-accent-soft text-accent-ink' : 'bg-hover text-muted hover:text-fg'}`}
          >
            <span className={`text-base leading-none transition ${post.liked ? 'scale-110' : 'grayscale opacity-70'}`}>❤️</span>
            {post.likes > 0 ? post.likes : tr("Нравится")}
          </button>
          {post.likers.length > 0 && (
            <span className="flex items-center gap-1.5 text-[12px] text-muted min-w-0" title={post.likers.map((u) => u.display_name).join(', ')}>
              <AvatarStack users={post.likers} size={20} max={4} />
            </span>
          )}
          <span className="ml-auto text-[12.5px] text-muted">
            {post.comments_count > 0 && `${post.comments_count} ${plural(post.comments_count, 'комментарий', 'комментария', 'комментариев')}`}
          </span>
        </div>

        {(
          <div className="mt-3 pt-3 border-t border-line space-y-2.5">
            {post.comments_count > post.comments.length && (
              <button type="button" onClick={allComments} className="text-[13px] font-semibold text-accent-ink hover:underline cursor-pointer">
                {tr("Показать все комментарии (")}{post.comments_count})
              </button>
            )}
            {post.comments.map((c) => (
              <div key={c.id} className="flex gap-2.5 group">
                <Avatar src={c.author?.avatar} name={c.author?.display_name} id={c.author?.id} size={30} />
                <div className="min-w-0 flex-1 rounded-2xl bg-hover px-3 py-1.5">
                  <p className="text-[12.5px] font-bold flex items-center gap-2">
                    {c.author?.display_name}
                    <span className="font-normal text-faint">{timeHM(c.created_at)}</span>
                    {c.mine && (
                      <button type="button" onClick={() => delComment(c.id)} className="ml-auto opacity-0 group-hover:opacity-100 focus:opacity-100 text-faint hover:text-danger cursor-pointer" aria-label={tr("Удалить комментарий")}>
                        <Icon name="trash" className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </p>
                  <p className="text-[14px] whitespace-pre-wrap break-words">{c.text}</p>
                </div>
              </div>
            ))}
            <div className="flex gap-2.5 items-center">
              <Avatar src={user.avatar} name={user.display_name} id={user.id} size={30} />
              <input
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && sendComment()}
                maxLength={2000}
                placeholder={tr("Написать комментарий…")}
                aria-label={tr("Комментарий")}
                className="flex-1 h-9 px-3.5 rounded-full bg-hover outline-none text-[14px]"
              />
              {comment.trim() && (
                <button type="button" onClick={sendComment} disabled={busy} className="w-9 h-9 rounded-full bg-accent text-accent-fg grid place-items-center cursor-pointer disabled:opacity-60" aria-label={tr("Отправить комментарий")}>
                  <Icon name="send" className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </article>
  )
}

// ---------- Боковые виджеты ----------
const Celebrations = ({ list, onCongrats }) => (
  <section className="rounded-2xl bg-panel border border-line p-4">
    <h2 className="font-bold text-[15px] flex items-center gap-2 mb-2"><Icon name="gift" className="w-[18px] h-[18px] text-accent-ink" /> {tr("Праздники")}</h2>
    {!list ? (
      <div className="py-3 grid place-items-center"><Spinner className="w-5 h-5" /></div>
    ) : !list.length ? (
      <p className="text-[13px] text-muted">{tr("В ближайшие две недели праздников нет. Дни рождения появятся, когда коллеги укажут их в профиле.")}</p>
    ) : (
      <ul className="space-y-1">
        {list.slice(0, 8).map((c) => (
          <li key={`${c.kind}-${c.user.id}`} className="flex items-center gap-2.5 py-1">
            <Avatar src={c.user.avatar} name={c.user.display_name} id={c.user.id} size={34} />
            <span className="min-w-0 flex-1">
              <span className="block text-[13.5px] font-semibold truncate">{c.user.display_name}</span>
              <span className="block text-[12px] text-muted truncate">
                {celebrationEmoji(c)} {celebrationTitle(c)} · <b className={c.in_days === 0 ? 'text-accent-ink' : ''}>{whenLabel(c)}</b>
              </span>
            </span>
            {!c.is_me && c.in_days <= 1 && (
              <button type="button" onClick={() => onCongrats(c)} className="h-7 px-2.5 rounded-full bg-accent-soft text-accent-ink text-[12px] font-bold cursor-pointer hover:brightness-95">
                {tr("Поздравить")}
              </button>
            )}
          </li>
        ))}
      </ul>
    )}
  </section>
)

const Leaders = ({ list }) =>
  list?.length > 0 && (
    <section className="rounded-2xl bg-panel border border-line p-4">
      <h2 className="font-bold text-[15px] flex items-center gap-2 mb-2"><Icon name="star" className="text-amber-500" /> {tr("Доска почёта")} <span className="text-[12px] font-normal text-muted">{tr("за 30 дней")}</span></h2>
      <ol className="space-y-1.5">
        {list.map((l, i) => (
          <li key={l.user.id} className="flex items-center gap-2.5">
            <span className="w-5 text-center font-bold text-[13px] text-muted">{['🥇', '🥈', '🥉'][i] || i + 1}</span>
            <Avatar src={l.user.avatar} name={l.user.display_name} id={l.user.id} size={30} />
            <span className="flex-1 min-w-0 text-[13.5px] font-semibold truncate">{l.user.display_name}</span>
            <span className="text-[12px] text-muted">{l.count} {tr("× спасибо")}</span>
          </li>
        ))}
      </ol>
    </section>
  )

// ---------- Страница ----------
const Feed = () => {
  const { toast } = useApp()
  const [filter, setFilter] = useState('all')
  const [data, setData] = useState(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [celebrations, setCelebrations] = useState(null)
  const [congrats, setCongrats] = useState(null)
  const [params, setParams] = useSearchParams()
  const storyParam = params.get('story')
  const storyOpened = useCallback(() => setParams((p) => (p.delete('story'), p), { replace: true }), [setParams])

  const load = useCallback(
    () =>
      api
        .get('/api/feed', filter === 'all' ? {} : { kind: filter })
        .then((d) => {
          setData(d)
          feedSeen()
        })
        .catch((e) => toast(e.message, 'error')),
    [filter, toast],
  )
  useEffect(() => {
    setData(null)
    load()
  }, [load])
  useEffect(() => {
    api.get('/api/people/celebrations', { days: 14 }).then(setCelebrations).catch(() => setCelebrations([]))
  }, [])

  const more = async () => {
    const last = data.items[data.items.length - 1]
    if (!last) return
    setLoadingMore(true)
    try {
      const d = await api.get('/api/feed', { before: last.id, ...(filter === 'all' ? {} : { kind: filter }) })
      setData((cur) => ({ ...cur, items: [...new Map([...cur.items, ...d.items].map(p=>[p.id,p])).values()], has_more: d.has_more }))
    } catch (e) {
      toast(e.message, 'error')
    } finally {
      setLoadingMore(false)
    }
  }

  const replace = (post, reload = false) => {
    if (reload) return load()
    setData((d) => ({ ...d, pinned: d.pinned.map((p) => (p.id === post.id ? post : p)), items: d.items.map((p) => (p.id === post.id ? post : p)) }))
  }
  const drop = (id) => setData((d) => ({ ...d, pinned: d.pinned.filter((p) => p.id !== id), items: d.items.filter((p) => p.id !== id) }))
  const posted = (post) => {
    if (post.pinned) return load()
    if (filter === 'all' || filter === post.kind) setData((d) => ({ ...d, items: [post, ...d.items] }))
  }

  const posts = data ? [...new Map([...data.pinned, ...data.items].map(p=>[p.id,p])).values()] : []
  return (
    <div className="cw-feed flex-1 flex flex-col min-w-0 bg-bg">
      <PageHeader title={tr("Живая лента")} subtitle={tr("Новости компании, благодарности и праздники")} icon="feed">
        <Segmented items={FILTERS} value={filter} onChange={setFilter} />
      </PageHeader>
      <div className="cw-feed-scroll flex-1 overflow-y-auto">
        <div className="max-w-5xl mx-auto px-3 sm:px-6 py-4 sm:py-6 grid lg:grid-cols-[minmax(0,1fr)_300px] gap-4 items-start">
          <div className="space-y-3 min-w-0">
            <StoriesBar openAuthor={storyParam} onOpened={storyOpened} />
            <PostComposer onPosted={posted} />
            <div className="lg:hidden">
              {celebrations?.some((c) => c.in_days <= 1 && !c.is_me) && <Celebrations list={celebrations.filter((c) => c.in_days <= 1)} onCongrats={setCongrats} />}
            </div>
            {!data ? (
              <div className="py-10 grid place-items-center"><Spinner /></div>
            ) : !posts.length ? (
              <Empty icon="feed" title={tr("Пока тихо")} text={tr("Поделитесь новостью или поблагодарите коллегу — это первая запись в ленте компании.")} />
            ) : (
              posts.map((p, i) => <PostCard key={p.id} post={p} onChange={replace} onRemove={drop} delay={Math.min(i, 8) * 45} />)
            )}
            {data?.has_more && (
              <div className="flex justify-center py-2">
                <Button variant="soft" loading={loadingMore} onClick={more}>{tr("Показать ещё")}</Button>
              </div>
            )}
          </div>
          <aside className="hidden lg:flex flex-col gap-3 sticky top-4">
            <Celebrations list={celebrations} onCongrats={setCongrats} />
            <Leaders list={data?.leaders} />
          </aside>
        </div>
      </div>
      {congrats && <CongratsModal celebration={congrats} onClose={() => setCongrats(null)} onDone={load} />}
    </div>
  )
}

export default Feed

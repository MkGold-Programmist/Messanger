import { tr } from '../lib/i18n.js'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { api } from '../lib/api'
import { dayLabel, timeHM } from '../lib/format'
import { useApp } from '../context/AppContext'
import { Avatar, Button, Empty, IconButton, Modal, Spinner, Toggle, SectionIcon } from '../components/ui/kit'
import Icon from '../components/ui/Icon'
import RichText from '../components/chat/RichText'

const when = (iso) => `${dayLabel(iso).toLowerCase()}, ${timeHM(iso)}`

// ---------- Отображение текста: лёгкий Markdown ----------
const WikiBody = ({ text }) => {
  const blocks = []
  const lines = (text || '').split('\n')
  let i = 0
  let list = null
  const flush = () => {
    if (list) blocks.push(list)
    list = null
  }
  while (i < lines.length) {
    const line = lines[i]
    const key = `b${i}`
    if (line.startsWith('```')) {
      flush()
      const code = []
      i += 1
      while (i < lines.length && !lines[i].startsWith('```')) code.push(lines[i++])
      blocks.push(<pre key={key} className="my-3 p-3 rounded-xl bg-hover text-[13px] font-mono whitespace-pre-wrap overflow-x-auto">{code.join('\n')}</pre>)
      i += 1
      continue
    }
    const h = /^(#{1,3})\s+(.*)$/.exec(line)
    const task = /^\s*[-*]\s+\[( |x|X)\]\s+(.*)$/.exec(line)
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line)
    const num = /^\s*(\d+)[.)]\s+(.*)$/.exec(line)
    if (h) {
      flush()
      const cls = ['text-[24px] mt-6 mb-2', 'text-[19px] mt-5 mb-1.5', 'text-[16px] mt-4 mb-1'][h[1].length - 1]
      const Tag = `h${h[1].length + 1}`
      blocks.push(<Tag key={key} className={`font-bold ${cls}`}><RichText text={h[2]} /></Tag>)
    } else if (task || bullet || num) {
      const type = num ? 'ol' : 'ul'
      if (!list || list.type !== type) {
        flush()
        list = { type, items: [], key }
      }
      list.items.push(
        <li key={key} className={task ? 'list-none -ml-5 flex gap-2 items-start' : ''}>
          {task && <span className={`mt-1 w-4 h-4 shrink-0 rounded border grid place-items-center ${task[1] !== ' ' ? 'bg-ok border-ok text-white' : 'border-line'}`}>{task[1] !== ' ' && <Icon name="check" className="w-3 h-3" strokeWidth={3} />}</span>}
          <span className={task && task[1] !== ' ' ? 'line-through text-muted' : ''}><RichText text={task ? task[2] : bullet ? bullet[1] : num[2]} /></span>
        </li>,
      )
    } else if (line.startsWith('> ')) {
      flush()
      blocks.push(<blockquote key={key} className="my-2 border-l-4 border-accent/60 pl-3 text-muted"><RichText text={line.slice(2)} /></blockquote>)
    } else if (/^-{3,}$/.test(line.trim())) {
      flush()
      blocks.push(<hr key={key} className="my-5 border-line" />)
    } else if (!line.trim()) {
      flush()
    } else {
      flush()
      blocks.push(<p key={key} className="my-2"><RichText text={line} /></p>)
    }
    i += 1
  }
  flush()
  return (
    <div className="text-[15px] leading-relaxed break-words">
      {blocks.map((b) =>
        b.type === 'ol' ? (
          <ol key={b.key} className="my-2 pl-6 list-decimal space-y-1">{b.items}</ol>
        ) : b.type === 'ul' ? (
          <ul key={b.key} className="my-2 pl-6 list-disc space-y-1">{b.items}</ul>
        ) : (
          b
        ),
      )}
    </div>
  )
}

// ---------- Дерево разделов ----------
const buildTree = (pages) => {
  const by = new Map()
  for (const p of pages) by.set(p.id, { ...p, children: [] })
  const roots = []
  for (const p of by.values()) (p.parent_id && by.has(p.parent_id) ? by.get(p.parent_id).children : roots).push(p)
  return { roots, by }
}

const TreeNode = ({ node, depth, current, open, toggle, onOpen }) => {
  const hasKids = node.children.length > 0
  const expanded = open.has(node.id)
  return (
    <li>
      <div
        className={`group flex items-center gap-1 h-9 pr-2 rounded-lg cursor-pointer text-[14px] ${current === node.id ? 'bg-accent-soft text-accent-ink font-semibold' : 'hover:bg-hover'}`}
        style={{ paddingLeft: 4 + depth * 14 }}
        onClick={() => onOpen(node.id)}
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            toggle(node.id)
          }}
          className={`w-6 h-6 grid place-items-center rounded text-faint hover:text-fg ${hasKids ? 'cursor-pointer' : 'invisible'}`}
          aria-label={expanded ? tr("Свернуть") : tr("Развернуть")}
        >
          <Icon name="chevron" className={`w-3.5 h-3.5 transition ${expanded ? 'rotate-90' : ''}`} />
        </button>
        <span className="w-5 text-center shrink-0">{node.icon || '📄'}</span>
        <span className="truncate">{node.title}</span>
      </div>
      {hasKids && expanded && (
        <ul>
          {node.children.map((c) => (
            <TreeNode key={c.id} node={c} depth={depth + 1} current={current} open={open} toggle={toggle} onOpen={onOpen} />
          ))}
        </ul>
      )}
    </li>
  )
}

// ---------- Редактор ----------
const ICONS = ['📄', '📘', '📌', '🧭', '🛠', '📊', '💼', '🧾', '🔐', '🎓', '🚀', '❓']

const Editor = ({ page, parentId, pages, onCancel, onSaved }) => {
  const { user, isAdmin, toast } = useApp()
  const [title, setTitle] = useState(page?.title || '')
  const [body, setBody] = useState(page?.body || '')
  const [icon, setIcon] = useState(page?.icon || '📄')
  const [parent, setParent] = useState(page ? page.parent_id : parentId ?? null)
  const [openEdit, setOpenEdit] = useState(page ? page.open_edit : true)
  const [preview, setPreview] = useState(false)
  const [busy, setBusy] = useState(false)
  const canAccess = !page || page.created_by?.id === user.id || isAdmin

  // Родителем не может быть сама страница и её потомки.
  const banned = useMemo(() => {
    const out = new Set()
    if (!page) return out
    const walk = (id) => {
      out.add(id)
      pages.filter((p) => p.parent_id === id).forEach((p) => walk(p.id))
    }
    walk(page.id)
    return out
  }, [page, pages])

  const save = async () => {
    if (!title.trim()) return
    setBusy(true)
    try {
      const payload = { title: title.trim(), body, icon, parent_id: parent || null }
      if (canAccess) payload.open_edit = openEdit
      const saved = page ? await api.patch(`/api/wiki/${page.id}`, payload) : await api.post('/api/wiki', payload)
      onSaved(saved)
    } catch (e) {
      toast(e.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  const tool = (prefix) => setBody((b) => `${b}${b && !b.endsWith('\n') ? '\n' : ''}${prefix}`)

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-8 py-6">
      <div className="flex items-center gap-2 mb-3">
        <details className="relative">
          <summary className="list-none w-11 h-11 rounded-xl bg-hover grid place-items-center text-2xl cursor-pointer" aria-label={tr("Значок страницы")}>{icon}</summary>
          <div className="absolute z-10 mt-1 p-2 grid grid-cols-6 gap-1 rounded-xl bg-panel border border-line shadow-[var(--shadow)]">
            {ICONS.map((i) => (
              <button key={i} type="button" onClick={(e) => { setIcon(i); e.currentTarget.closest('details').open = false }} className="w-9 h-9 rounded-lg hover:bg-hover text-xl cursor-pointer">{i}</button>
            ))}
          </div>
        </details>
        <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder={tr("Название страницы")} aria-label={tr("Название")} className="flex-1 min-w-0 h-11 bg-transparent outline-none text-[24px] font-bold" autoFocus={!page} />
      </div>
      <div className="flex flex-wrap items-center gap-3 mb-3 text-[13px]">
        <label className="flex items-center gap-2">
          <span className="text-muted">{tr("Раздел:")}</span>
          <select value={parent ?? ''} onChange={(e) => setParent(e.target.value ? Number(e.target.value) : null)} className="h-8 px-2 rounded-lg bg-hover outline-none max-w-[220px]">
            <option value="">{tr("— верхний уровень —")}</option>
            {pages.filter((p) => !banned.has(p.id)).map((p) => (
              <option key={p.id} value={p.id}>{p.icon || '📄'} {p.title}</option>
            ))}
          </select>
        </label>
        {canAccess && (
          <label className="flex items-center gap-2 cursor-pointer">
            <Toggle checked={openEdit} onChange={setOpenEdit} />
            <span>{openEdit ? tr("Править могут все") : tr("Правит только автор")}</span>
          </label>
        )}
      </div>
      <div className="rounded-2xl border border-line bg-panel overflow-hidden">
        <div className="flex items-center gap-1 px-2 h-10 border-b border-line text-[13px]">
          {!preview && (
            <>
              <button type="button" onClick={() => tool('## ')} className="h-7 px-2 rounded-md hover:bg-hover font-bold cursor-pointer" title={tr("Заголовок")}>H</button>
              <button type="button" onClick={() => tool('- ')} className="h-7 px-2 rounded-md hover:bg-hover cursor-pointer" title={tr("Список")}>{tr("• Список")}</button>
              <button type="button" onClick={() => tool('- [ ] ')} className="h-7 px-2 rounded-md hover:bg-hover cursor-pointer" title={tr("Чек-лист")}>{tr("☑ Чек-лист")}</button>
              <button type="button" onClick={() => tool('> ')} className="h-7 px-2 rounded-md hover:bg-hover cursor-pointer" title={tr("Цитата")}>❝</button>
              <button type="button" onClick={() => tool('```\n\n```')} className="h-7 px-2 rounded-md hover:bg-hover font-mono cursor-pointer" title={tr("Код")}>{'</>'}</button>
            </>
          )}
          <button type="button" onClick={() => setPreview((v) => !v)} className="ml-auto h-7 px-2.5 rounded-md hover:bg-hover font-semibold text-accent-ink cursor-pointer">
            {preview ? tr("Редактировать") : tr("Предпросмотр")}
          </button>
        </div>
        {preview ? (
          <div className="p-4 min-h-[320px]">{body.trim() ? <WikiBody text={body} /> : <p className="text-muted">{tr("Пусто")}</p>}</div>
        ) : (
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === 's' && (e.preventDefault(), save())}
            placeholder={tr("Пишите как в заметках.\n\n## Заголовок\n- пункт списка\n- [ ] задача\n**жирный**, _курсив_, ссылки https://…")}
            aria-label={tr("Текст страницы")}
            className="w-full min-h-[420px] p-4 bg-transparent outline-none resize-y text-[14.5px] leading-relaxed font-[inherit]"
          />
        )}
      </div>
      <div className="flex justify-end gap-2 mt-3">
        <Button variant="ghost" onClick={onCancel}>{tr("Отмена")}</Button>
        <Button loading={busy} disabled={!title.trim()} onClick={save}>{tr("Сохранить")}</Button>
      </div>
    </div>
  )
}

// ---------- История ----------
const HistoryModal = ({ page, onClose, onRestored }) => {
  const { toast } = useApp()
  const [list, setList] = useState(null)
  const [view, setView] = useState(null)
  useEffect(() => {
    api.get(`/api/wiki/${page.id}/history`).then(setList).catch((e) => toast(e.message, 'error'))
  }, [page.id, toast])
  const restore = async (r) => {
    if (!window.confirm(tr("Вернуть эту версию? Текущая сохранится в истории."))) return
    try {
      onRestored(await api.patch(`/api/wiki/${page.id}`, { title: r.title, body: r.body }))
      onClose()
    } catch (e) {
      toast(e.message, 'error')
    }
  }
  return (
    <Modal open onClose={onClose} title={tr("История изменений")} wide>
      {!list ? (
        <div className="py-6 grid place-items-center"><Spinner /></div>
      ) : !list.length ? (
        <p className="text-muted text-[14px]">{tr("Страницу ещё не меняли.")}</p>
      ) : view ? (
        <div>
          <button type="button" onClick={() => setView(null)} className="text-[13px] font-semibold text-accent-ink mb-2 cursor-pointer">{tr("← Все версии")}</button>
          <h3 className="font-bold text-lg mb-1">{view.title}</h3>
          <div className="max-h-[50vh] overflow-y-auto rounded-xl bg-hover p-3"><WikiBody text={view.body} /></div>
          <div className="flex justify-end mt-3"><Button onClick={() => restore(view)}>{tr("Восстановить")}</Button></div>
        </div>
      ) : (
        <ul className="divide-y divide-line">
          {list.map((r) => (
            <li key={r.id} className="py-2 flex items-center gap-3">
              <Avatar src={r.author?.avatar} name={r.author?.display_name} id={r.author?.id} size={30} />
              <span className="flex-1 min-w-0">
                <span className="block text-[14px] font-semibold truncate">{r.title}</span>
                <span className="block text-[12px] text-muted">{r.author?.display_name} · {when(r.at)}</span>
              </span>
              <Button variant="soft" className="h-8 px-3 text-[13px]" onClick={() => setView(r)}>{tr("Открыть")}</Button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}

// ---------- Страница ----------
const Wiki = () => {
  const { pageId } = useParams()
  const id = pageId ? Number(pageId) : null
  const navigate = useNavigate()
  const { toast } = useApp()
  const [pages, setPages] = useState(null)
  const [page, setPage] = useState(null)
  const [mode, setMode] = useState('view') // view | edit | new
  const [newParent, setNewParent] = useState(null)
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(() => new Set())
  const [history, setHistory] = useState(false)

  const loadTree = useCallback(() => api.get('/api/wiki').then(setPages).catch((e) => toast(e.message, 'error')), [toast])
  useEffect(() => {
    loadTree()
  }, [loadTree])

  useEffect(() => {
    setMode('view')
    if (!id) return setPage(null)
    let alive = true
    setPage(null)
    api
      .get(`/api/wiki/${id}`)
      .then((p) => {
        if (!alive) return
        setPage(p)
        // Раскрываем путь к странице в дереве.
        setOpen((cur) => {
          const next = new Set(cur)
          let parent = p.parent_id
          while (parent) {
            next.add(parent)
            parent = (pages || []).find((x) => x.id === parent)?.parent_id
          }
          return next
        })
      })
      .catch((e) => {
        if (!alive) return
        toast(e.message, 'error')
        navigate('/wiki', { replace: true })
      })
    return () => {
      alive = false
    }
    // pages нужен только для раскрытия пути — не перезагружаем страницу при обновлении дерева
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, navigate, toast])

  const { roots, by } = useMemo(() => buildTree(pages || []), [pages])
  const filtered = q.trim() ? (pages || []).filter((p) => p.title.toLowerCase().includes(q.trim().toLowerCase())) : null
  const crumbs = []
  if (page) {
    let cur = page.parent_id
    while (cur && by.has(cur)) {
      crumbs.unshift(by.get(cur))
      cur = by.get(cur).parent_id
    }
  }
  const toggle = (nid) => setOpen((s) => {
    const n = new Set(s)
    if (n.has(nid)) n.delete(nid)
    else n.add(nid)
    return n
  })

  const saved = (p) => {
    loadTree()
    setMode('view')
    if (p.id !== id) navigate(`/wiki/${p.id}`)
    else setPage(p)
    toast(tr("Сохранено"))
  }
  const remove = async () => {
    if (!window.confirm(tr("Удалить «{value0}»? Вложенные страницы поднимутся на уровень выше.", { value0: page.title }))) return
    try {
      await api.del(`/api/wiki/${page.id}`)
      loadTree()
      navigate(page.parent_id ? `/wiki/${page.parent_id}` : '/wiki')
    } catch (e) {
      toast(e.message, 'error')
    }
  }
  const startNew = (parent = null) => {
    setNewParent(parent)
    setMode('new')
  }

  const sidebar = (
    <aside className={`${id || mode === 'new' ? 'hidden md:flex' : 'flex'} w-full md:w-72 shrink-0 flex-col bg-panel border-r border-line min-h-0`}>
      <div className="p-3 pb-2 safe-top">
        <div className="flex items-center gap-2 mb-2.5">
          <span className="w-9 h-9 rounded-xl bg-accent-soft text-accent-ink grid place-items-center"><Icon name="book" className="w-5 h-5" /></span>
          <SectionIcon name="book" className="w-9 h-9" />
          <h1 className="flex-1 font-display font-bold text-lg">{tr("База знаний")}</h1>
          <IconButton icon="plus" label={tr("Новая страница")} onClick={() => startNew(null)} />
        </div>
        <label className="flex items-center gap-2 h-9 px-3 rounded-xl bg-hover">
          <Icon name="search" className="w-4 h-4 text-faint" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Найти страницу")} aria-label={tr("Поиск по базе знаний")} className="flex-1 bg-transparent outline-none text-[14px]" />
        </label>
      </div>
      <nav className="flex-1 overflow-y-auto px-2 pb-3" aria-label={tr("Страницы")}>
        {!pages ? (
          <div className="py-6 grid place-items-center"><Spinner className="w-5 h-5" /></div>
        ) : filtered ? (
          filtered.length ? (
            <ul>
              {filtered.map((p) => (
                <li key={p.id}>
                  <button type="button" onClick={() => navigate(`/wiki/${p.id}`)} className="w-full flex items-center gap-2 h-9 px-2 rounded-lg hover:bg-hover text-left text-[14px] cursor-pointer">
                    <span>{p.icon || '📄'}</span><span className="truncate">{p.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[13px] text-muted px-2 py-3">{tr("Ничего не нашлось")}</p>
          )
        ) : roots.length ? (
          <ul>
            {roots.map((n) => (
              <TreeNode key={n.id} node={n} depth={0} current={id} open={open} toggle={toggle} onOpen={(nid) => navigate(`/wiki/${nid}`)} />
            ))}
          </ul>
        ) : (
          <p className="text-[13px] text-muted px-2 py-3">{tr("Здесь будут регламенты, инструкции и ответы на частые вопросы.")}</p>
        )}
      </nav>
    </aside>
  )

  let content
  if (mode === 'new') {
    content = <Editor key="new" parentId={newParent} pages={pages || []} onCancel={() => setMode('view')} onSaved={saved} />
  } else if (!id) {
    content = (
      <div className="h-full grid place-items-center">
        <Empty
          icon="book"
          title={tr("База знаний компании")}
          text={tr("Регламенты, инструкции, онбординг новичков — всё в одном месте. Страницы можно вкладывать друг в друга.")}
          action={<Button onClick={() => startNew(null)}><Icon name="plus" className="w-4 h-4" /> {tr("Создать страницу")}</Button>}
        />
      </div>
    )
  } else if (!page) {
    content = <div className="h-full grid place-items-center"><Spinner /></div>
  } else if (mode === 'edit') {
    content = <Editor key={`e${page.id}`} page={page} pages={pages || []} onCancel={() => setMode('view')} onSaved={saved} />
  } else {
    content = (
      <article className="max-w-3xl mx-auto px-4 sm:px-8 py-6">
        <nav className="flex items-center gap-1 text-[13px] text-muted mb-3 flex-wrap" aria-label={tr("Путь")}>
          <button type="button" onClick={() => navigate('/wiki')} className="hover:text-fg cursor-pointer">{tr("База знаний")}</button>
          {crumbs.map((c) => (
            <span key={c.id} className="inline-flex items-center gap-1">
              <Icon name="chevron" className="w-3 h-3" />
              <button type="button" onClick={() => navigate(`/wiki/${c.id}`)} className="hover:text-fg cursor-pointer">{c.title}</button>
            </span>
          ))}
        </nav>
        <header className="flex items-start gap-3">
          <span className="text-4xl leading-none mt-1">{page.icon || '📄'}</span>
          <div className="flex-1 min-w-0">
            <h1 className="font-display font-bold text-[28px] leading-tight break-words">{page.title}</h1>
            <p className="text-[12.5px] text-muted mt-1">
              {tr("Обновил(а)")} {page.updated_by?.display_name || page.created_by?.display_name} {when(page.updated_at)}
              {!page.open_edit && tr(" · правит только автор")}
            </p>
          </div>
        </header>
        <div className="flex flex-wrap gap-1.5 mt-4 mb-2">
          {page.can_edit && <Button variant="soft" className="h-8 px-3 text-[13px]" onClick={() => setMode('edit')}><Icon name="edit" className="w-4 h-4" />{tr("Изменить")}</Button>}
          <Button variant="soft" className="h-8 px-3 text-[13px]" onClick={() => startNew(page.id)}><Icon name="plus" className="w-4 h-4" />{tr("Вложенная страница")}</Button>
          {page.revisions > 0 && <Button variant="soft" className="h-8 px-3 text-[13px]" onClick={() => setHistory(true)}><Icon name="history" className="w-4 h-4" />{tr("История ·")} {page.revisions}</Button>}
          <Button variant="soft" className="h-8 px-3 text-[13px]" onClick={() => navigator.clipboard?.writeText(`${window.location.origin}/wiki/${page.id}`).then(() => toast(tr("Ссылка скопирована")))}><Icon name="link" className="w-4 h-4" />{tr("Ссылка")}</Button>
          {page.can_delete && <Button variant="danger" className="h-8 px-3 text-[13px]" onClick={remove}><Icon name="trash" className="w-4 h-4" />{tr("Удалить")}</Button>}
        </div>
        <div className="mt-4">{page.body.trim() ? <WikiBody text={page.body} /> : <p className="text-muted italic">{tr("Страница пока пустая.")}</p>}</div>
        {page.children.length > 0 && (
          <section className="mt-8 pt-4 border-t border-line">
            <h2 className="text-[13px] font-bold text-muted mb-2">{tr("Вложенные страницы")}</h2>
            <div className="grid sm:grid-cols-2 gap-2">
              {page.children.map((c) => (
                <button key={c.id} type="button" onClick={() => navigate(`/wiki/${c.id}`)} className="flex items-center gap-2.5 p-3 rounded-xl border border-line hover:bg-hover text-left cursor-pointer">
                  <span className="text-xl">{c.icon || '📄'}</span>
                  <span className="font-semibold text-[14px] truncate">{c.title}</span>
                </button>
              ))}
            </div>
          </section>
        )}
        {history && <HistoryModal page={page} onClose={() => setHistory(false)} onRestored={(p) => { setPage(p); loadTree() }} />}
      </article>
    )
  }

  return (
    <div className="flex-1 flex min-w-0 min-h-0 bg-bg">
      {sidebar}
      <main className={`${id || mode === 'new' ? 'flex' : 'hidden md:flex'} flex-1 min-w-0 flex-col min-h-0`}>
        <div className="md:hidden shrink-0 h-12 flex items-center px-1.5 bg-panel border-b border-line safe-top">
          <IconButton icon="back" label={tr("К списку страниц")} onClick={() => { setMode('view'); navigate('/wiki') }} />
          <span className="font-semibold truncate">{mode === 'new' ? tr("Новая страница") : page?.title || tr("База знаний")}</span>
        </div>
        <div className="flex-1 overflow-y-auto">{content}</div>
      </main>
    </div>
  )
}

export default Wiki

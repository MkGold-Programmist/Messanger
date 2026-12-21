import ProfileCover from '../ui/ProfileCover'
import { tr } from '../../lib/i18n.js'
import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { absoluteUrl, api } from '../../lib/api'
import { fileSize, imageToDataUrl, lastSeen, listTime, membersLabel, plural, timeHM, ttlOptions } from '../../lib/format'
import { useApp } from '../../context/AppContext'
import { useChats } from '../../context/ChatsContext'
import { Avatar, Button, Field, IconButton, inputClass, Modal, RoleTag, Toggle } from '../ui/kit'
import Icon from '../ui/Icon'
import UserPicker from './UserPicker'
import BotsModal from './BotsModal'
import { MuteChooser } from './FolderTools'
import { mutedLabel, setMute } from '../../lib/folders'
import { SecretFingerprint, useStartSecretChat } from './SecretChat'

const Row = ({ icon, label, children, onClick }) => {
  const Tag = onClick ? 'button' : 'div'
  return (
    <Tag type={onClick ? 'button' : undefined} onClick={onClick} className={`w-full flex items-center gap-4 px-4 py-3 text-left ${onClick ? 'hover:bg-hover cursor-pointer' : ''}`}>
      <Icon name={icon} className="w-[22px] h-[22px] text-muted shrink-0" />
      <span className="flex-1 min-w-0 text-[15px]">{label}</span>
      {children}
    </Tag>
  )
}

const SLOW_OPTIONS = [
  { value: 0, get label() { return tr('Выключен') } },
  { value: 10, get label() { return tr('10 секунд') } },
  { value: 30, get label() { return tr('30 секунд') } },
  { value: 60, get label() { return tr('1 минута') } },
  { value: 300, get label() { return tr('5 минут') } },
  { value: 900, get label() { return tr('15 минут') } },
  { value: 3600, get label() { return tr('1 час') } },
]

const ChatInfo = ({ chat, details, onClose, onChanged, onJump }) => {
  const { user, toast, isAdmin: isCompanyAdmin } = useApp()
  const { patchChat, removeChat } = useChats()
  const navigate = useNavigate()
  const [tab, setTab] = useState(chat.type === 'group' ? 'members' : 'files')
  const [memberQuery,setMemberQuery]=useState('')
  const [fileQuery,setFileQuery]=useState('')
  const [fileKind,setFileKind]=useState('all')
  const [editOpen, setEditOpen] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const [picked, setPicked] = useState([])
  const [form, setForm] = useState({ title: details.title || '', description: details.description || '', avatar: details.avatar })
  const [memberMenu, setMemberMenu] = useState(null)
  const [botsOpen, setBotsOpen] = useState(false)
  const [muteOpen, setMuteOpen] = useState(false)
  const fileRef = useRef(null)

  const isChannel = chat.type === 'channel'
  const isGroup = chat.type === 'group' || isChannel
  const isSecret = chat.type === 'secret'
  const startSecret = useStartSecretChat()
  const noun = isChannel ? 'канал' : 'группу'
  const isAdmin = !isGroup || ['owner', 'admin'].includes(details.my_role)
  const isOwner = details.my_role === 'owner'

  const run = async (fn) => {
    try {
      const res = await fn()
      if (res && res.id) onChanged(res)
      return res
    } catch (e) {
      toast(e.message, 'error')
    }
  }

  const muteFor = async (seconds) => {
    patchChat(chat.id, { is_muted: seconds !== 0, muted_until: null })
    try {
      const summary = await setMute(chat.id, seconds)
      if (summary?.id) patchChat(chat.id, summary)
    } catch (e) {
      patchChat(chat.id,{is_muted:chat.is_muted,muted_until:chat.muted_until})
      toast(e.message, 'error')
    }
  }
  const setPref = async (patch) => {
    // /prefs отвечает краткой сводкой чата (без участников и файлов) — её кладём только в список чатов,
    // иначе профиль чата потеряет members/files и упадёт.
    patchChat(chat.id, patch)
    try {
      const summary = await api.patch(`/api/chats/${chat.id}/prefs`, patch)
      if (summary?.id) patchChat(chat.id, summary)
    } catch (e) {
      patchChat(chat.id,Object.fromEntries(Object.keys(patch).map(k=>[k,chat[k]])))
      toast(e.message, 'error')
    }
  }

  const leave = async () => {
    const msg = isGroup ? (isOwner && details.members.length === 1 ? `${isChannel ? 'Канал' : 'Группа'} будет удалена. Продолжить?` : isChannel ? 'Отписаться от канала?' : 'Покинуть группу?') : chat.is_saved ? 'Очистить «Избранное»?' : 'Удалить переписку у обоих собеседников?'
    if (!window.confirm(msg)) return
    try {
      if (isGroup) await api.del(`/api/chats/${chat.id}/members/${user.id}`)
      else await api.del(`/api/chats/${chat.id}`)
      if (!chat.is_saved) removeChat(chat.id)
      navigate('/')
    } catch (e) {
      toast(e.message, 'error')
    }
  }

  const deleteGroup = async () => {
    if (!window.confirm(tr("Удалить {value0} и всю переписку для всех участников?", { value0: noun }))) return
    try {
      await api.del(`/api/chats/${chat.id}`)
    } catch (e) {
      toast(e.message, 'error') // не удалилось — остаёмся в чате
      return
    }
    removeChat(chat.id)
    navigate('/')
  }

  const peer = details.peer
  const members=(details.members||[]).filter(m=>[m.display_name,m.username,m.position].filter(Boolean).join(' ').toLocaleLowerCase('ru').includes(memberQuery.trim().toLocaleLowerCase('ru')))
  const files=(details.files||[]).filter(f=>(fileKind==='all'||(fileKind==='media'?/^(image|video)\//.test(f.mime||''):! /^(image|video)\//.test(f.mime||'')))&&[f.name,f.filename,f.mime].filter(Boolean).join(' ').toLocaleLowerCase('ru').includes(fileQuery.trim().toLocaleLowerCase('ru')))

  return (
    <aside className="fixed inset-0 z-40 md:static md:z-auto md:w-[360px] shrink-0 bg-panel md:border-l border-line flex flex-col animate-fade md:animate-none">
      <header className="h-14 sm:h-16 shrink-0 flex items-center gap-2 px-2 border-b border-line safe-top">
        <IconButton icon="x" label={tr("Закрыть")} onClick={onClose} />
        <p className="font-bold flex-1">{isChannel ? tr("Канал") : isGroup ? tr("Группа") : chat.is_saved ? tr("Избранное") : tr("Профиль")}</p>
        {isGroup && isAdmin && (
          <IconButton
            icon="edit"
            label={tr("Изменить")}
            onClick={() => {
              // Берём свежие данные: группу могли переименовать с другого устройства.
              setForm({ title: details.title || '', description: details.description || '', avatar: details.avatar })
              setEditOpen(true)
            }}
          />
        )}
      </header>

      <div className="flex-1 overflow-y-auto">
        <ProfileCover avatar={<Avatar src={details.avatar} name={details.title} id={details.peer?.id || details.id} size={88} saved={chat.is_saved} group={isGroup} online={peer?.online} />}>
          <h2 className="mt-3 text-xl font-extrabold">{details.title}</h2>
          <p className={`text-sm ${peer?.online ? 'text-ok' : 'text-muted'}`}>
            {isChannel ? `${details.members_count} ${plural(details.members_count, 'подписчик', 'подписчика', 'подписчиков')}` : isGroup ? tr("{value0}, {value1} в сети", { value0: membersLabel(details.members_count), value1: details.online_count }) : chat.is_saved ? tr("Только вы видите этот чат") : lastSeen(peer)}
          </p>
        </ProfileCover>

        <div className="border-t border-line py-1">
          {peer && (
            <>
              {peer.status_text && <Row icon="smile" label={<><span className="block">{peer.status_emoji} {peer.status_text}</span><span className="block text-xs text-muted">{tr("статус")}</span></>} />}
              <Row icon="user" label={<><span className="block">@{peer.username}</span><span className="block text-xs text-muted">{tr("логин")}</span></>} />
              {(peer.position || peer.department) && (
                <Row icon="users" label={<><span className="block">{[peer.position, peer.department].filter(Boolean).join(', ')}</span><span className="block text-xs text-muted">{tr("должность")}</span></>} />
              )}
              {peer.bio && <Row icon="info" label={<><span className="block whitespace-pre-wrap">{peer.bio}</span><span className="block text-xs text-muted">{tr("о себе")}</span></>} />}
            </>
          )}
          {isGroup && details.description && <Row icon="info" label={<span className="whitespace-pre-wrap">{details.description}</span>} />}
          {chat.type === 'direct' && peer && !chat.is_saved && (
            <Row icon="lock" label={<span className="text-ok font-semibold">{tr("Начать секретный чат")}</span>} onClick={() => startSecret(peer.id)} />
          )}
          {isGroup && !isChannel && (
            <>
              <Row
                icon="calendar"
                label={<><span className="block">{tr("Назначить встречу")}</span><span className="block text-xs text-muted">{tr("пригласить всех участников")}</span></>}
                onClick={() => navigate(`/calendar?chat=${chat.id}&chatTitle=${encodeURIComponent(chat.title || '')}`)}
              />
              <Row
                icon="tasks"
                label={<><span className="block">{tr("Задачи группы")}</span><span className="block text-xs text-muted">{tr("проект: канбан и сроки")}</span></>}
                onClick={() => navigate(`/tasks?project=${chat.id}&title=${encodeURIComponent(chat.title || '')}`)}
              />
            </>
          )}
        </div>
        {isSecret && <SecretFingerprint secret={chat.secret || details.secret} />}

        <div className="border-t border-line py-1">
          {!chat.is_saved && (
            <>
              <Row icon={chat.is_muted ? 'bellOff' : 'bell'} label={<><span className="block">{tr("Уведомления")}</span>{chat.is_muted && <span className="block text-xs text-muted">{mutedLabel(chat)}</span>}</>}>
                <Toggle
                  checked={!chat.is_muted && !muteOpen}
                  onChange={(v) => {
                    if (v) {
                      setMuteOpen(false)
                      if (chat.is_muted) muteFor(0)
                    } else setMuteOpen(true)
                  }}
                />
              </Row>
              {muteOpen && !chat.is_muted && (
                <MuteChooser
                  onPick={(sec) => {
                    setMuteOpen(false)
                    muteFor(sec)
                  }}
                />
              )}
            </>
          )}
          <Row icon="pin" label={tr("Закрепить в списке")}>
            <Toggle checked={chat.is_pinned} onChange={(v) => setPref({ is_pinned: v })} />
          </Row>
          {!chat.is_saved && (
            <Row icon="archive" label={tr("В архиве")}>
              <Toggle checked={chat.is_archived} onChange={(v) => setPref({ is_archived: v })} />
            </Row>
          )}
          {!chat.is_saved && (
            <Row icon="timer" label={<><span className="block">{tr("Автоудаление сообщений")}</span><span className="block text-xs text-muted">{tr("новые сообщения исчезнут у всех")}</span></>}>
              <select
                value={details.ttl_seconds}
                disabled={!isAdmin}
                onChange={(e) => run(() => api.patch(`/api/chats/${chat.id}`, { ttl_seconds: Number(e.target.value) }))}
                className="h-9 px-2 rounded-lg bg-raised border border-line text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:opacity-60 cursor-pointer"
              >
                {ttlOptions.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </Row>
          )}
          {isGroup && isCompanyAdmin && (
            <Row icon="users" label={<><span className="block">{tr("Для всей компании")}</span><span className="block text-xs text-muted">{tr("каждый новый сотрудник вступает сам")}</span></>}>
              <Toggle checked={!!details.auto_join} onChange={(v) => run(() => api.patch(`/api/chats/${chat.id}`, { auto_join: v }))} />
            </Row>
          )}
          {chat.type === 'group' && isAdmin && (
            <Row icon="timer" label={<><span className="block">{tr("Медленный режим")}</span><span className="block text-xs text-muted">{tr("одно сообщение участника за интервал")}</span></>}>
              <select
                value={details.slow_mode_seconds || 0}
                onChange={(e) => run(() => api.patch(`/api/chats/${chat.id}`, { slow_mode_seconds: Number(e.target.value) }))}
                className="h-9 px-2 rounded-lg bg-raised border border-line text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-accent/40 cursor-pointer"
                aria-label={tr("Медленный режим")}
              >
                {SLOW_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </Row>
          )}
          {isGroup && (isAdmin || isCompanyAdmin) && (
            <Row icon="bot" onClick={() => setBotsOpen(true)} label={<><span className="block">{tr("Боты и вебхуки")}</span><span className="block text-xs text-muted">{tr("уведомления из CI, CRM, мониторинга")}</span></>}>
              <Icon name="chevron" className="w-4 h-4 text-faint" />
            </Row>
          )}
          {chat.type === 'group' && isAdmin && (
            <Row icon="shield" label={<><span className="block">{tr("Пишут только админы")}</span><span className="block text-xs text-muted">{tr("режим объявлений")}</span></>}>
              <Toggle checked={details.only_admins_post} onChange={(v) => run(() => api.patch(`/api/chats/${chat.id}`, { only_admins_post: v }))} />
            </Row>
          )}
          {chat.type === 'group' && isAdmin && (
            <Row icon="hash" label={<><span className="block">{tr("Темы")}</span><span className="block text-xs text-muted">{tr("несколько обсуждений в одной группе, как разделы форума")}</span></>}>
              <Toggle checked={!!details.topics_enabled} onChange={(v) => run(() => api.patch(`/api/chats/${chat.id}`, { topics_enabled: v }))} />
            </Row>
          )}
        </div>

        <div className="border-t border-line">
          <div className="flex px-2 pt-1" role="tablist">
            {isGroup && (
              <button type="button" onClick={() => setTab('members')} className={`flex-1 py-3 text-sm font-bold border-b-2 cursor-pointer ${tab === 'members' ? 'border-accent text-accent-ink' : 'border-transparent text-muted'}`}>
                {tr("Участники")}
              </button>
            )}
            <button type="button" onClick={() => setTab('files')} className={`flex-1 py-3 text-sm font-bold border-b-2 cursor-pointer ${tab === 'files' ? 'border-accent text-accent-ink' : 'border-transparent text-muted'}`}>
              {tr("Файлы ·")} {(details.files || []).length}
            </button>
          </div>

          {tab === 'members' && isGroup ? <div className="px-4 pt-3"><input className={inputClass} value={memberQuery} onChange={e=>setMemberQuery(e.target.value)} placeholder={tr("Найти участника")} aria-label={tr("Поиск участников")}/></div> : <div className="px-4 pt-3 space-y-2"><input className={inputClass} value={fileQuery} onChange={e=>setFileQuery(e.target.value)} placeholder={tr("Найти файл")} aria-label={tr("Поиск файлов")}/><div className="flex gap-2 flex-wrap">{[['all','Все'],['media','Медиа'],['docs','Документы']].map(([id,label])=><button type="button" key={id} aria-pressed={fileKind===id} onClick={()=>setFileKind(id)} className={'px-3 py-1.5 rounded-full border border-line text-xs cursor-pointer '+(fileKind===id?'bg-accent-soft text-accent-ink':'text-muted')}>{label}</button>)}</div></div>}
          {tab === 'members' && isGroup ? (
            <ul className="py-1">
              {isAdmin && (
                <li>
                  <button type="button" onClick={() => { setPicked([]); setAddOpen(true) }} className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-hover text-accent-ink font-semibold cursor-pointer">
                    <span className="w-10 h-10 rounded-full bg-accent-soft grid place-items-center"><Icon name="plus" /></span>
                    {tr("Добавить участников")}
                  </button>
                </li>
              )}
              {!members.length&&<li className="p-4 text-sm text-muted">{tr("Участники не найдены")}</li>}
              {members.map((m) => {
                const canManage = m.id !== user.id && m.chat_role !== 'owner' && (isOwner || (details.my_role === 'admin' && m.chat_role === 'member'))
                return (
                  <li key={m.id} className="relative">
                    <div className="flex items-center gap-3 px-4 py-2 hover:bg-hover">
                      <Avatar src={m.avatar} name={m.display_name} id={m.id} size={40} online={m.online} />
                      <span className="flex-1 min-w-0">
                        <span className="flex items-center gap-2">
                          <span className="font-semibold truncate">{m.id === user.id ? tr("Вы") : m.display_name}</span>
                          <RoleTag role={m.chat_role} />
                        </span>
                        <span className={`block text-[13px] truncate ${m.online ? 'text-ok' : 'text-muted'}`}>
                          {m.away && m.id !== user.id ? <span className="text-muted">{tr("🌙 не работает до")} {timeHM(m.back_at)} · </span> : null}
                          {m.position || lastSeen(m)}
                        </span>
                      </span>
                      {canManage && <IconButton icon="more" label={tr("Действия")} onClick={() => setMemberMenu(memberMenu === m.id ? null : m.id)} className="w-8 h-8" />}
                    </div>
                    {memberMenu === m.id && <div className="fixed inset-0 z-[5]" onClick={() => setMemberMenu(null)} aria-hidden="true" />}
                    {memberMenu === m.id && (
                      <div className="absolute right-4 top-12 z-10 w-56 py-1.5 rounded-xl bg-panel border border-line shadow-[var(--shadow)] animate-pop">
                        {isOwner && (
                          <button
                            type="button"
                            className="w-full px-4 py-2 text-left text-sm font-semibold hover:bg-hover cursor-pointer"
                            onClick={() => { setMemberMenu(null); run(() => api.patch(`/api/chats/${chat.id}/members/${m.id}`, { role: m.chat_role === 'admin' ? 'member' : 'admin' })) }}
                          >
                            {m.chat_role === 'admin' ? tr("Снять права админа") : tr("Назначить админом")}
                          </button>
                        )}
                        <button
                          type="button"
                          className="w-full px-4 py-2 text-left text-sm font-semibold text-danger hover:bg-hover cursor-pointer"
                          onClick={async () => {
                            setMemberMenu(null)
                            await run(() => api.del(`/api/chats/${chat.id}/members/${m.id}`))
                            onChanged(await api.get(`/api/chats/${chat.id}`))
                          }}
                        >
                          {tr("Исключить из группы")}
                        </button>
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          ) : files.length === 0 ? (
            <p className="text-sm text-muted text-center py-8 px-6">{tr("Нет подходящих файлов.")}</p>
          ) : (
            <ul className="py-1">
              {files.map((f) => (
                <li key={f.id + f.message_id} className="flex items-center gap-3 px-4 py-2 hover:bg-hover">
                  {f.mime.startsWith('image/') ? (
                    <img src={absoluteUrl(f.url)} alt="" className="w-11 h-11 rounded-lg object-cover" loading="lazy" />
                  ) : (
                    <span className="w-11 h-11 rounded-lg bg-accent-soft text-accent-ink grid place-items-center"><Icon name="file" /></span>
                  )}
                  <button type="button" className="flex-1 min-w-0 text-left cursor-pointer" onClick={() => onJump(f.message_id)}>
                    <span className="block text-sm font-semibold truncate">{f.name}</span>
                    <span className="block text-xs text-muted">{fileSize(f.size)} · {listTime(f.created_at)}</span>
                  </button>
                  <a href={`${absoluteUrl(f.url)}&download=1`} className="w-9 h-9 grid place-items-center rounded-full text-muted hover:text-fg hover:bg-hover" aria-label={tr("Скачать")}>
                    <Icon name="download" className="w-[18px] h-[18px]" />
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="border-t border-line py-2 mb-6">
          <Row icon={isGroup ? 'door' : 'trash'} label={<span className="text-danger font-semibold">{isChannel ? tr("Отписаться от канала") : isGroup ? tr("Покинуть группу") : chat.is_saved ? tr("Очистить избранное") : tr("Удалить чат")}</span>} onClick={leave} />
          {isGroup && isOwner && <Row icon="trash" label={<span className="text-danger font-semibold">{tr("Удалить")} {noun} {tr("для всех")}</span>} onClick={deleteGroup} />}
        </div>
      </div>

      <Modal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title={tr("Изменить группу")}
        footer={
          <Button
            onClick={async () => {
              const res = await run(() => api.patch(`/api/chats/${chat.id}`, form))
              if (res) setEditOpen(false)
            }}
          >
            {tr("Сохранить")}
          </Button>
        }
      >
        <div className="space-y-4">
          <div className="flex items-center gap-4">
            <button type="button" onClick={() => fileRef.current?.click()} className="cursor-pointer" aria-label={tr("Сменить фото")}>
              <Avatar src={form.avatar} name={form.title} id={details.id} size={72} group />
            </button>
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={async (e) => {
                const f = e.target.files?.[0]
                if (!f) return
                const url = await imageToDataUrl(f)
                setForm((s) => ({ ...s, avatar: url }))
              }} />
            <div className="flex-1">
              <Field label={tr("Название")}>
                <input className={inputClass} value={form.title} onChange={(e) => setForm((s) => ({ ...s, title: e.target.value }))} maxLength={80} />
              </Field>
            </div>
          </div>
          <Field label={tr("Описание")}>
            <textarea className={`${inputClass} h-24 py-2.5 resize-none`} value={form.description} onChange={(e) => setForm((s) => ({ ...s, description: e.target.value }))} maxLength={300} />
          </Field>
          {form.avatar && <Button variant="danger" onClick={() => setForm((s) => ({ ...s, avatar: '' }))}>{tr("Удалить фото")}</Button>}
        </div>
      </Modal>

      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title={tr("Добавить участников")}
        footer={
          <Button
            disabled={!picked.length}
            onClick={async () => {
              const res = await run(() => api.post(`/api/chats/${chat.id}/members`, { user_ids: picked }))
              if (res) setAddOpen(false)
            }}
          >
            {tr("Добавить ·")} {picked.length}
          </Button>
        }
      >
        <UserPicker selected={picked} exclude={details.members.map((m) => m.id)} onToggle={(u) => setPicked((p) => (p.includes(u.id) ? p.filter((x) => x !== u.id) : [...p, u.id]))} />
      </Modal>
      {botsOpen && <BotsModal chat={chat} onClose={() => setBotsOpen(false)} />}
    </aside>
  )
}

export default ChatInfo

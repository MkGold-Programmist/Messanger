import ProfileCover from '../components/ui/ProfileCover'
import { tr } from '../lib/i18n.js'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../lib/api'
import { lastSeen } from '../lib/format'
import { useApp } from '../context/AppContext'
import { useChats } from '../context/ChatsContext'
import { Avatar, Button, Modal, Empty, RoleTag, Spinner, SectionIcon } from '../components/ui/kit'
import Icon from '../components/ui/Icon'
import { celebrationEmoji, celebrationTitle, dayMonth, whenLabel } from '../lib/social'
import HScroll from '../components/ui/HScroll'
import CongratsModal from '../components/social/Congrats'

// Справочник сотрудников компании, сгруппированный по отделам.
const People = () => {
  const { toast } = useApp()
  const { upsertChat } = useChats()
  const navigate = useNavigate()
  const [q, setQ] = useState('')
  const [users, setUsers] = useState(null)
  const [onlyOnline, setOnlyOnline] = useState(false)
  const [celebrations, setCelebrations] = useState([])
  const [person, setPerson] = useState(null)
  const [congrats, setCongrats] = useState(null)

  useEffect(() => {
    api.get('/api/people/celebrations', { days: 7 }).then(setCelebrations).catch(() => {})
  }, [])

  useEffect(() => {
    let alive = true
    const t = setTimeout(() => {
      api.get('/api/users', { q, limit: 200 }).then((list) => alive && setUsers(list)).catch((e) => toast(e.message, 'error'))
    }, 200)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [q, toast])

  const groups = useMemo(() => {
    const map = new Map()
    for (const u of users || []) {
      if (onlyOnline && !u.online) continue
      const key = u.department || 'Без отдела'
      if (!map.has(key)) map.set(key, [])
      map.get(key).push(u)
    }
    return [...map.entries()].sort(([a], [b]) => (a === 'Без отдела') - (b === 'Без отдела') || a.localeCompare(b, 'ru'))
  }, [users, onlyOnline])

  const write = async (u) => {
    try {
      const chat = await api.post('/api/chats/direct', { user_id: u.id })
      upsertChat(chat)
      navigate(`/c/${chat.id}`)
    } catch (e) {
      toast(e.message, 'error')
    }
  }

  const onlineCount = (users || []).filter((u) => u.online).length

  return (
    <div className="flex-1 overflow-y-auto bg-bg">
      <div className="cw-directory max-w-3xl mx-auto px-4 sm:px-6 py-5 sm:py-8 safe-top">
        <div className="flex items-center gap-3">
          <SectionIcon name="users" className="w-12 h-12" />
          <div>
            <h1 className="font-display font-bold text-2xl">{tr("Сотрудники")}</h1>
            <p className="text-sm text-muted mt-1">
              {users ? tr("{value0} коллег, {value1} сейчас в сети", { value0: users.length, value1: onlineCount }) : tr("Загрузка…")}
            </p>
          </div>
        </div>
        <div className="flex gap-2 mt-5 mb-6">
          <div className="relative flex-1">
            <Icon name="search" className="w-[18px] h-[18px] absolute left-3.5 top-1/2 -translate-y-1/2 text-faint" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={tr("Имя, логин, отдел или должность")}
              className="w-full h-11 pl-10 pr-3 rounded-xl bg-panel border border-line outline-none focus:border-accent text-[15px]"
            />
          </div>
          <button
            type="button"
            onClick={() => setOnlyOnline((v) => !v)}
            className={`h-11 px-4 rounded-xl text-sm font-semibold border cursor-pointer transition ${onlyOnline ? 'bg-accent-soft text-accent-ink border-accent/40' : 'bg-panel border-line text-muted hover:text-fg'}`}
          >
            {tr("В сети")}
          </button>
        </div>

        {celebrations.length > 0 && !q && (
          <section className="mb-6">
            <h2 className="text-[13px] font-bold text-muted mb-2 px-1"><Icon name="gift" className="inline w-4 h-4 mr-1 text-accent-ink" /> {tr("Праздники на неделе")}</h2>
            <HScroll innerClassName="gap-2 pb-1">
              {celebrations.map((c) => (
                <div key={`${c.kind}-${c.user.id}`} className={`shrink-0 w-44 rounded-2xl border p-3 flex flex-col items-center text-center gap-1.5 ${c.in_days === 0 ? 'bg-accent-soft border-accent/40' : 'bg-panel border-line'}`}>
                  <span className="relative">
                    <Avatar src={c.user.avatar} name={c.user.display_name} id={c.user.id} size={52} />
                    <span className="absolute -bottom-1 -right-1 text-xl">{celebrationEmoji(c)}</span>
                  </span>
                  <p className="font-semibold text-[14px] truncate w-full">{c.user.display_name}</p>
                  <p className="text-[12px] text-muted leading-tight">{celebrationTitle(c)}<br /><b className={c.in_days === 0 ? 'text-accent-ink' : ''}>{whenLabel(c)}</b></p>
                  {!c.is_me && (
                    <button type="button" onClick={() => setCongrats(c)} className="mt-1 h-8 px-3 rounded-full bg-accent text-accent-fg text-[12.5px] font-bold cursor-pointer hover:brightness-110">
                      {tr("Поздравить")}
                    </button>
                  )}
                </div>
              ))}
            </HScroll>
          </section>
        )}

        {!users ? (
          <div className="py-16 grid place-items-center"><Spinner /></div>
        ) : groups.length === 0 ? (
          <Empty icon="users" title={tr("Никого не нашли")} text={tr("Пригласите коллег: код приглашения есть в разделе «Защита» у администратора.")} />
        ) : (
          groups.map(([dept, list]) => (
            <section key={dept} className="mb-6">
              <h2 className="text-[13px] font-bold text-muted mb-2 px-1">{dept} · {list.length}</h2>
              <ul className="bg-panel rounded-2xl border border-line divide-y divide-line overflow-hidden">
                {list.map((u) => (
                  <li key={u.id} className="cw-person flex items-center gap-3 px-3 py-2.5">
                    <button type="button" className="cw-person-open" aria-label={`${tr("Профиль")} · ${u.display_name}`} onClick={() => setPerson(u)}>
                    <Avatar src={u.avatar} name={u.display_name} id={u.id} size={46} online={u.online} />
                    <div className="flex-1 min-w-0">
                      <p className="flex items-center gap-2">
                        <span className="font-semibold truncate">{u.display_name}</span>
                        <RoleTag role={u.role} />
                        {u.birthday && <span className="text-[12px] text-muted shrink-0" title={tr("День рождения")}>🎂 {dayMonth(u.birthday)}</span>}
                      </p>
                      <p className="text-[13px] text-muted truncate">
                        {u.position ? `${u.position} · ` : ''}
                        <span className={u.online ? 'text-ok' : ''}>{u.status_text ? `${u.status_emoji || ''} ${u.status_text}` : lastSeen(u)}</span>
                      </p>
                    </div>
                    </button>
                    <button
                      type="button"
                      aria-label={`${tr("Написать")} · ${u.display_name}`}
                      onClick={() => write(u)}
                      className="h-9 px-3.5 rounded-full bg-accent-soft text-accent-ink text-sm font-bold hover:bg-accent hover:text-accent-fg transition cursor-pointer flex items-center gap-1.5"
                    >
                      <Icon name="chat" className="w-4 h-4" />
                      <span className="hidden sm:inline">{tr("Написать")}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
      </div>
      {person && (
        <Modal open title={tr("Профиль")} onClose={() => setPerson(null)}
          footer={<Button onClick={() => write(person)}><Icon name="chat" className="size-4" />{tr("Написать")}</Button>}>
          <ProfileCover avatar={<Avatar src={person.avatar} name={person.display_name} id={person.id} size={80} online={person.online} />}>
            <h3>{person.display_name}</h3>
            <p>@{person.username} · {lastSeen(person)}</p>
            {person.status_text && <span className="cw-presence">{person.status_emoji} {person.status_text}</span>}
          </ProfileCover>
          <dl className="cw-facts">
            {[[tr("Должность"), person.position], [tr("Отдел"), person.department], [tr("О себе"), person.bio]]
              .filter(([, value]) => value).map(([label, value]) => (
                <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
              ))}
          </dl>
        </Modal>
      )}
      {congrats && <CongratsModal celebration={congrats} onClose={() => setCongrats(null)} />}
    </div>
  )
}

export default People

import { tr } from '../../lib/i18n.js'
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { lastSeen } from '../../lib/format'
import { Avatar, inputClass, Spinner } from '../ui/kit'
import Icon from '../ui/Icon'

// Выбор сотрудников (для групп и добавления участников).
const UserPicker = ({ selected, onToggle, exclude = [], single = false }) => {
  const [q, setQ] = useState('')
  const [users, setUsers] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let alive = true
    const t = setTimeout(() => {
      setLoading(true)
      api
        .get('/api/users', { q, limit: 100 })
        .then((list) => alive && setUsers(list))
        .catch(() => {})
        .finally(() => alive && setLoading(false))
    }, 200)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [q])

  const visible = users.filter((u) => !exclude.includes(u.id))

  return (
    <div>
      <div className="relative mb-3">
        <Icon name="search" className="w-[18px] h-[18px] absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
        <input className={`${inputClass} pl-10`} placeholder={tr("Имя, логин или отдел")} value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      </div>
      {loading && !users.length ? (
        <div className="py-8 grid place-items-center"><Spinner /></div>
      ) : visible.length === 0 ? (
        <p className="text-sm text-muted text-center py-8">{tr("Никого не нашли")}</p>
      ) : (
        <ul className="-mx-2">
          {visible.map((u) => {
            const isOn = selected.includes(u.id)
            return (
              <li key={u.id}>
                <button
                  type="button"
                  onClick={() => onToggle(u)}
                  className="w-full flex items-center gap-3 px-2 py-2 rounded-xl hover:bg-hover text-left cursor-pointer"
                >
                  <Avatar src={u.avatar} name={u.display_name} id={u.id} size={42} online={u.online} />
                  <span className="flex-1 min-w-0">
                    <span className="block font-semibold truncate">{u.display_name}</span>
                    <span className={`block text-[13px] truncate ${u.online ? 'text-ok' : 'text-muted'}`}>
                      {[u.position, u.department].filter(Boolean).join(', ') || lastSeen(u)}
                    </span>
                  </span>
                  {!single && (
                    <span className={`w-5.5 h-5.5 rounded-full border-2 grid place-items-center transition ${isOn ? 'bg-accent border-accent text-accent-fg' : 'border-line'}`}>
                      {isOn && <Icon name="check" className="w-3.5 h-3.5" strokeWidth={3} />}
                    </span>
                  )}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

export default UserPicker

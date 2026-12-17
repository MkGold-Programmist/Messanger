import { tr } from '../../lib/i18n.js'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { listTime } from '../../lib/format'
import { useApp } from '../../context/AppContext'
import { Button, Spinner } from '../ui/kit'
import Icon from '../ui/Icon'

// «Активные сеансы»: где выполнен вход и возможность завершить любой из них.
const SessionsList = () => {
  const { acceptAuth, toast } = useApp()
  const [items, setItems] = useState(null)

  const load = useCallback(() => api.get('/api/auth/sessions').then(setItems).catch(() => setItems([])), [])
  useEffect(() => {
    load()
  }, [load])

  const end = async (s) => {
    if (!window.confirm(tr("Завершить сеанс «{value0}»? На том устройстве потребуется войти заново.", { value0: s.device }))) return
    try {
      await api.del(`/api/auth/sessions/${s.id}`)
      toast(tr("Сеанс завершён"))
      load()
    } catch (e) {
      toast(e.message, 'error')
    }
  }

  const endOthers = async () => {
    if (!window.confirm(tr("Завершить все сеансы, кроме этого?"))) return
    try {
      acceptAuth(await api.post('/api/auth/logout-all'))
      toast(tr("Остальные сеансы завершены"))
      load()
    } catch (e) {
      toast(e.message, 'error')
    }
  }

  if (!items) return <div className="py-4 grid place-items-center"><Spinner className="w-5 h-5" /></div>
  const others = items.filter((s) => !s.current)
  const icon = (d) => (/iPhone|Android/.test(d) ? 'user' : 'settings')

  return (
    <div>
      <ul className="divide-y divide-line -mx-1">
        {items.map((s) => (
          <li key={s.id} className="flex items-center gap-3 px-1 py-2.5">
            <span className={`w-10 h-10 rounded-xl grid place-items-center shrink-0 ${s.current ? 'bg-accent text-accent-fg' : 'bg-raised text-muted'}`}>
              <Icon name={s.current ? 'shield' : icon(s.device)} className="w-5 h-5" />
            </span>
            <span className="flex-1 min-w-0">
              <span className="block font-semibold truncate">{s.device}</span>
              <span className="block text-[13px] text-muted truncate">
                {s.current ? tr("Это устройство") : tr("Активность: {value0}", { value0: listTime(s.last_used_at) })}
                {s.ip ? ` · ${s.ip}` : ''}
              </span>
            </span>
            {!s.current && (
              <Button variant="danger" className="h-8 px-3 text-[13px]" onClick={() => end(s)}>
                {tr("Завершить")}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {others.length > 0 && (
        <Button variant="soft" className="mt-3 w-full" onClick={endOthers}>
          <Icon name="logout" className="w-4 h-4" /> {tr("Завершить все другие сеансы")}
        </Button>
      )}
    </div>
  )
}

export default SessionsList

import { tr } from '../../lib/i18n.js'
import { useLocation, useNavigate } from 'react-router-dom'
import { navigateSmooth, prefetchRoute } from '../../lib/nav'
import { useWorkCounters } from '../../lib/work'
import { Segmented } from './ui'

// Раздел «Работа»: одна точка входа для дел на сегодня, задач и сделок.
const WORK_TABS = [
  { id: '/work', get label() { return tr('Сегодня') }, icon: 'sunrise' },
  { id: '/tasks', get label() { return tr('Задачи') }, icon: 'tasks' },
  { id: '/crm', get label() { return tr('Сделки и клиенты') }, icon: 'funnel' },
]

const workTabOf = (path) => (path.startsWith('/tasks') ? '/tasks' : path.startsWith('/crm') ? '/crm' : '/work')

export default function WorkTabs() {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const c = useWorkCounters()
  const pacts = c.commitments || { overdue: 0, soon: 0 }
  const counts = {
    '/work': { count: pacts.overdue + pacts.soon, alert: pacts.overdue > 0 },
    '/tasks': { count: c.tasks.new + c.tasks.overdue + c.tasks.review, alert: c.tasks.overdue > 0 },
  }
  return (
    <Segmented
      value={workTabOf(pathname)}
      onChange={(to) => { prefetchRoute(to); navigateSmooth(navigate, to) }}
      items={WORK_TABS.map((t) => ({ ...t, ...counts[t.id] }))}
    />
  )
}

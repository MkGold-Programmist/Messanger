import { tr } from '../../lib/i18n.js'
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { Spinner } from '../ui/kit'
import { plural } from '../../lib/format'
import Icon from '../ui/Icon'

// «Скорость приложения»: как интерфейс работает у сотрудников на самом деле
// (замеры web-vitals с их телефонов и компьютеров, 75-й перцентиль — как у Google).
const METRICS = [
  ['MENU', 'Открытие меню сообщения', 'от нажатия до показа'],
  ['INP', 'Отклик на нажатия', 'самое медленное нажатие за визит'],
  ['CHAT', 'Открытие чата', 'до первого кадра с сообщениями'],
  ['LCP', 'Загрузка экрана', 'когда показался главный контент'],
  ['CLS', 'Стабильность вёрстки', 'насколько «прыгает» страница'],
  ['TTFB', 'Ответ сервера', 'первый байт страницы'],
]
const DEVICES = [
  ['phone', 'Телефоны', 'mobile'],
  ['desktop', 'Компьютеры', 'monitor'],
]
const RATING = {
  good: ['Хорошо', 'text-ok bg-ok/12'],
  needs: ['Терпимо', 'text-amber-600 dark:text-amber-400 bg-amber-500/12'],
  poor: ['Медленно', 'text-danger bg-danger/12'],
}

const fmt = (metric, v) => (metric === 'CLS' ? v.toFixed(2) : v >= 1000 ? `${(v / 1000).toFixed(1)} с` : `${Math.round(v)} мс`)

const Cell = ({ m }) => {
  if (!m) return <div className="text-[13px] text-faint py-1">{tr("нет данных")}</div>
  const [label, cls] = RATING[m.rating]
  return (
    <div>
      <div className="flex items-baseline gap-2">
        <span className="text-lg font-extrabold tabular-nums">{fmt(m.metric, m.p75)}</span>
        <span className={`px-1.5 py-0.5 rounded-md text-[11px] font-bold ${cls}`}>{label}</span>
      </div>
      <div className="mt-1.5 h-1.5 rounded-full bg-hover overflow-hidden" title={tr("{value0}% замеров — хорошо", { value0: Math.round(m.good_share * 100) })}>
        <div className="h-full rounded-full bg-ok" style={{ width: `${Math.round(m.good_share * 100)}%` }} />
      </div>
      <p className="text-[11px] text-faint mt-0.5 tabular-nums">{Math.round(m.good_share * 100)}{tr("% хорошо ·")} {m.count} {plural(m.count, 'замер', 'замера', 'замеров')}</p>
    </div>
  )
}

const AppSpeed = () => {
  const [days, setDays] = useState(7)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    api
      .get('/api/admin/vitals', { days })
      .then((d) => alive && (setData(d), setError('')))
      .catch((e) => alive && setError(e.message))
    return () => {
      alive = false
    }
  }, [days])

  const get = (metric, device) => data?.metrics.find((m) => m.metric === metric && m.device === device)

  return (
    <section className="bg-panel border border-line rounded-2xl p-5 mb-6" aria-labelledby="speed-title">
      <div className="flex items-center gap-3 mb-1 flex-wrap">
        <h2 id="speed-title" className="font-bold flex-1 flex items-center gap-2">
          <Icon name="bolt" className="w-5 h-5 text-accent-ink" /> {tr("Скорость приложения")}
        </h2>
        <div className="flex gap-1 p-0.5 rounded-xl bg-hover" role="group" aria-label={tr("Период")}>
          {[1, 7, 30].map((d) => (
            <button key={d} type="button" onClick={() => setDays(d)} aria-pressed={days === d} className={`h-8 px-3 rounded-lg text-[13px] font-semibold cursor-pointer ${days === d ? 'bg-panel shadow-sm' : 'text-muted'}`}>
              {d === 1 ? tr('Сутки') : tr("{value0} дней", { value0: d })}
            </button>
          ))}
        </div>
      </div>
      <p className="text-sm text-muted mb-4">{tr("Замеры с устройств сотрудников (без имён), 75-й перцентиль: у трёх из четырёх — так или быстрее.")}</p>
      {error ? (
        <p className="text-sm text-danger">{error}</p>
      ) : !data ? (
        <div className="py-8 grid place-items-center"><Spinner /></div>
      ) : !data.total ? (
        <p className="text-sm text-muted py-4">{tr("Пока нет замеров — они появятся, как только сотрудники поработают в приложении.")}</p>
      ) : (
        <>
          <div className="overflow-x-auto -mx-1 px-1">
            <table className="w-full min-w-[520px] text-left">
              <thead>
                <tr className="text-[12px] text-muted">
                  <th className="font-semibold pb-2 pr-4">{tr("Показатель")}</th>
                  {DEVICES.map(([id, label, icon]) => (
                    <th key={id} className="font-semibold pb-2 pr-4">
                      <span className="inline-flex items-center gap-1.5"><Icon name={icon} className="w-4 h-4" />{label}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {METRICS.map(([id, title, hint]) => (
                  <tr key={id}>
                    <td className="py-3 pr-4 align-top">
                      <p className="font-semibold text-[14px]">{title}</p>
                      <p className="text-[12px] text-faint">{hint}</p>
                    </td>
                    {DEVICES.map(([dev]) => (
                      <td key={dev} className="py-3 pr-4 align-top w-[34%]"><Cell m={get(id, dev)} /></td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data.slow_targets.length > 0 && (
            <div className="mt-5">
              <h3 className="font-bold text-[14px] mb-2">{tr("Где нажатия тормозят чаще всего")}</h3>
              <ul className="space-y-1.5">
                {data.slow_targets.map((t) => (
                  <li key={t.target} className="flex items-center gap-3 text-[13px]">
                    <code className="flex-1 min-w-0 truncate px-2 py-1 rounded-lg bg-hover font-mono text-[12px]" title={t.target}>{t.target}</code>
                    <span className="tabular-nums text-muted shrink-0">{t.count}×</span>
                    <span className="tabular-nums font-bold shrink-0 w-16 text-right">{fmt('INP', t.p75)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  )
}

export default AppSpeed

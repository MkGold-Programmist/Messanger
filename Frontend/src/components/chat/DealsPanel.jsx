import { tr } from '../../lib/i18n.js'
import TabArt from '../ui/TabArt'
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { deadlineLabel } from '../../lib/format'
import { Avatar, Empty, Spinner } from '../ui/kit'

const KIND = { approve: 'согласовать', ack: 'ознакомиться', task: 'поручение' }
const STATUS = {
  pending: ['ждём', 'bg-hover text-muted'],
  approved: ['согласовано', 'bg-ok/15 text-ok'],
  rejected: ['отклонено', 'bg-danger/15 text-danger'],
  done: ['готово', 'bg-ok/15 text-ok'],
}

const Row = ({ m, outgoing, onOpen }) => {
  const r = m.request
  const who = outgoing ? (r.kind === 'task' ? r.assignee : null) : m.sender
  const [label, cls] = outgoing ? STATUS[r.status] || STATUS.pending : [KIND[r.kind], r.overdue ? 'bg-danger text-white' : 'bg-accent-soft text-accent-ink']
  return (
    <button type="button" onClick={() => onOpen(m.chat_id, m.id)} className="w-full flex items-start gap-3 px-2.5 py-2.5 rounded-xl hover:bg-hover text-left cursor-pointer">
      <Avatar src={who?.avatar || m.chat_avatar} name={who?.display_name || m.chat_title} id={who?.id || m.chat_id} size={44} group={!who && m.chat_type !== 'direct'} />
      <span className="flex-1 min-w-0">
        <span className="flex items-center gap-2">
          <span className="font-semibold truncate flex-1">{who?.display_name || m.chat_title}</span>
          <span className={`text-[11px] font-bold rounded-full px-2 py-0.5 shrink-0 ${cls}`}>{label}</span>
        </span>
        <span className="block text-[14px] truncate mt-0.5">{m.text || m.file?.name}</span>
        <span className={`block text-[12px] mt-0.5 ${r.overdue ? 'text-danger font-semibold' : 'text-muted'}`}>
          {m.chat_type !== 'direct' ? `${m.chat_title} · ` : ''}
          {outgoing && r.kind !== 'task' ? tr("{value0} из {value1} · ", { value0: r.decisions.length, value1: r.required }) : ''}
          {r.deadline ? (r.overdue ? tr("срок истёк") : deadlineLabel(r.deadline)) : tr('без срока')}
        </span>
      </span>
    </button>
  )
}

// «Дела»: визы и поручения, которые ждут меня, и те, что отправил я.
const DealsPanel = ({ pending, onOpen }) => {
  const [tab, setTab] = useState('in')
  const [outgoing, setOutgoing] = useState(null)

  useEffect(() => {
    if (tab !== 'out') return
    let alive = true
    api.get('/api/requests/outgoing').then((l) => alive && setOutgoing(l)).catch(() => alive && setOutgoing([]))
    return () => { alive = false }
  }, [tab])

  const list = tab === 'in' ? pending : outgoing
  return (
    <div className="pt-1">
      <div className="grid grid-cols-2 gap-1 p-1 mx-1.5 mb-2 rounded-xl bg-raised">
        {[['in', `Ждут меня${pending.length ? ` · ${pending.length}` : ''}`], ['out', 'Я отправил']].map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`inline-flex items-center justify-center gap-1.5 h-8 rounded-lg text-[13px] font-semibold cursor-pointer transition ${tab === id ? 'bg-panel shadow-[var(--bubble-shadow)]' : 'text-muted'}`}
          >
            <TabArt name={id === 'in' ? 'stamp' : 'send'} className="size-5" /> {label}
          </button>
        ))}
      </div>
      {!list ? (
        <div className="py-10 grid place-items-center"><Spinner /></div>
      ) : list.length === 0 ? (
        tab === 'in' ? (
          <Empty icon="stamp" title={tr("Всё сделано")} text={tr("Когда коллеги попросят согласовать документ, ознакомиться с приказом или выполнить поручение, запрос появится здесь.")} />
        ) : (
          <Empty icon="check" title={tr("Вы ещё ничего не отправляли")} text={tr("Нажмите «+» в чате и выберите визу или поручение — здесь будет видно, кто уже отметился.")} />
        )
      ) : (
        list.map((m) => <Row key={m.id} m={m} outgoing={tab === 'out'} onOpen={onOpen} />)
      )}
    </div>
  )
}

export default DealsPanel

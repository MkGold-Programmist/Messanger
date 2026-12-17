import { getLocale, tr } from '../../lib/i18n.js'
import { useState, useEffect } from 'react'
import { pollCsv } from '../../lib/pollExport'
import { Avatar } from '../ui/kit'
import Icon from '../ui/Icon'

// Опрос: до голосования — варианты для выбора, после — полосы с процентами.
const PollCard = ({ poll, question, mine, onVote, onClose }) => {
  const [picked, setPicked] = useState([])
  const [busy, setBusy] = useState(false)
  const [expired,setExpired]=useState(false)
  useEffect(()=>{if(!poll.closes_at)return;const tick=()=>setExpired(Date.parse(poll.closes_at)<=Date.now());tick();const id=setInterval(tick,1000);return()=>clearInterval(id)},[poll.closes_at])
  const closed=poll.closed||expired
  const voted = poll.my_votes.length > 0
  // Автор видит результаты сразу — он задал вопрос, а не отвечает на него.
  const showResults = voted || closed || mine || poll.can_close
  const max = Math.max(1, ...poll.options.map((o) => o.count))

  const vote = async (options) => {
    setBusy(true)
    try {
      await onVote(options)
      setPicked([])
    } finally {
      setBusy(false)
    }
  }

  const choose = (i) => {
    if (showResults || busy) return
    if (poll.multiple) setPicked((p) => (p.includes(i) ? p.filter((x) => x !== i) : [...p, i]))
    else vote([i])
  }

  return (
    <div className="min-w-[250px]">
      <p className="font-semibold text-[15px] leading-snug">{question}</p>
      <p className={`text-[12.5px] mt-0.5 mb-2 ${mine ? 'opacity-75' : 'text-muted'}`}>
        {closed ? tr("Опрос завершён") : poll.anonymous ? tr("Анонимный опрос") : tr("Открытый опрос")}
        {poll.multiple ? tr(" · несколько ответов") : ''}
      </p>
      {poll.closes_at && <p className="text-xs mb-2 opacity-80">{tr("До")} {new Date(poll.closes_at).toLocaleString(getLocale())}</p>}
      <ul className="space-y-1.5">
        {poll.options.map((o, i) => {
          const pct = poll.total_voters ? Math.round((o.count / poll.total_voters) * 100) : 0
          const isMine = poll.my_votes.includes(i)
          const isLeader = showResults && o.count === max && o.count > 0
          return (
            <li key={i}>
              <button
                type="button"
                disabled={showResults || busy}
                onClick={() => choose(i)}
                className={`relative w-full text-left rounded-xl overflow-hidden px-3 py-2 text-[14px] transition ${
                  showResults ? 'cursor-default' : 'cursor-pointer hover:brightness-95'
                } ${mine ? 'bg-black/15' : 'bg-raised border border-line'}`}
              >
                {showResults && (
                  <span
                    className={`absolute inset-y-0 left-0 transition-[width] duration-500 ${isLeader ? (mine ? 'bg-white/35' : 'bg-accent/25') : mine ? 'bg-white/15' : 'bg-accent/10'}`}
                    style={{ width: `${pct}%` }}
                  />
                )}
                <span className="relative flex items-center gap-2">
                  {!showResults && (
                    <span className={`w-[18px] h-[18px] shrink-0 grid place-items-center border-2 ${poll.multiple ? 'rounded-md' : 'rounded-full'} ${picked.includes(i) ? (mine ? 'bg-white border-white text-accent' : 'bg-accent border-accent text-accent-fg') : mine ? 'border-white/60' : 'border-faint'}`}>
                      {picked.includes(i) && <Icon name="check" className="w-3 h-3" strokeWidth={3} />}
                    </span>
                  )}
                  <span className={`flex-1 ${isLeader ? 'font-semibold' : ''}`}>{o.text}</span>
                  {isMine && <Icon name="check" className="w-4 h-4" strokeWidth={2.6} />}
                  {showResults && <span className="tabular-nums font-semibold text-[13px]">{pct}%</span>}
                </span>
                {showResults && !poll.anonymous && o.voters.length > 0 && (
                  <span className="relative flex -space-x-1.5 mt-1.5">
                    {o.voters.slice(0, 6).map((v) => (
                      <Avatar key={v.id} src={v.avatar} name={v.display_name} id={v.id} size={18} className="ring-2 ring-[var(--panel)] rounded-full" />
                    ))}
                    {o.voters.length > 6 && <span className="text-[11px] pl-2.5 opacity-75">+{o.voters.length - 6}</span>}
                  </span>
                )}
              </button>
            </li>
          )
        })}
      </ul>
      <div className={`flex items-center gap-2 mt-2 text-[12.5px] ${mine ? 'opacity-85' : 'text-muted'}`}>
        <span className="flex-1">
          {poll.total_voters ? tr("Проголосовали: {value0}", { value0: poll.total_voters }) : tr("Пока никто не проголосовал")}
        </span>
        {showResults && <button type="button" className="font-semibold hover:underline cursor-pointer" onClick={()=>{const url=URL.createObjectURL(new Blob([pollCsv(question,poll)],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='compwork-poll.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}}>CSV</button>}
        {poll.multiple && !showResults && picked.length > 0 && (
          <button type="button" disabled={busy} onClick={() => vote(picked)} className={`h-7 px-3 rounded-full font-semibold cursor-pointer ${mine ? 'bg-white text-accent' : 'bg-accent text-accent-fg'}`}>
            {tr("Голосовать")}
          </button>
        )}
        {voted && !closed && (
          <button type="button" disabled={busy} onClick={() => vote([])} className="font-semibold hover:underline cursor-pointer">
            {tr("Отменить голос")}
          </button>
        )}
        {poll.can_close && !closed && (
          <button type="button" onClick={onClose} className="font-semibold hover:underline cursor-pointer">
            {tr("Завершить")}
          </button>
        )}
      </div>
    </div>
  )
}

export default PollCard

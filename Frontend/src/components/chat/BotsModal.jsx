import { tr } from '../../lib/i18n.js'
import { useEffect, useState } from 'react'
import { absoluteUrl, api } from '../../lib/api'
import { dayLabel, timeHM } from '../../lib/format'
import { useApp } from '../../context/AppContext'
import { Button, Field, IconButton, inputClass, Modal, Spinner, Toggle } from '../ui/kit'
import Icon from '../ui/Icon'

const fullUrl = (path) => new URL(absoluteUrl(path), window.location.origin).href

const Copy = ({ value, label }) => {
  const { toast } = useApp()
  const copy = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable')
      await navigator.clipboard.writeText(value)
      toast(tr("Скопировано"))
    } catch {
      toast(tr("Не удалось скопировать. Выделите и сохраните значение вручную."), 'error')
    }
  }
  return (
    <div className="flex items-center gap-1.5">
      <code className="flex-1 min-w-0 truncate px-2.5 py-2 rounded-lg bg-hover text-[12.5px] font-mono" title={value}>{value}</code>
      <IconButton icon="copy" label={tr('Скопировать: {label}', { label })} onClick={copy} size="w-4 h-4" />
    </div>
  )
}

// Только что созданный бот: токен показывается один раз.
const Secrets = ({ bot, onClose }) => {
  const url = fullUrl(bot.hook_path)
  return (
    <div className="rounded-xl border border-accent/40 bg-accent-soft/40 p-3 space-y-2.5">
      <p className="text-[13.5px] font-semibold flex items-center gap-1.5"><Icon name="key" className="w-4 h-4" /> {tr("Сохраните сейчас — адрес больше не будет показан полностью")}</p>
      <div>
        <p className="text-[12px] font-semibold text-muted mb-1">{tr("Входящий вебхук (POST, JSON")} {'{"text": "…"}'})</p>
        <Copy value={url} label={tr("адрес вебхука")} />
      </div>
      <details className="text-[12.5px]">
        <summary className="cursor-pointer font-semibold text-accent-ink">{tr("Подключить GitHub")}</summary>
        <p className="my-2">{tr("В настройках репозитория GitHub откройте Webhooks → Add webhook. Выберите Content type: application/json и события Pull requests, Workflow runs, Releases. Оставьте проверку SSL включённой.")}</p>
        <p>Payload URL</p><Copy value={url + '/github'} label="GitHub Payload URL"/>
        <p className="mt-2">{tr("Secret — сохраните сейчас, он больше не будет показан")}</p><Copy value={bot.secret} label="GitHub Secret"/>
      </details>
      {bot.outgoing_url && (
        <div>
          <p className="text-[12px] font-semibold text-muted mb-1">{tr("Секрет подписи исходящих (заголовок X-Bastion-Signature, HMAC-SHA256)")}</p>
          <Copy value={bot.secret} label={tr("секрет")} />
        </div>
      )}
      <details className="text-[12.5px]">
        <summary className="cursor-pointer font-semibold text-accent-ink">{tr("Пример")}</summary>
        <pre className="mt-1.5 p-2.5 rounded-lg bg-hover font-mono text-[11.5px] whitespace-pre-wrap break-all">{tr("curl -X POST '{value0}' \\\n  -H 'Content-Type: application/json' \\\n  -d '{\"text\": \"Сборка #128 прошла ✅\"}'", { value0: url })}</pre>
      </details>
      <div className="flex justify-end"><Button variant="soft" className="h-8 px-3 text-[13px]" onClick={onClose}>{tr("Готово")}</Button></div>
    </div>
  )
}

const BotsModal = ({ chat, onClose }) => {
  const { toast } = useApp()
  const [list, setList] = useState(null)
  const [form, setForm] = useState(null)
  const [fresh, setFresh] = useState(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api.get(`/api/chats/${chat.id}/bots`).then(setList).catch((e) => { toast(e.message, 'error'); setList([]) })
  }, [chat.id, toast])

  const create = async () => {
    setBusy(true)
    try {
      const b = await api.post(`/api/chats/${chat.id}/bots`, { name: form.name.trim(), outgoing_url: form.url.trim() || null })
      setList((l) => [...l, b])
      setFresh(b)
      setForm(null)
    } catch (e) {
      toast(e.message, 'error')
    } finally {
      setBusy(false)
    }
  }
  const patch = async (b, body) => {
    try {
      const u = await api.patch(`/api/bots/${b.id}`, body)
      setList((l) => l.map((x) => (x.id === u.id ? u : x)))
    } catch (e) {
      toast(e.message, 'error')
    }
  }
  const rotate = async (b) => {
    if (!window.confirm(tr("Старый адрес вебхука перестанет работать. Выпустить новый?"))) return
    try {
      const u = await api.post(`/api/bots/${b.id}/rotate`)
      setList((l) => l.map((x) => (x.id === u.id ? u : x)))
      setFresh(u)
    } catch (e) {
      toast(e.message, 'error')
    }
  }
  const remove = async (b) => {
    if (!window.confirm(tr('Удалить бота «{name}»?', { name: b.name }))) return
    try {
      await api.del(`/api/bots/${b.id}`)
      setList((l) => l.filter((x) => x.id !== b.id))
      if (fresh?.id === b.id) setFresh(null)
    } catch (e) {
      toast(e.message, 'error')
    }
  }

  return (
    <Modal open onClose={onClose} title={tr("Боты и вебхуки")} wide>
      <p className="text-[13.5px] text-muted mb-3">
        {tr("Входящий вебхук — CI, мониторинг или CRM публикуют сообщения в «")}{chat.title}{tr("». Исходящий — новые сообщения группы уходят на ваш сервер, а его ответ бот публикует в чат.")}
      </p>
      {fresh && <div className="mb-3"><Secrets bot={fresh} onClose={() => setFresh(null)} /></div>}
      {!list ? (
        <div className="py-6 grid place-items-center"><Spinner /></div>
      ) : (
        <ul className="space-y-2 mb-3">
          {list.map((b) => (
            <li key={b.id} className={`rounded-xl border border-line p-3 ${b.active ? '' : 'opacity-60'}`}>
              <div className="flex items-center gap-2">
                <span className="w-9 h-9 rounded-full bg-accent-soft text-accent-ink grid place-items-center"><Icon name="bot" className="w-5 h-5" /></span>
                <span className="flex-1 min-w-0">
                  <span className="block font-semibold truncate">{b.name}</span>
                  <span className="block text-[12px] text-muted truncate">
                    {tr("вебхук …")}{b.token_hint}{b.outgoing_url ? ' · ' + tr('исходящий: {host}', { host: new URL(b.outgoing_url).host }) : ''}
                    {b.last_used_at ? ` · ${dayLabel(b.last_used_at).toLowerCase()}, ${timeHM(b.last_used_at)}` : ' · ' + tr('ещё не использовался')}
                  </span>
                </span>
                <Toggle checked={b.active} onChange={(v) => patch(b, { active: v })} />
              </div>
              {b.last_error && <p className="mt-2 text-[12.5px] text-danger flex items-center gap-1"><Icon name="info" className="w-3.5 h-3.5" /> {tr("Последняя ошибка:")} {b.last_error}</p>}
              <div className="flex flex-wrap gap-1.5 mt-2">
                <Button variant="soft" className="h-8 px-3 text-[12.5px]" onClick={() => rotate(b)}><Icon name="refresh" className="w-3.5 h-3.5" /> {tr("Новый адрес")}</Button>
                <Button
                  variant="soft"
                  className="h-8 px-3 text-[12.5px]"
                  onClick={() => {
                    const url = window.prompt(tr('Адрес исходящего вебхука (https://…). Пусто — выключить.'), b.outgoing_url || '')
                    if (url !== null) patch(b, { outgoing_url: url.trim() || null })
                  }}
                >
                  <Icon name="send" className="w-3.5 h-3.5" /> {tr("Исходящий")}
                </Button>
                <Button variant="danger" className="h-8 px-3 text-[12.5px] ml-auto" onClick={() => remove(b)}><Icon name="trash" className="w-3.5 h-3.5" /> {tr("Удалить")}</Button>
              </div>
            </li>
          ))}
          {!list.length && !form && <li className="text-[13.5px] text-faint text-center py-3">{tr("Ботов пока нет")}</li>}
        </ul>
      )}
      {form ? (
        <div className="rounded-xl bg-hover/60 p-3 space-y-3">
          <Field label={tr("Имя бота")}><input className={inputClass} value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} maxLength={64} placeholder="GitLab CI" autoFocus /></Field>
          <Field label={tr("Исходящий вебхук (необязательно)")} hint={tr("Только https и публичные адреса. Запросы подписываются HMAC-SHA256.")}>
            <input className={inputClass} value={form.url} onChange={(e) => setForm((f) => ({ ...f, url: e.target.value }))} placeholder="https://example.com/bastion-hook" inputMode="url" />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setForm(null)}>{tr("Отмена")}</Button>
            <Button loading={busy} disabled={!form.name.trim()} onClick={create}>{tr("Создать")}</Button>
          </div>
        </div>
      ) : (
        <Button variant="soft" onClick={() => setForm({ name: '', url: '' })}><Icon name="plus" className="w-4 h-4" /> {tr("Добавить бота")}</Button>
      )}
    </Modal>
  )
}

export default BotsModal

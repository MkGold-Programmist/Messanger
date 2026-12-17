import { tr } from '../../lib/i18n.js'
import { useEffect, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { uploadFile } from '../../lib/files'
import { loadStickers } from '../../lib/stickers'
import { useApp } from '../../context/AppContext'
import { Button, IconButton, inputClass, Spinner, Toggle } from '../ui/kit'
import Icon from '../ui/Icon'
import { StickerView } from '../chat/Sticker'

const Row = ({ title, text, children }) => (
  <div className="flex items-start gap-4 py-3.5">
    <div className="flex-1">
      <p className="font-semibold">{title}</p>
      <div className="text-sm text-muted mt-0.5">{text}</div>
    </div>
    {children}
  </div>
)

// Ключ хранится на сервере в зашифрованном виде; в ответах — только признак «задан».
const KeyField = ({ label, isSet, placeholder, onSave, help }) => {
  const [value, setValue] = useState('')
  const [editing, setEditing] = useState(false)
  if (isSet && !editing)
    return (
      <div className="flex items-center gap-2 mt-2">
        <span className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-ok/12 text-ok text-[13px] font-semibold"><Icon name="key" className="w-3.5 h-3.5" />{label} {tr("задан")}</span>
        <button type="button" onClick={() => setEditing(true)} className="text-[13px] font-semibold text-accent-ink cursor-pointer hover:underline">{tr("Заменить")}</button>
        <button type="button" onClick={() => window.confirm(tr("Удалить {value0}?", { value0: label.toLowerCase() })) && onSave('')} className="text-[13px] font-semibold text-danger cursor-pointer hover:underline">{tr("Удалить")}</button>
      </div>
    )
  return (
    <div className="mt-2">
      <div className="flex gap-2">
        <input type="password" autoComplete="off" className={`${inputClass} !h-9 text-[14px]`} value={value} onChange={(e) => setValue(e.target.value)} placeholder={placeholder} aria-label={label} />
        <Button variant="soft" className="h-9" disabled={value.trim().length < 8} onClick={async () => { if (await onSave(value.trim())) { setValue(''); setEditing(false) } }}>{tr("Сохранить")}</Button>
        {isSet && <Button variant="ghost" className="h-9" onClick={() => setEditing(false)}>{tr("Отмена")}</Button>}
      </div>
      {help && <p className="text-[12px] text-faint mt-1">{help}</p>}
    </div>
  )
}

const TIMEZONES = ['Europe/Kaliningrad', 'Europe/Moscow', 'Europe/Samara', 'Asia/Yekaterinburg', 'Asia/Omsk', 'Asia/Novosibirsk', 'Asia/Krasnoyarsk', 'Asia/Irkutsk', 'Asia/Yakutsk', 'Asia/Vladivostok', 'Asia/Magadan', 'Asia/Kamchatka', 'Asia/Almaty', 'Asia/Tashkent', 'Europe/Minsk', 'Europe/Kyiv', 'UTC']

// Тихие часы компании: ночью и (по желанию) в выходные push приходят только «Срочно» и личным упоминаниям.
const QuietHours = ({ updateWs }) => {
  const { workspace } = useApp()
  const q = workspace?.quiet || { enabled: false, start: '22:00', end: '08:00', weekends: false, tz: 'Europe/Moscow' }
  const zones = TIMEZONES.includes(q.tz) ? TIMEZONES : [q.tz, ...TIMEZONES]
  const time = 'h-9 px-2.5 rounded-lg bg-raised border border-line text-[14px] tabular-nums outline-none focus:border-accent'
  return (
    <Row
      title={tr("🌙 Тихие часы для всей команды")}
      text={
        <>
          {tr("В это время уведомления приходят только с пометкой «Срочно», личным @упоминаниям и исполнителю поручения. Сообщения доставляются как обычно — просто без звонка в телефоне.")}
          {q.enabled && (
            <div className="mt-2.5 flex flex-wrap items-center gap-2 text-fg">
              <label className="inline-flex items-center gap-1.5">{tr("с")} <input type="time" className={time} value={q.start} onChange={(e) => e.target.value && updateWs({ quiet_start: e.target.value })} aria-label={tr("Начало тихих часов")} /></label>
              <label className="inline-flex items-center gap-1.5">{tr("до")} <input type="time" className={time} value={q.end} onChange={(e) => e.target.value && updateWs({ quiet_end: e.target.value })} aria-label={tr("Конец тихих часов")} /></label>
              <select className={`${time} max-w-[190px]`} value={q.tz} onChange={(e) => updateWs({ quiet_tz: e.target.value })} aria-label={tr("Часовой пояс")}>
                {zones.map((z) => <option key={z} value={z}>{z.replace('_', ' ')}</option>)}
              </select>
              <label className="inline-flex items-center gap-2 text-[13.5px]">
                <Toggle checked={q.weekends} onChange={(v) => updateWs({ quiet_weekends: v })} /> {tr("и все выходные")}
              </label>
            </div>
          )}
        </>
      }
    >
      <Toggle checked={q.enabled} onChange={(v) => updateWs({ quiet_enabled: v })} />
    </Row>
  )
}

export const AssistantSettings = ({ updateWs }) => {
  const { workspace } = useApp()
  const saveKey = (field, label) => (v) => updateWs({ [field]: v }, v ? `${label} сохранён` : `${label} удалён`)
  return (
    <section className="bg-panel border border-line rounded-2xl px-5 py-2 divide-y divide-line">
      <Row
        title={tr("✨ ИИ-помощник (Claude)")}
        text={
          <>
            {tr("Пересказ чата, задачи из переписки, перевод и черновик ответа. Секретные чаты и конфиденциальные сообщения не передаются. В журнале фиксируется только факт обращения.")}
            <KeyField
              label={tr("Ключ Anthropic API")}
              isSet={workspace?.ai_key_set}
              placeholder="sk-ant-…"
              onSave={saveKey('ai_key', 'Ключ Anthropic API')}
              help={tr("Создайте ключ в консоли Anthropic (console.anthropic.com → API Keys). Ключ хранится зашифрованным и не показывается повторно.")}
            />
          </>
        }
      >
        <Toggle checked={!!workspace?.ai_enabled_setting} onChange={(v) => updateWs({ ai_enabled: v })} />
      </Row>
      <Row
        title={tr("Поиск GIF в интернете")}
        text={
          <>
            {tr("Без ключа сотрудники пользуются своей коллекцией GIF. С ключом появится поиск по каталогу. Запросы идут через сервер компании, каталог не видит сотрудников. Tenor закрыл API 30 июня 2026 года, поэтому доступны Klipy и GIPHY.")}
            <span className="flex gap-1.5 mt-2" role="radiogroup" aria-label={tr("Каталог GIF")}>
              {[['klipy', 'Klipy'], ['giphy', 'GIPHY']].map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={(workspace?.gif_provider || 'klipy') === id}
                  onClick={() => updateWs({ gif_provider: id }, `Каталог GIF: ${label}`)}
                  className={`h-8 px-3 rounded-full text-[13px] font-semibold border cursor-pointer ${(workspace?.gif_provider || 'klipy') === id ? 'bg-select text-select-fg border-select' : 'border-line text-muted hover:text-fg'}`}
                >
                  {label}
                </button>
              ))}
            </span>
            <KeyField
              label={workspace?.gif_provider === 'giphy' ? tr("Ключ GIPHY API") : tr("Ключ Klipy API")}
              isSet={workspace?.gif_key_set}
              placeholder={tr("Вставьте ключ")}
              onSave={saveKey('gif_key', 'Ключ каталога GIF')}
              help={
                workspace?.gif_provider === 'giphy'
                  ? tr("developers.giphy.com → Create an App → API → скопируйте API Key. Бесплатный ключ ограничен по числу запросов; для работы всей компании подайте заявку на production-ключ.")
                  : tr("klipy.com → раздел для разработчиков (API) → зарегистрируйтесь и создайте приложение, затем скопируйте API key. При смене каталога вставьте ключ нового каталога.")
              }
            />
          </>
        }
      >
        <Toggle checked={!!workspace?.gif_search_setting} onChange={(v) => updateWs({ gif_search_enabled: v })} />
      </Row>
      <Row title={tr("Расшифровка голосовых")} text={tr("Во время записи браузер распознаёт речь, и текст приходит вместе с голосовым. Работает в Chrome, Edge и Safari.")}>
        <Toggle checked={!!workspace?.transcribe_enabled} onChange={(v) => updateWs({ transcribe_enabled: v })} />
      </Row>
      <Row title={tr("Предпросмотр ссылок")} text={tr("Под сообщением со ссылкой — заголовок, описание и картинка сайта. Страницу открывает сервер компании, а не устройства сотрудников. Для конфиденциальных сообщений и секретных чатов не работает.")}>
        <Toggle checked={workspace?.link_previews !== false} onChange={(v) => updateWs({ link_previews: v })} />
      </Row>
      <QuietHours updateWs={updateWs} />
    </section>
  )
}

// Корпоративные наборы стикеров: картинки до 1 МБ.
export const StickerPacks = () => {
  const { toast } = useApp()
  const [packs, setPacks] = useState(null)
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(null)
  const fileRef = useRef(null)
  const target = useRef(null)

  const reload = () => loadStickers(true).then((d) => setPacks(d.packs)).catch(() => setPacks([]))
  useEffect(() => {
    reload()
  }, [])

  const create = async () => {
    try {
      await api.post('/api/stickers/packs', { title: title.trim() })
      setTitle('')
      reload()
    } catch (e) {
      toast(e.message, 'error')
    }
  }
  const rename = async (p) => {
    const t = window.prompt(tr("Название набора"), p.title)
    if (!t?.trim()) return
    try {
      await api.patch(`/api/stickers/packs/${p.id}`, { title: t.trim() })
      reload()
    } catch (e) {
      toast(e.message, 'error')
    }
  }
  const removePack = async (p) => {
    if (!window.confirm(tr("Удалить набор «{value0}» со всеми стикерами?", { value0: p.title }))) return
    try {
      await api.del(`/api/stickers/packs/${p.id}`)
      reload()
    } catch (e) {
      toast(e.message, 'error')
    }
  }
  const removeSticker = async (s) => {
    try {
      await api.del(`/api/stickers/${s.ref.slice(5)}`)
      reload()
    } catch (e) {
      toast(e.message, 'error')
    }
  }
  const upload = async (files) => {
    const pack = target.current
    if (!pack || !files.length) return
    setBusy(pack.id)
    try {
      for (const f of files) {
        if (!/^image\/(png|webp|gif|jpeg)$/.test(f.type)) {
          toast(tr("{value0}: нужна картинка PNG, WEBP, GIF или JPEG", { value0: f.name }), 'error')
          continue
        }
        if (f.size > 1024 * 1024) {
          toast(tr("{value0}: больше 1 МБ", { value0: f.name }), 'error')
          continue
        }
        const up = await uploadFile(f)
        await api.post(`/api/stickers/packs/${pack.id}/stickers`, { file_id: up.id })
      }
      reload()
    } catch (e) {
      toast(e.message, 'error')
    } finally {
      setBusy(null)
    }
  }

  return (
    <section className="bg-panel border border-line rounded-2xl p-5">
      <h2 className="font-bold mb-1">{tr("Стикеры компании")}</h2>
      <p className="text-sm text-muted mb-4">{tr("Свои наборы с логотипом, маскотом или мемами команды. Встроенный набор «Бастик» доступен всем всегда.")}</p>
      <div className="flex gap-2 mb-4">
        <input className={`${inputClass} !h-10`} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={64} placeholder={tr("Название нового набора")} aria-label={tr("Название набора")} onKeyDown={(e) => e.key === 'Enter' && title.trim() && create()} />
        <Button variant="soft" disabled={!title.trim()} onClick={create}><Icon name="plus" className="w-4 h-4" /> {tr("Набор")}</Button>
      </div>
      <input ref={fileRef} type="file" accept="image/png,image/webp,image/gif,image/jpeg" multiple hidden onChange={(e) => { upload([...(e.target.files || [])]); e.target.value = '' }} />
      {!packs ? (
        <div className="py-4 grid place-items-center"><Spinner /></div>
      ) : !packs.length ? (
        <p className="text-sm text-faint">{tr("Наборов пока нет.")}</p>
      ) : (
        <div className="space-y-4">
          {packs.map((p) => (
            <div key={p.id} className="rounded-xl border border-line p-3">
              <div className="flex items-center gap-2 mb-2">
                <p className="font-semibold flex-1 truncate">{p.title} <span className="text-muted font-normal text-sm">· {p.stickers.length}</span></p>
                <Button variant="soft" className="h-8 px-3 text-[13px]" loading={busy === p.id} onClick={() => { target.current = p; fileRef.current?.click() }}>
                  <Icon name="plus" className="w-4 h-4" /> {tr("Стикеры")}
                </Button>
                <IconButton icon="edit" label={tr("Переименовать")} onClick={() => rename(p)} size="w-4 h-4" />
                <IconButton icon="trash" label={tr("Удалить набор")} onClick={() => removePack(p)} size="w-4 h-4" />
              </div>
              {p.stickers.length ? (
                <div className="flex flex-wrap gap-1.5">
                  {p.stickers.map((s) => (
                    <div key={s.ref} className="relative group w-16 h-16 rounded-lg bg-hover grid place-items-center">
                      <StickerView sticker={s.ref} file={s.file} size={56} />
                      <button type="button" onClick={() => removeSticker(s)} className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-danger text-white grid place-items-center opacity-0 group-hover:opacity-100 focus:opacity-100 cursor-pointer" aria-label={tr("Удалить стикер")}>
                        <Icon name="x" className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[13px] text-faint">{tr("Добавьте картинки — квадратные PNG или WEBP с прозрачным фоном смотрятся лучше всего.")}</p>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

const PROVIDERS = [
  ['Яндекс', 'smtp.yandex.ru', 465],
  ['Mail.ru', 'smtp.mail.ru', 465],
  ['Gmail', 'smtp.gmail.com', 587],
  ['Outlook', 'smtp.office365.com', 587],
]

// Почта для восстановления пароля: любой SMTP (Яндекс, Mail.ru, Gmail, корпоративный Exchange).
export const MailSettings = ({ updateWs }) => {
  const { workspace, toast } = useApp()
  const m = workspace?.mail || {}
  const [form, setForm] = useState(() => ({ host: m.host || '', port: m.port || 465, user: m.user || '', sender: m.sender || '', app_url: m.app_url || window.location.origin }))
  const [testing, setTesting] = useState(false)
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const ready = !!(m.host && (m.sender || m.user) && m.app_url)
  const dirty = form.host !== (m.host || '') || +form.port !== (m.port || 465) || form.user !== (m.user || '') || form.sender !== (m.sender || '') || form.app_url !== (m.app_url || '')
  const field = `${inputClass} !h-9 text-[14px]`

  const save = () =>
    updateWs(
      { smtp_host: form.host.trim(), smtp_port: +form.port || 465, smtp_user: form.user.trim(), smtp_from: form.sender.trim(), app_url: form.app_url.trim() },
      'Настройки почты сохранены',
    )
  const test = async () => {
    setTesting(true)
    try {
      const r = await api.post('/api/admin/mail/test')
      toast(tr("Письмо отправлено на {value0}", { value0: r.to }))
    } catch (e) {
      toast(e.message, 'error')
    } finally {
      setTesting(false)
    }
  }

  return (
    <section className="bg-panel border border-line rounded-2xl p-5">
      <div className="flex items-start gap-3">
        <div className="flex-1">
          <h2 className="font-bold">{tr("✉️ Почта для восстановления пароля")}</h2>
          <p className="text-sm text-muted mt-1">
            {tr("С этого ящика сотрудники получат ссылку «Задать новый пароль». Пока почта не настроена, ссылку выдаёт администратор — кнопка «Сброс пароля» у сотрудника.")}
          </p>
        </div>
        <span className={`shrink-0 h-7 px-2.5 rounded-full text-[12px] font-bold inline-flex items-center ${ready ? 'bg-ok/12 text-ok' : 'bg-hover text-muted'}`}>{ready ? tr("работает") : tr("не настроена")}</span>
      </div>
      {m.from_env ? (
        <p className="text-sm mt-4 bg-hover rounded-xl px-3.5 py-2.5">{tr("Почта задана переменными окружения сервера (SMTP_HOST и др.) — меняется там же.")}</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-1.5 mt-4" aria-label={tr("Быстрая настройка")}>
            {PROVIDERS.map(([label, host, port]) => (
              <button key={host} type="button" onClick={() => setForm((f) => ({ ...f, host, port }))} className={`h-8 px-3 rounded-full text-[13px] font-semibold border cursor-pointer ${form.host === host ? 'bg-select text-select-fg border-select' : 'border-line text-muted hover:text-fg'}`}>
                {label}
              </button>
            ))}
          </div>
          <div className="grid sm:grid-cols-[1fr_96px] gap-2 mt-3">
            <input className={field} value={form.host} onChange={set('host')} placeholder={tr("Сервер SMTP: smtp.company.ru")} aria-label={tr("Сервер SMTP")} />
            <input className={field} value={form.port} onChange={set('port')} inputMode="numeric" placeholder="465" aria-label={tr("Порт SMTP")} />
            <input className={field} value={form.user} onChange={set('user')} autoComplete="off" placeholder={tr("Логин: noreply@company.ru")} aria-label={tr("Логин SMTP")} />
            <span className="hidden sm:block" />
            <input className={field} value={form.sender} onChange={set('sender')} placeholder={tr("Отправитель (если отличается от логина)")} aria-label={tr("Адрес отправителя")} />
            <span className="hidden sm:block" />
            <input className={field} value={form.app_url} onChange={set('app_url')} placeholder="https://chat.company.ru" aria-label={tr("Адрес сайта")} />
          </div>
          <p className="text-[12px] text-faint mt-1">{tr("Адрес сайта попадёт в ссылку письма. Берётся только отсюда — подменить его запросом нельзя.")}</p>
          <KeyField
            label={tr("Пароль почты")}
            isSet={m.password_set}
            placeholder={tr("Пароль приложения")}
            onSave={async (v) => updateWs({ smtp_password: v }, v ? 'Пароль почты сохранён' : 'Пароль почты удалён')}
            help={tr("Для Яндекса, Mail.ru и Gmail нужен «пароль приложения» из настроек безопасности ящика, а не обычный пароль. Хранится зашифрованным.")}
          />
          <div className="flex flex-wrap gap-2 mt-4">
            <Button variant="soft" className="h-9" disabled={!dirty || !form.host.trim()} onClick={save}>{tr("Сохранить")}</Button>
            <Button variant="ghost" className="h-9" loading={testing} disabled={!m.host || dirty} onClick={test}>
              <Icon name="mail" className="w-4 h-4" /> {tr("Отправить тестовое письмо себе")}
            </Button>
          </div>
        </>
      )}
    </section>
  )
}

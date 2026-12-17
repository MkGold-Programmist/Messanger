import { tr } from '../lib/i18n.js'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api'
import { dayLabel, fileSize, lastSeen, timeHM } from '../lib/format'
import { useApp } from '../context/AppContext'
import { Avatar, Button, inputClass, Modal, RoleTag, Spinner, Toggle, SectionIcon } from '../components/ui/kit'
import { AssistantSettings, MailSettings, StickerPacks } from '../components/social/AdminExtras'
import Icon from '../components/ui/Icon'
import AppSpeed from '../components/social/AppSpeed'

const ACTIONS = {
  'auth.login': ['Вход в систему', 'key'],
  'auth.failed': ['Неудачная попытка входа', 'x'],
  'auth.locked': ['Учётная запись временно заблокирована', 'lock'],
  'auth.logout_all': ['Выход на всех устройствах', 'logout'],
  'auth.password_changed': ['Смена пароля', 'key'],
  'auth.reset_requested': ['Запрошено восстановление пароля', 'mail'],
  'auth.password_reset': ['Пароль восстановлен по ссылке', 'key'],
  'admin.reset_link': ['Администратор выдал ссылку для сброса пароля', 'key'],
  'admin.mail_test': ['Проверка почты', 'mail'],
  'user.register': ['Регистрация сотрудника', 'user'],
  'user.email_changed': ['Смена email', 'edit'],
  'workspace.create': ['Создание компании', 'shield'],
  'workspace.updated': ['Изменены настройки безопасности', 'settings'],
  'ai.summary': ['ИИ: пересказ чата', 'sparkle'],
  'ai.tasks': ['ИИ: задачи из переписки', 'sparkle'],
  'ai.translate': ['ИИ: перевод', 'globe'],
  'ai.draft': ['ИИ: черновик ответа', 'sparkle'],
  'bot.created': ['Создан бот / вебхук', 'bot'],
  'bot.updated': ['Изменён бот', 'bot'],
  'bot.rotated': ['Перевыпущен токен бота', 'key'],
  'bot.deleted': ['Удалён бот', 'bot'],
  'stickers.pack_created': ['Создан набор стикеров', 'sticker'],
  'stickers.pack_deleted': ['Удалён набор стикеров', 'sticker'],
  'gif.imported': ['GIF из поиска', 'image'],
  'workspace.invite_rotated': ['Выпущен новый код приглашения', 'refresh'],
  'admin.user_updated': ['Администратор изменил сотрудника', 'user'],
  'admin.sessions_revoked': ['Принудительный выход сотрудника', 'logout'],
  'chat.group_created': ['Создана группа', 'users'],
  'chat.deleted': ['Удалён чат', 'trash'],
  'chat.members_added': ['Добавлены участники', 'plus'],
  'chat.member_removed': ['Исключён участник', 'door'],
  'message.forwarded': ['Пересылка сообщения', 'forward'],
  'message.deleted_by_moderator': ['Модератор удалил сообщение', 'trash'],
  'message.confidential_opened': ['Открыто конфиденциальное сообщение', 'eye'],
  'file.uploaded': ['Загружен файл', 'file'],
  'auth.2fa_enabled': ['Включена двухэтапная проверка', 'key'],
  'auth.2fa_disabled': ['Выключена двухэтапная проверка', 'key'],
  'auth.2fa_failed': ['Неверный код двухэтапной проверки', 'key'],
  'dlp.detected': ['DLP: чувствительные данные в сообщении', 'shield'],
  'dlp.sent_anyway': ['DLP: отправлено, несмотря на предупреждение', 'shield'],
  'chat.secret_created': ['Создан секретный чат', 'lock'],
  'auth.refresh_reuse': ['Попытка использовать украденный токен', 'lock'],
  'auth.session_ended': ['Завершён сеанс устройства', 'logout'],
  'visa.approved': ['Виза: согласовано', 'stamp'],
  'visa.rejected': ['Виза: отклонено', 'stamp'],
  'visa.ack': ['Виза: ознакомлен(а)', 'stamp'],
}
const RISKY = new Set(['admin.reset_link', 'auth.2fa_failed', 'auth.2fa_disabled', 'dlp.sent_anyway', 'auth.refresh_reuse', 'visa.rejected', 'auth.failed', 'auth.locked', 'admin.sessions_revoked', 'message.deleted_by_moderator', 'chat.deleted'])

const Setting = ({ title, text, checked, onChange }) => (
  <div className="flex items-start gap-4 py-3.5">
    <div className="flex-1">
      <p className="font-semibold">{title}</p>
      <p className="text-sm text-muted mt-0.5">{text}</p>
    </div>
    <Toggle checked={checked} onChange={onChange} />
  </div>
)

const Admin = () => {
  const { user, workspace, setWorkspace, toast } = useApp()
  const [stats, setStats] = useState(null)
  const [users, setUsers] = useState([])
  const [audit, setAudit] = useState([])
  const [filter, setFilter] = useState('')
  const [domain, setDomain] = useState(workspace?.allowed_email_domain || '')
  const [name, setName] = useState(workspace?.name || '')
  const isOwner = user.role === 'owner'
  const [resetLink, setResetLink] = useState(null)

  const load = useCallback(async () => {
    try {
      const [s, u] = await Promise.all([api.get('/api/admin/overview'), api.get('/api/admin/users')])
      setStats(s)
      setUsers(u)
    } catch (e) {
      toast(e.message, 'error')
    }
  }, [toast])

  useEffect(() => {
    load()
  }, [load])

  useEffect(() => {
    api.get('/api/admin/audit', { limit: 150, action: filter || undefined }).then(setAudit).catch(() => {})
  }, [filter])

  const updateWs = async (patch, msg = 'Настройки сохранены') => {
    try {
      setWorkspace(await api.patch('/api/admin/workspace', patch))
      toast(msg)
      return true
    } catch (e) {
      toast(e.message, 'error')
      return false
    }
  }

  const rotate = async () => {
    if (!window.confirm(tr("Старый код перестанет работать. Выпустить новый?"))) return
    setWorkspace(await api.post('/api/admin/workspace/invite/rotate'))
    toast(tr("Новый код приглашения выпущен"))
  }

  const inviteLink = `${window.location.origin}/register?invite=${workspace?.invite_code}`

  const updateUser = async (u, patch) => {
    try {
      const updated = await api.patch(`/api/admin/users/${u.id}`, patch)
      setUsers((list) => list.map((x) => (x.id === u.id ? { ...x, ...updated } : x)))
      toast(tr("Сохранено"))
    } catch (e) {
      toast(e.message, 'error')
    }
  }

  const issueResetLink = async (u) => {
    if (!window.confirm(tr("Выдать {value0} ссылку для смены пароля? Она сработает один раз в течение суток.", { value0: u.display_name }))) return
    try {
      const r = await api.post(`/api/admin/users/${u.id}/reset-link`)
      setResetLink({ name: u.display_name, link: r.link || `${window.location.origin}${r.path}`, hours: r.hours })
    } catch (e) {
      toast(e.message, 'error')
    }
  }

  const revoke = async (u) => {
    if (!window.confirm(tr("Завершить все сеансы {value0}?", { value0: u.display_name }))) return
    try {
      await api.post(`/api/admin/users/${u.id}/revoke-sessions`)
      toast(tr("Сеансы завершены"))
    } catch (e) {
      toast(e.message, 'error')
    }
  }

  const STAT_ITEMS = stats && [
    ['Сотрудников', stats.active_users, `${stats.online} в сети`],
    ['Сообщений за сутки', stats.messages_today, `всего ${stats.messages}`],
    ['Групп', stats.groups, `${stats.chats} чатов`],
    ['Файлов', stats.files, fileSize(stats.storage_bytes)],
    ['Неудачных входов', stats.failed_logins_24h, 'за 24 часа'],
  ]

  return (
    <div className="flex-1 overflow-y-auto bg-bg">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-5 sm:py-8 safe-top">
        <div className="flex items-center gap-3 mb-6">
          <SectionIcon name="shield" className="w-12 h-12" />
          <div>
            <h1 className="font-display font-bold text-2xl leading-tight">{tr("Центр безопасности")}</h1>
            <p className="text-sm text-muted">{workspace?.name}</p>
          </div>
        </div>

        {!stats ? (
          <div className="py-16 grid place-items-center"><Spinner /></div>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-5 bg-panel border border-line rounded-2xl divide-x divide-y sm:divide-y-0 divide-line overflow-hidden mb-6">
              {STAT_ITEMS.map(([label, value, sub]) => (
                <div key={label} className={`p-4 ${label === 'Неудачных входов' && value > 0 ? 'text-danger' : ''}`}>
                  <p className="text-[13px] text-muted font-semibold">{label}</p>
                  <p className="text-2xl font-extrabold mt-1 tabular-nums">{value}</p>
                  <p className="text-xs text-faint">{sub}</p>
                </div>
              ))}
            </div>

            <AppSpeed />

            <div className="grid lg:grid-cols-2 gap-6 mb-6 [&>*]:min-w-0">
              <section className="bg-panel border border-line rounded-2xl p-5">
                <h2 className="font-bold mb-1">{tr("Приглашение сотрудников")}</h2>
                <p className="text-sm text-muted mb-4">{tr("Без этого кода зарегистрироваться нельзя. Передавайте его только по внутренним каналам.")}</p>
                <div className="flex items-center gap-2 mb-3">
                  <code className="flex-1 min-w-0 h-12 grid place-items-center rounded-xl bg-raised border border-line text-lg sm:text-xl font-extrabold tracking-[0.12em] sm:tracking-[0.25em] truncate">{workspace?.invite_code}</code>
                  <Button variant="soft" className="h-12 shrink-0" aria-label={tr("Скопировать код")} onClick={() => navigator.clipboard?.writeText(workspace.invite_code).then(() => toast(tr("Код скопирован")))}>
                    <Icon name="copy" className="w-4 h-4" />
                  </Button>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="soft" onClick={() => navigator.clipboard?.writeText(inviteLink).then(() => toast(tr("Ссылка скопирована")))}>
                    <Icon name="forward" className="w-4 h-4" /> {tr("Ссылка-приглашение")}
                  </Button>
                  <Button variant="soft" onClick={rotate}><Icon name="refresh" className="w-4 h-4" /> {tr("Выпустить новый")}</Button>
                </div>
                <div className="mt-5 space-y-3">
                  <label className="block">
                    <span className="block text-[13px] font-semibold text-muted mb-1.5">{tr("Название компании")}</span>
                    <div className="flex gap-2">
                      <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} />
                      <Button variant="soft" className="h-11" disabled={!name.trim() || name === workspace?.name} onClick={() => updateWs({ name })}>{tr("Сохранить")}</Button>
                    </div>
                  </label>
                  <label className="block">
                    <span className="block text-[13px] font-semibold text-muted mb-1.5">{tr("Разрешённый домен почты")}</span>
                    <div className="flex gap-2">
                      <input className={inputClass} value={domain} onChange={(e) => setDomain(e.target.value)} placeholder={tr("company.ru — пусто: любой")} />
                      <Button variant="soft" className="h-11" disabled={domain === (workspace?.allowed_email_domain || '')} onClick={() => updateWs({ allowed_email_domain: domain })}>{tr("Сохранить")}</Button>
                    </div>
                  </label>
                </div>
              </section>

              <section className="bg-panel border border-line rounded-2xl px-5 py-2 divide-y divide-line">
                <Setting
                  title={tr("Защитный режим")}
                  text={tr("Водяной знак с именем зрителя на каждом экране, скрытие переписки при переключении окна.")}
                  checked={workspace?.secure_mode}
                  onChange={(v) => updateWs({ secure_mode: v })}
                />
                <Setting
                  title={tr("Разрешить копирование текста")}
                  text={tr("Если выключено, в защитном режиме текст чужих сообщений нельзя выделить и скопировать.")}
                  checked={workspace?.allow_copy}
                  onChange={(v) => updateWs({ allow_copy: v })}
                />
                <div className="flex items-start gap-4 py-3.5">
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold">{tr("Страж утечек (DLP)")}</p>
                    <p className="text-sm text-muted mt-0.5">
                      {tr("Номера карт и счетов, пароли, ключи доступа и паспортные данные в обычных сообщениях: предупреждать отправителя или требовать «конфиденциально».")}
                    </p>
                  </div>
                  <select
                    value={workspace?.dlp_mode || 'warn'}
                    onChange={(e) => updateWs({ dlp_mode: e.target.value })}
                    className="shrink-0 max-w-[45%] h-9 px-2 rounded-lg bg-raised border border-line text-sm font-semibold outline-none cursor-pointer"
                    aria-label={tr("Режим DLP")}
                  >
                    <option value="warn">{tr("Предупреждать")}</option>
                    <option value="block">{tr("Запрещать")}</option>
                    <option value="off">{tr("Выключен")}</option>
                  </select>
                </div>
                <Setting
                  title={tr("Обязательная двухэтапная проверка")}
                  text={tr("Каждый сотрудник должен подключить приложение-аутентификатор. Без него работа в мессенджере будет недоступна.")}
                  checked={!!workspace?.require_2fa}
                  onChange={(v) => updateWs({ require_2fa: v })}
                />
                <Setting
                  title={tr("Текст сообщений в уведомлениях")}
                  text={tr("Если выключить, на экране блокировки будет только «Новое сообщение» без содержимого.")}
                  checked={workspace?.push_previews !== false}
                  onChange={(v) => updateWs({ push_previews: v })}
                />
                <Setting
                  title={tr("Открытая регистрация по коду")}
                  text={tr("Выключите, когда все сотрудники подключены: новые учётные записи создать будет нельзя.")}
                  checked={workspace?.registration_open}
                  onChange={(v) => updateWs({ registration_open: v })}
                />
              </section>
            </div>

            <div className="grid lg:grid-cols-2 gap-6 mb-6 [&>*]:min-w-0">
              <AssistantSettings updateWs={updateWs} />
              <StickerPacks />
            </div>
            <div className="mb-6">
              <MailSettings key={workspace?.mail?.host || 'mail'} updateWs={updateWs} />
            </div>
            <Modal open={!!resetLink} onClose={() => setResetLink(null)} title={tr("Ссылка для смены пароля")}>
              {resetLink && (
                <div className="space-y-4">
                  <p className="text-sm text-muted">
                    {tr("Передайте ссылку")} <b className="text-fg">{resetLink.name}</b> {tr("лично или в мессенджере. Она сработает один раз в течение")} {resetLink.hours} {tr("ч; после смены пароля все устройства сотрудника выйдут из аккаунта.")}
                  </p>
                  <input className={`${inputClass} text-[13px] font-mono`} readOnly value={resetLink.link} onFocus={(e) => e.target.select()} aria-label={tr("Ссылка для смены пароля")} />
                  <Button className="w-full" onClick={() => navigator.clipboard?.writeText(resetLink.link).then(() => toast(tr("Ссылка скопирована")), () => toast(tr("Скопируйте ссылку вручную"), 'error'))}>
                    <Icon name="copy" className="w-4 h-4" /> {tr("Скопировать")}
                  </Button>
                </div>
              )}
            </Modal>

            <section className="bg-panel border border-line rounded-2xl mb-6 overflow-hidden">
              <h2 className="font-bold px-5 pt-5 pb-3">{tr("Сотрудники ·")} {users.length}</h2>
              <ul className="divide-y divide-line">
                {users.map((u) => {
                  const editable = u.id !== user.id && u.role !== 'owner' && (isOwner || u.role === 'member')
                  return (
                    <li key={u.id} className={`flex flex-wrap items-center gap-3 px-5 py-3 ${u.is_active ? '' : 'opacity-60'}`}>
                      <Avatar src={u.avatar} name={u.display_name} id={u.id} size={40} online={u.online} />
                      <div className="flex-1 min-w-0 basis-[160px]">
                        <p className="flex flex-wrap items-center gap-x-2 font-semibold break-words">
                          {u.display_name} <RoleTag role={u.role} />
                          {!u.is_active && <span className="text-[11px] font-bold text-danger">{tr("заблокирован")}</span>}
                        </p>
                        <p className="text-[13px] text-muted truncate">@{u.username} · {u.email} · {lastSeen({ ...u, online: u.online, last_seen_hidden: false })}</p>
                      </div>
                      <label className="flex items-center gap-1.5 text-[12px] text-muted" title={tr("Дата приёма на работу — для годовщин в ленте")}>
                        {tr("в компании с")}
                        <input
                          type="date"
                          defaultValue={u.hired_at || ''}
                          max={new Date().toISOString().slice(0, 10)}
                          onBlur={(e) => e.target.value !== (u.hired_at || '') && updateUser(u, { hired_at: e.target.value })}
                          className="h-8 px-2 rounded-lg bg-raised border border-line text-[13px] outline-none"
                          aria-label={tr("Дата приёма: {value0}", { value0: u.display_name })}
                        />
                      </label>
                      {editable && (
                        <div className="flex flex-wrap items-center gap-1.5 max-w-full">
                          {isOwner && (
                            <select
                              value={u.role}
                              onChange={(e) => updateUser(u, { role: e.target.value })}
                              className="h-9 px-2 rounded-lg bg-raised border border-line text-sm font-semibold outline-none cursor-pointer"
                              aria-label={tr("Роль")}
                            >
                              <option value="member">{tr("Сотрудник")}</option>
                              <option value="admin">{tr("Администратор")}</option>
                            </select>
                          )}
                          {u.is_active && (
                            <Button variant="soft" className="h-9 px-3" onClick={() => issueResetLink(u)} title={tr("Ссылка для сброса пароля")} aria-label={tr("Сброс пароля: {value0}", { value0: u.display_name })}>
                              <Icon name="key" className="w-4 h-4" />
                            </Button>
                          )}
                          <Button variant="soft" className="h-9 px-3" onClick={() => revoke(u)} title={tr("Завершить сеансы")} aria-label={tr("Завершить сеансы")}>
                            <Icon name="logout" className="w-4 h-4" />
                          </Button>
                          <Button variant={u.is_active ? 'danger' : 'soft'} className="h-9 px-3" onClick={() => updateUser(u, { is_active: !u.is_active })}>
                            {u.is_active ? tr("Заблокировать") : tr("Разблокировать")}
                          </Button>
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
            </section>

            <section className="bg-panel border border-line rounded-2xl overflow-hidden mb-10">
              <div className="flex flex-wrap items-center gap-3 px-5 pt-5 pb-3">
                <h2 className="font-bold flex-1">{tr("Журнал событий")}</h2>
                <select value={filter} onChange={(e) => setFilter(e.target.value)} className="h-9 px-2 rounded-lg bg-raised border border-line text-sm font-semibold outline-none cursor-pointer">
                  <option value="">{tr("Все события")}</option>
                  <option value="auth">{tr("Входы и пароли")}</option>
                  <option value="admin">{tr("Действия админов")}</option>
                  <option value="message">{tr("Сообщения")}</option>
                  <option value="chat">{tr("Чаты")}</option>
                  <option value="file">{tr("Файлы")}</option>
                  <option value="dlp">{tr("Страж утечек")}</option>
                  <option value="visa">{tr("Визы")}</option>
                  <option value="workspace">{tr("Настройки компании")}</option>
                </select>
              </div>
              {audit.length === 0 ? (
                <p className="px-5 pb-6 text-sm text-muted">{tr("Событий нет.")}</p>
              ) : (
                <ul className="divide-y divide-line">
                  {audit.map((a) => {
                    const [label, icon] = ACTIONS[a.action] || [a.action, 'activity']
                    return (
                      <li key={a.id} className="flex items-start gap-3 px-5 py-3">
                        <span className={`w-9 h-9 shrink-0 rounded-xl grid place-items-center ${RISKY.has(a.action) ? 'bg-danger/12 text-danger' : 'bg-raised text-muted'}`}>
                          <Icon name={icon} className="w-[18px] h-[18px]" />
                        </span>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-semibold">{label}</p>
                          <p className="text-[13px] text-muted truncate">
                            {a.actor_name || tr("Неизвестный")}{a.target ? ` → ${a.target}` : ''}
                          </p>
                        </div>
                        <div className="text-right shrink-0">
                          <p className="text-xs font-semibold tabular-nums">{dayLabel(a.created_at)}, {timeHM(a.created_at)}</p>
                          {a.ip && <p className="text-xs text-faint tabular-nums">{a.ip}</p>}
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  )
}

export default Admin

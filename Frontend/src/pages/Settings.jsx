import ProfileCover from '../components/ui/ProfileCover'
import { tr } from '../lib/i18n.js'
import LanguageSelect from '../components/ui/LanguageSelect'
import { useLocale } from '../lib/useLocale'
import { revealAppearance } from '../lib/nav'
import { StudioSettings } from '../components/layout/ProductivityHub'
import CollectionPicker from '../components/ui/CollectionPicker'
import './collections.css'
import DesignPicker from '../components/ui/DesignPicker'
import TabArt from '../components/ui/TabArt'
import { useRef, useState } from 'react'
import { api } from '../lib/api'
import { imageToDataUrl, imageToWallpaper } from '../lib/format'
import { WALLPAPERS, findWallpaper } from '../lib/wallpapers'
import AccentPicker from '../components/ui/AccentPicker'
import ChatBackdrop from '../components/chat/ChatBackdrop'
import PushSettings from '../components/layout/PushSettings'
import SessionsList from '../components/layout/SessionsList'
import TwoFactor from '../components/layout/TwoFactor'
import { useApp } from '../context/AppContext'
import { Avatar, Button, Field, inputClass, Toggle, SectionIcon } from '../components/ui/kit'
import { BirthdaySettings, DigestSettings, QuickReactionSettings, QuickReplies } from '../components/social/SettingsExtras'
import Icon from '../components/ui/Icon'

const THEMES = [
  { id: 'light', get label() { return tr('Светлая') }, icon: 'sun' },
  { id: 'dark', get label() { return tr('Тёмная') }, icon: 'moon' },
  { id: 'system', get label() { return tr('Как в системе') }, icon: 'settings' },
]
const STATUSES = [
  { emoji: '💼', text: 'На встрече' },
  { emoji: '🏠', text: 'Работаю из дома' },
  { emoji: '✈️', text: 'В командировке' },
  { emoji: '🌴', text: 'В отпуске' },
  { emoji: '🤒', text: 'На больничном' },
  { emoji: '🎯', text: 'Не беспокоить' },
]

const DAYS = [['1', 'Пн'], ['2', 'Вт'], ['3', 'Ср'], ['4', 'Чт'], ['5', 'Пт'], ['6', 'Сб'], ['7', 'Вс']]

const WorkHours = ({ user, save }) => {
  const tz = user.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone
  const days = user.work_days || '12345'
  const toggleDay = (d) => {
    const next = days.includes(d) ? days.replace(d, '') : [...days, d].sort().join('')
    save({ work_days: next }, null)
  }
  return (
    <div>
      <div className="flex items-center gap-4">
        <div className="flex-1">
          <p className="font-semibold">{tr("Не беспокоить вне рабочего времени")}</p>
          <p className="text-sm text-muted">{tr("Часовой пояс:")} {tz}</p>
        </div>
        <Toggle checked={!!user.work_enabled} onChange={(v) => save({ work_enabled: v, timezone: tz }, v ? 'Рабочее время включено' : null)} />
      </div>
      {user.work_enabled && (
        <div className="mt-4 space-y-3">
          <div className="flex items-center gap-2">
            <input type="time" value={user.work_start} onChange={(e) => e.target.value && save({ work_start: e.target.value }, null)} className={`${inputClass} w-32`} aria-label={tr("Начало")} />
            <span className="text-muted">—</span>
            <input type="time" value={user.work_end} onChange={(e) => e.target.value && save({ work_end: e.target.value }, null)} className={`${inputClass} w-32`} aria-label={tr("Конец")} />
          </div>
          <div className="flex gap-1.5" role="group" aria-label={tr("Рабочие дни")}>
            {DAYS.map(([d, label]) => (
              <button
                key={d}
                type="button"
                onClick={() => toggleDay(d)}
                className={`w-10 h-10 rounded-xl text-[13px] font-semibold cursor-pointer transition ${days.includes(d) ? 'bg-select text-select-fg' : 'bg-raised text-muted hover:bg-hover'}`}
              >
                {tr(label)}
              </button>
            ))}
          </div>
          {user.away && <p className="text-sm text-muted">{tr("🌙 Сейчас нерабочее время — уведомления приходят только о срочном.")}</p>}
        </div>
      )}
    </div>
  )
}

const Section = ({ icon, title, children, description }) => (
  <section id={`settings-${icon}`} tabIndex={-1} className="cw-setting mb-6">
    <h2 className="text-[13px] font-bold text-fg mb-2 px-1 flex items-center gap-2"><Icon name={icon} className="w-4 h-4 text-accent-ink" />{title}</h2>
    <div className="bg-panel rounded-2xl border border-line p-4 sm:p-5">{children}</div>
    {description && <p className="text-xs text-faint mt-2 px-1">{description}</p>}
  </section>
)

const SettingsLinks = () => {
  const links = [
    ['identity', tr('Профиль'), 'user'], ['palette', tr('Оформление'), 'palette'],
    ['clock', tr('Рабочее время'), 'clock'], ['reply', tr('Быстрые ответы'), 'reply'],
    ['bell', tr('Приватность и уведомления'), 'bell'], ['shield', tr('Безопасность'), 'shield'],
    ['monitor', tr('Активные сеансы'), 'monitor'],
  ]
  return (
    <nav className="cw-settings-links" aria-label={tr('Настройки')}>
      {links.map(([id, label, icon]) => (
        <button key={id} type="button" onClick={() => {
          const target = document.getElementById('settings-' + id)
          target?.focus({ preventScroll: true })
          target?.scrollIntoView({ block: 'start' })
        }}><Icon name={icon} className="size-4 shrink-0" />{label}</button>
      ))}
    </nav>
  )
}

const Settings = () => {
  const locale = useLocale()
  const { user, workspace, updateProfile, acceptAuth, logout, toast } = useApp()
  const [profile, setProfile] = useState({
    display_name: user.display_name || '',
    username: user.username || '',
    email: user.email || '',
    position: user.position || '',
    department: user.department || '',
    bio: user.bio || '',
  })
  const [saving, setSaving] = useState(false)
  const [pwd, setPwd] = useState({ current_password: '', new_password: '' })
  const [pwdSaving, setPwdSaving] = useState(false)
  const fileRef = useRef(null)
  const wallRef = useRef(null)

  const set = (k) => (e) => setProfile((p) => ({ ...p, [k]: e.target.value }))
  const dirty = Object.entries(profile).some(([k, v]) => (user[k] || '') !== v)

  const save = async (patch, message = tr("Изменения сохранены")) => {
    try {
      await updateProfile(patch)
      if (message) toast(message)
      return true
    } catch (e) {
      toast(e.message, 'error')
      return false
    }
  }

  const saveProfile = async (e) => {
    e.preventDefault()
    setSaving(true)
    await save(profile, 'Профиль сохранён')
    setSaving(false)
  }

  const changePassword = async (e) => {
    e.preventDefault()
    setPwdSaving(true)
    try {
      acceptAuth(await api.post('/api/auth/change-password', pwd))
      setPwd({ current_password: '', new_password: '' })
      toast(tr("Пароль изменён. Другие сеансы завершены."))
    } catch (err) {
      toast(err.message, 'error')
    } finally {
      setPwdSaving(false)
    }
  }

  return (
    <div className="cw-settings flex-1 min-w-0 overflow-y-auto bg-bg">
      <div className="cw-settings-page mx-auto safe-top">
        <h1 className="font-display font-bold text-2xl mb-6 flex items-center gap-3"><SectionIcon name="settings" className="w-11 h-11" /> {tr("Настройки")}</h1>

        <div className="cw-settings-grid">
        <SettingsLinks />
        <div className="min-w-0">
        <div id="settings-identity" tabIndex={-1} className="cw-my-profile">
        {/* Карточка профиля */}
        <ProfileCover avatar={<>
          <button type="button" onClick={() => fileRef.current?.click()} className="relative group cursor-pointer" aria-label={tr("Сменить фото")}>
            <Avatar src={user.avatar} name={user.display_name} id={user.id} size={84} />
            <span className="absolute inset-0 rounded-full bg-black/40 text-white grid place-items-center opacity-0 group-hover:opacity-100 transition">
              <Icon name="image" className="w-6 h-6" />
            </span>
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (f) save({ avatar: await imageToDataUrl(f) }, 'Фото обновлено')
            }}
          />
          </>}>
            <h2>{user.display_name}</h2>
            <p className="text-muted truncate">@{user.username}</p>
            {(user.position || user.department) && <p>{[user.position, user.department].filter(Boolean).join(' · ')}</p>}
            {user.avatar && (
              <button type="button" onClick={() => save({ avatar: '' }, 'Фото удалено')} className="text-sm text-danger font-semibold mt-1 cursor-pointer hover:underline">
                {tr("Удалить фото")}
              </button>
            )}
        </ProfileCover>
        </div>
        <LanguageSelect />

        <Section icon="smile" title={tr("Статус")}>
          <div className="flex flex-wrap gap-2">
            {STATUSES.map((s) => {
              const active = user.status_text === s.text
              return (
                <button
                  key={s.text}
                  type="button"
                  onClick={() => save(active ? { status_text: '', status_emoji: '' } : { status_text: s.text, status_emoji: s.emoji }, null)}
                  className={`h-9 px-3 rounded-full text-sm font-semibold border transition cursor-pointer ${active ? 'bg-select text-select-fg border-select' : 'border-line hover:bg-hover'}`}
                >
                  {s.emoji} {tr(s.text)}
                </button>
              )
            })}
          </div>
          <p className="text-xs text-faint mt-3">{tr("Коллеги видят статус в чате и в справочнике. Нажмите ещё раз, чтобы снять.")}</p>
        </Section>

        <Section icon="user" title={tr("Профиль")}>
          <form onSubmit={saveProfile} className="space-y-4">
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label={tr("Имя и фамилия")}><input className={inputClass} value={profile.display_name} onChange={set('display_name')} maxLength={64} /></Field>
              <Field label={tr("Логин")}><input className={inputClass} value={profile.username} onChange={set('username')} maxLength={32} /></Field>
              <Field label={tr("Должность")}><input className={inputClass} value={profile.position} onChange={set('position')} placeholder={tr("Финансовый аналитик")} maxLength={80} /></Field>
              <Field label={tr("Отдел")}><input className={inputClass} value={profile.department} onChange={set('department')} placeholder={tr("Финансы")} maxLength={80} /></Field>
            </div>
            <Field label="Email"><input className={inputClass} type="email" value={profile.email} onChange={set('email')} /></Field>
            <Field label={tr("О себе")}><textarea className={`${inputClass} h-20 py-2.5 resize-none`} value={profile.bio} onChange={set('bio')} maxLength={300} /></Field>
            <div className="flex justify-end">
              <Button type="submit" loading={saving} disabled={!dirty}>{tr("Сохранить профиль")}</Button>
            </div>
          </form>
        </Section>

        <Section icon="palette" title={tr("Оформление")}>
          <p className="text-sm font-semibold mb-2">{tr("Режим интерфейса")}</p>
          <div className="grid grid-cols-3 gap-2 mb-5">
            {THEMES.map((t) => (
              <button
                key={t.id}
                type="button"
                aria-pressed={user.theme === t.id}
                onClick={(e) => user.theme !== t.id && revealAppearance(e.currentTarget, () => save({ theme: t.id }, null))}
                className={`cw-mode-card flex flex-col items-center gap-1.5 py-3 rounded-xl border-2 text-sm font-semibold transition cursor-pointer ${user.theme === t.id ? 'border-accent text-accent-ink bg-accent/8' : 'border-line hover:bg-hover'}`}
              >
                <TabArt name={t.icon} />
                {t.label}
              </button>
            ))}
          </div>
          <StudioSettings />
          <CollectionPicker user={user} save={save}/>
          <AccentPicker user={user} save={save} />
          <DesignPicker user={user} save={save} />
          <p className="text-sm font-semibold mb-2">{tr("Фон чата")}</p>
          <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
            {WALLPAPERS.map((w) => {
              const active = user.wallpaper !== 'custom' && findWallpaper(user.wallpaper).id === w.id
              return (
                <button
                  key={w.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => save({ wallpaper: w.id }, null)}
                  className={`cw-wallpaper-card rounded-xl border-2 overflow-hidden cursor-pointer transition text-left ${active ? 'border-accent' : 'border-line hover:border-faint'}`}
                >
                  <div className="h-24 relative isolate flex flex-col justify-end gap-1 p-2">
                    <ChatBackdrop wallpaper={w.id} className="-z-10" preview />
                    <span className="h-3 w-12 rounded-md bg-bubble-in shadow-[var(--bubble-shadow)]" />
                    <span className="h-3 w-14 rounded-md bg-bubble-out self-end" />
                  </div>
                  <span className="block text-xs font-semibold px-2 py-1.5">{w.label}</span>
                </button>
              )
            })}
            <button
              type="button"
              onClick={() => wallRef.current?.click()}
              className={`rounded-xl border-2 overflow-hidden cursor-pointer transition text-left ${user.wallpaper === 'custom' ? 'border-accent' : 'border-dashed border-line hover:border-faint'}`}
            >
              <div className="h-24 relative isolate grid place-items-center text-muted">
                {user.wallpaper_image ? <ChatBackdrop wallpaper="custom" image={user.wallpaper_image} className="-z-10" /> : null}
                <span className="w-9 h-9 rounded-full bg-panel/90 grid place-items-center shadow-[var(--bubble-shadow)]"><Icon name="image" className="w-[18px] h-[18px]" /></span>
              </div>
              <span className="block text-xs font-semibold px-2 py-1.5">{user.wallpaper_image ? tr("Своё фото") : tr("Загрузить фото")}</span>
            </button>
            <input
              ref={wallRef}
              type="file"
              accept="image/*"
              hidden
              onChange={async (e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (!f) return
                try {
                  save({ wallpaper: 'custom', wallpaper_image: await imageToWallpaper(f) }, 'Фон обновлён')
                } catch (err) {
                  toast(err.message, 'error')
                }
              }}
            />
          </div>
          {user.wallpaper === 'custom' && (
            <button type="button" onClick={() => save({ wallpaper: 'doodles', wallpaper_image: '' }, 'Своё фото удалено')} className="mt-3 text-sm font-semibold text-danger hover:underline cursor-pointer">
              {tr("Удалить своё фото")}
            </button>
          )}
        </Section>

        <Section icon="clock" title={tr("Рабочее время")} description={tr("Вне рабочего времени уведомления приходят только о срочном, @упоминаниях и адресованных вам визах. Коллеги увидят, когда вы снова на связи.")}>
          <WorkHours user={user} save={save} />
        </Section>

        <Section icon="gift" title={tr("Праздники")} description={tr("Дни рождения и годовщины работы видны коллегам в ленте и утренней сводке — команда сможет поздравить.")}>
          <BirthdaySettings save={save} />
        </Section>

        <Section icon="sunrise" title={tr("Утренняя сводка")}>
          <DigestSettings save={save} />
        </Section>

        <Section icon="heart" title={tr("Быстрая реакция")}>
          <QuickReactionSettings />
        </Section>

        <Section icon="reply" title={tr("Быстрые ответы")} description={tr("Шаблоны для частых сообщений: реквизиты, адрес, ответы клиентам.")}>
          <QuickReplies />
        </Section>

        <Section icon="bell" title={tr("Приватность и уведомления")}>
          <div className="flex items-center gap-4">
            <div className="flex-1">
              <p className="font-semibold">{tr("Показывать время последнего визита")}</p>
              <p className="text-sm text-muted">{tr("Если выключить, коллеги увидят «был(а) недавно».")}</p>
            </div>
            <Toggle checked={user.show_last_seen} onChange={(v) => save({ show_last_seen: v }, null)} />
          </div>
          <PushSettings />
        </Section>

        <Section icon="shield" title={tr("Безопасность")} description={workspace?.secure_mode ? tr("В компании включён защитный режим: на экране есть водяной знак с вашим именем.") : undefined}>
          <form onSubmit={changePassword} className="space-y-4">
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label={tr("Текущий пароль")}>
                <input className={inputClass} type="password" autoComplete="current-password" value={pwd.current_password} onChange={(e) => setPwd((p) => ({ ...p, current_password: e.target.value }))} />
              </Field>
              <Field label={tr("Новый пароль")} hint={tr("Не короче 8 символов")}>
                <input className={inputClass} type="password" autoComplete="new-password" value={pwd.new_password} onChange={(e) => setPwd((p) => ({ ...p, new_password: e.target.value }))} />
              </Field>
            </div>
            <div className="flex flex-wrap justify-between gap-2">
<span />
              <Button type="submit" loading={pwdSaving} disabled={!pwd.current_password || pwd.new_password.length < 8}>{tr("Сменить пароль")}</Button>
            </div>
          </form>
        </Section>

        <Section icon="key" title={tr("Двухэтапная проверка")}>
          <TwoFactor />
        </Section>

        <Section icon="monitor" title={tr("Активные сеансы")} description={tr("Если видите незнакомое устройство — завершите сеанс и смените пароль.")}>
          <SessionsList />
        </Section>

        <Section icon="user" title={{ ru: 'Разработчик', en: 'Developer', tg: 'Таҳиягар' }[locale]}>
          <a href="https://github.com/MkGold-Programmist" target="_blank" rel="noopener noreferrer"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg py-2 text-sm font-medium text-fg hover:underline">
            <span lang="ru">Нурматов Парвиз</span>
            <span className="text-accent">GitHub <span aria-hidden="true">↗</span></span>
          </a>
        </Section>

        <Button variant="danger" className="w-full mb-10 border border-line bg-panel" onClick={logout}>
          <Icon name="logout" className="w-4 h-4" /> {tr("Выйти из аккаунта")}
        </Button>
        </div>
        </div>
      </div>
    </div>
  )
}

export default Settings

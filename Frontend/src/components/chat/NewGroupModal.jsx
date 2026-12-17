import { tr } from '../../lib/i18n.js'
import { useRef, useState } from 'react'
import { api } from '../../lib/api'
import { imageToDataUrl } from '../../lib/format'
import { useApp } from '../../context/AppContext'
import { Avatar, Button, Field, inputClass, Modal, Toggle } from '../ui/kit'
import Icon from '../ui/Icon'
import UserPicker from './UserPicker'

const NewGroupModal = ({ open, kind = 'group', onClose, onCreated }) => {
  const { toast, isAdmin } = useApp()
  const [everyone, setEveryone] = useState(false)
  const isChannel = kind === 'channel'
  const [step, setStep] = useState(1)
  const [members, setMembers] = useState([])
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [avatar, setAvatar] = useState(null)
  const [loading, setLoading] = useState(false)
  const fileRef = useRef(null)

  const reset = () => {
    setStep(1)
    setMembers([])
    setTitle('')
    setDescription('')
    setAvatar(null)
    setEveryone(false)
  }

  const close = () => {
    reset()
    onClose()
  }

  const toggle = (u) => setMembers((m) => (m.some((x) => x.id === u.id) ? m.filter((x) => x.id !== u.id) : [...m, u]))

  const create = async () => {
    setLoading(true)
    try {
      const chat = await api.post('/api/chats/group', { kind, auto_join: everyone, title, description, avatar, member_ids: members.map((m) => m.id) })
      reset()
      onCreated(chat)
    } catch (e) {
      toast(e.message, 'error')
    } finally {
      setLoading(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={close}
      title={step === 1 ? (isChannel ? tr("Подписчики канала") : tr("Участники группы")) : isChannel ? tr("Новый канал") : tr("Новая группа")}
      footer={
        step === 1 ? (
          <>
            <span className="mr-auto self-center text-sm text-muted">{tr("Выбрано:")} {members.length}</span>
            <Button onClick={() => setStep(2)}>{tr("Далее")}</Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={() => setStep(1)}>{tr("Назад")}</Button>
            <Button onClick={create} loading={loading} disabled={!title.trim()}>{isChannel ? tr("Создать канал") : tr("Создать группу")}</Button>
          </>
        )
      }
    >
      {step === 1 ? (
        <>
          {members.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mb-3">
              {members.map((m) => (
                <button key={m.id} type="button" onClick={() => toggle(m)} className="flex items-center gap-1.5 pl-1 pr-2 py-1 rounded-full bg-accent-soft text-sm font-semibold cursor-pointer">
                  <Avatar src={m.avatar} name={m.display_name} id={m.id} size={22} />
                  {m.display_name.split(' ')[0]}
                  <Icon name="x" className="w-3.5 h-3.5 text-muted" />
                </button>
              ))}
            </div>
          )}
          <UserPicker selected={members.map((m) => m.id)} onToggle={toggle} />
        </>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center gap-4">
            <button type="button" onClick={() => fileRef.current?.click()} className="relative cursor-pointer group" aria-label={tr("Выбрать фото группы")}>
              {avatar ? (
                <Avatar src={avatar} size={72} />
              ) : (
                <span className="w-[72px] h-[72px] rounded-full bg-accent-soft text-accent-ink grid place-items-center">
                  <Icon name="image" className="w-7 h-7" />
                </span>
              )}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              hidden
              onChange={async (e) => {
                const f = e.target.files?.[0]
                if (f) setAvatar(await imageToDataUrl(f))
              }}
            />
            <div className="flex-1">
              <Field label={tr("Название")}>
                <input className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={isChannel ? tr("Объявления HR") : tr("Отдел продаж")} autoFocus maxLength={80} />
              </Field>
            </div>
          </div>
          <Field label={tr("Описание")} hint={tr("Необязательно")}>
            <textarea className={`${inputClass} h-20 py-2.5 resize-none`} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} />
          </Field>
          {isAdmin && (
            <label className="flex items-center gap-3 py-3 border-y border-line cursor-pointer">
              <span className="flex-1">
                <span className="block font-semibold text-[15px]">{tr("Для всей компании")}</span>
                <span className="block text-[13px] text-muted">{tr("Добавить всех сотрудников сейчас и каждого нового автоматически")}</span>
              </span>
              <Toggle checked={everyone} onChange={setEveryone} />
            </label>
          )}
          <p className="text-sm text-muted">
            {everyone ? tr("В чат попадут все сотрудники компании.") : tr("{value0}: {value1}, включая вас.", { value0: isChannel ? 'Подписчиков' : 'Участников', value1: members.length + 1 })}
            {isChannel ? tr(" Публикуют только администраторы канала.") : ''}
          </p>
        </div>
      )}
    </Modal>
  )
}

export default NewGroupModal

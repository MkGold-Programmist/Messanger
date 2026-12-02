import { useEffect, useMemo, useRef, useState } from 'react'
import { deadlineLabel, deadlinePresets, fileSize } from '../../lib/format'
import { IconButton } from '../ui/kit'
import Icon from '../ui/Icon'

const EMOJI = ['👍', '😂', '❤️', '🔥', '🙏', '👀', '✅', '🎉', '🤝', '😉', '🤔', '😅', '👏', '💯', '🚀', '📌']

const VisaPicker = ({ onPick, onClose }) => {
  const [kind, setKind] = useState('approve')
  const presets = deadlinePresets()
  return (
    <div className="px-3 pt-3 pb-1 border-b border-line">
      <div className="flex items-center justify-between mb-2">
        <p className="text-[13px] font-bold">Виза на сообщение</p>
        <button type="button" onClick={onClose} className="text-[13px] text-muted hover:text-fg cursor-pointer">Закрыть</button>
      </div>
      <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-raised mb-2.5" role="radiogroup">
        {[['approve', 'Согласовать'], ['ack', 'Ознакомиться']].map(([k, label]) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={kind === k}
            onClick={() => setKind(k)}
            className={`h-8 rounded-lg text-[13px] font-semibold cursor-pointer transition ${kind === k ? 'bg-panel shadow-[var(--bubble-shadow)] text-fg' : 'text-muted'}`}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="text-[12px] text-muted mb-1.5">Срок</p>
      <div className="flex flex-wrap gap-1.5 mb-2">
        {presets.map((p) => (
          <button
            key={p.label}
            type="button"
            onClick={() => onPick({ kind, deadline: p.value })}
            className="h-8 px-3 rounded-full border border-line text-[13px] font-semibold hover:border-accent hover:text-accent-ink cursor-pointer"
          >
            {p.label}
          </button>
        ))}
      </div>
    </div>
  )
}

const Composer = ({ chatId, replyTo, editing, onCancel, onSend, onEdit, onTyping, attachFile, setAttachFile, disabledReason, allowVisa, isGroup }) => {
  const [text, setText] = useState('')
  const [confidential, setConfidential] = useState(false)
  const [emojiOpen, setEmojiOpen] = useState(false)
  const [visa, setVisa] = useState(null)
  const [visaOpen, setVisaOpen] = useState(false)
  const areaRef = useRef(null)
  const fileRef = useRef(null)
  const lastTyping = useRef(0)
  const draftKey = `bastion.draft.${chatId}`
  const preview = useMemo(() => (attachFile?.type.startsWith('image/') ? URL.createObjectURL(attachFile) : null), [attachFile])
  useEffect(() => () => preview && URL.revokeObjectURL(preview), [preview])

  // Черновики для каждого чата — как в Telegram.
  useEffect(() => {
    try {
      setText(localStorage.getItem(draftKey) || '')
    } catch { setText('') }
    setConfidential(false)
    setVisa(null)
  }, [draftKey])

  useEffect(() => {
    if (editing) {
      setText(editing.text || '')
      areaRef.current?.focus()
    }
  }, [editing])

  useEffect(() => {
    if (replyTo) areaRef.current?.focus()
  }, [replyTo])

  useEffect(() => {
    const el = areaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`
  }, [text])

  const saveDraft = (value) => {
    try {
      if (!editing) value ? localStorage.setItem(draftKey, value) : localStorage.removeItem(draftKey)
    } catch { /* ignore */ }
  }

  const change = (e) => {
    setText(e.target.value)
    saveDraft(e.target.value)
    const now = Date.now()
    if (e.target.value && now - lastTyping.current > 4000) {
      lastTyping.current = now
      onTyping()
    }
  }

  const submit = () => {
    const clean = text.trim()
    if (editing) {
      if (clean && clean !== editing.text) onEdit(editing, clean)
      else onCancel()
      setText('')
      return
    }
    if (!clean && !attachFile) return
    onSend({ text: clean, file: attachFile, confidential, visa })
    setText('')
    saveDraft('')
    setAttachFile(null)
    setConfidential(false)
    setVisa(null)
    lastTyping.current = 0
  }

  const onKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      submit()
    }
    if (e.key === 'Escape' && (editing || replyTo)) onCancel()
  }

  const onPaste = (e) => {
    const file = [...(e.clipboardData?.files || [])][0]
    if (file) {
      e.preventDefault()
      setAttachFile(file)
    }
  }

  if (disabledReason) {
    return <div className="shrink-0 px-4 py-4 text-center text-sm text-muted bg-panel border-t border-line safe-bottom">{disabledReason}</div>
  }

  const banner = editing || replyTo
  const canSend = text.trim() || attachFile

  return (
    <div className="shrink-0 px-2 sm:px-4 pt-2 pb-2 safe-bottom">
      <div className="max-w-3xl mx-auto">
        <div className="bg-panel rounded-2xl shadow-[var(--shadow)] border border-line overflow-hidden">
          {banner && (
            <div className="flex items-center gap-3 px-3 pt-2.5">
              <Icon name={editing ? 'edit' : 'reply'} className="w-5 h-5 text-accent-ink shrink-0" />
              <div className="flex-1 min-w-0 border-l-2 border-accent pl-2.5">
                <p className="text-[13px] font-bold text-accent-ink">{editing ? 'Редактирование' : `Ответ ${banner.sender?.display_name || ''}`}</p>
                <p className="text-[13px] text-muted truncate">{banner.text || banner.file?.name || 'Вложение'}</p>
              </div>
              <IconButton icon="x" label="Отменить" onClick={() => { onCancel(); if (editing) setText('') }} className="w-8 h-8" size="w-4 h-4" />
            </div>
          )}
          {attachFile && (
            <div className="flex items-center gap-3 px-3 pt-2.5">
              {preview ? (
                <img src={preview} alt="" className="w-11 h-11 rounded-lg object-cover" />
              ) : (
                <span className="w-11 h-11 rounded-lg bg-accent-soft text-accent-ink grid place-items-center"><Icon name="file" /></span>
              )}
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold truncate">{attachFile.name}</p>
                <p className="text-xs text-muted">{fileSize(attachFile.size)}</p>
              </div>
              <IconButton icon="x" label="Убрать файл" onClick={() => setAttachFile(null)} className="w-8 h-8" size="w-4 h-4" />
            </div>
          )}
          {visa && (
            <div className="flex items-center gap-3 px-3 pt-2.5">
              <span className="w-9 h-9 rounded-lg bg-accent-soft text-accent-ink grid place-items-center"><Icon name="stamp" className="w-[18px] h-[18px]" /></span>
              <div className="flex-1 min-w-0">
                <p className="text-[13px] font-bold text-accent-ink">{visa.kind === 'approve' ? 'Запрос согласования' : 'Запрос ознакомления'}</p>
                <p className="text-[13px] text-muted truncate">
                  {isGroup ? 'от всех участников группы' : 'от собеседника'}
                  {visa.deadline ? `, ${deadlineLabel(visa.deadline.toISOString())}` : ', без срока'}
                </p>
              </div>
              <IconButton icon="x" label="Убрать визу" onClick={() => setVisa(null)} className="w-8 h-8" size="w-4 h-4" />
            </div>
          )}
          {visaOpen && (
            <VisaPicker
              onPick={(v) => { setVisa(v); setVisaOpen(false); areaRef.current?.focus() }}
              onClose={() => setVisaOpen(false)}
            />
          )}
          {emojiOpen && (
            <div className="grid grid-cols-8 gap-1 px-2 pt-2">
              {EMOJI.map((e) => (
                <button key={e} type="button" className="h-9 rounded-lg hover:bg-hover text-xl cursor-pointer" onClick={() => { setText((t) => t + e); areaRef.current?.focus() }}>
                  {e}
                </button>
              ))}
            </div>
          )}
          <div className="flex items-end gap-0.5 px-1 py-1">
            <IconButton icon="smile" label="Эмодзи" active={emojiOpen} onClick={() => setEmojiOpen((v) => !v)} />
            <textarea
              ref={areaRef}
              rows={1}
              value={text}
              onChange={change}
              onKeyDown={onKeyDown}
              onPaste={onPaste}
              placeholder={visa ? 'Что нужно согласовать или прочитать?' : confidential ? 'Конфиденциальное сообщение…' : 'Сообщение'}
              className="flex-1 resize-none bg-transparent outline-none focus-visible:outline-none py-2.5 px-1 text-[15px] leading-[1.38] placeholder:text-faint max-h-[180px]"
              aria-label="Текст сообщения"
            />
            {!editing && (
              <>
                <IconButton
                  icon="lock"
                  label={confidential ? 'Конфиденциально: включено' : 'Отправить как конфиденциальное'}
                  onClick={() => setConfidential((v) => !v)}
                  className={confidential ? '!text-accent-ink !bg-accent-soft' : ''}
                />
                {allowVisa && (
                  <IconButton icon="stamp" label="Запросить визу" active={!!visa || visaOpen} onClick={() => setVisaOpen((v) => !v)} />
                )}
                <IconButton icon="clip" label="Прикрепить файл" onClick={() => fileRef.current?.click()} />
                <input
                  ref={fileRef}
                  type="file"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f) setAttachFile(f)
                    e.target.value = ''
                  }}
                />
              </>
            )}
            <button
              type="button"
              onClick={submit}
              disabled={!canSend && !editing}
              className="w-10 h-10 rounded-full grid place-items-center bg-accent text-accent-fg shrink-0 transition disabled:opacity-35 hover:brightness-110 cursor-pointer"
              aria-label={editing ? 'Сохранить' : 'Отправить'}
            >
              <Icon name={editing ? 'check' : 'send'} className="w-5 h-5" strokeWidth={2.1} />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

export default Composer

import { tr } from '../../lib/i18n.js'
/* eslint-disable react-refresh/only-export-components */
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../../lib/api'
import { devicePublicKey, e2eSupported, keyFingerprint } from '../../lib/e2e'
import { useApp } from '../../context/AppContext'
import { useChats } from '../../context/ChatsContext'
import { Modal } from '../ui/kit'
import Icon from '../ui/Icon'
import UserPicker from './UserPicker'

// Создать секретный чат с сотрудником: ключ этого устройства уходит на сервер,
// приватная часть остаётся в браузере.
export const useStartSecretChat = () => {
  const { toast } = useApp()
  const { upsertChat } = useChats()
  const navigate = useNavigate()
  return async (userId) => {
    if (!e2eSupported()) {
      toast(tr("Браузер не поддерживает шифрование WebCrypto"), 'error')
      return
    }
    try {
      const chat = await api.post('/api/chats/secret', { user_id: userId, public_key: await devicePublicKey() })
      upsertChat(chat)
      navigate(`/c/${chat.id}`)
    } catch (e) {
      toast(e.message, 'error')
    }
  }
}

export const SecretChatModal = ({ open, onClose }) => {
  const start = useStartSecretChat()
  return (
    <Modal open={open} onClose={onClose} title={tr("Новый секретный чат")}>
      <div className="flex gap-3 p-3 mb-3 rounded-xl bg-ok/10 text-[13.5px] leading-snug">
        <Icon name="lock" className="w-5 h-5 text-ok shrink-0 mt-0.5" />
        <span>
          {tr("Сообщения шифруются на вашем устройстве и расшифровываются только на устройстве собеседника. Сервер компании видит лишь шифротекст. Чат привязан к этому браузеру: на другом устройстве его не прочитать.")}
        </span>
      </div>
      <UserPicker
        single
        selected={[]}
        onToggle={(u) => {
          onClose()
          start(u.id)
        }}
      />
    </Modal>
  )
}

// Отпечаток ключей: если у обоих участников он одинаковый — посредника нет.
export const SecretFingerprint = ({ secret }) => {
  const [fp, setFp] = useState(null)
  useEffect(() => {
    if (!secret?.init_key || !secret?.peer_key) return
    keyFingerprint(secret.init_key, secret.peer_key).then(setFp).catch(() => {})
  }, [secret?.init_key, secret?.peer_key])

  return (
    <div className="px-4 py-4 border-t border-line">
      <p className="flex items-center gap-2 font-semibold">
        <Icon name="lock" className="w-[18px] h-[18px] text-ok" /> {tr("Ключ шифрования")}
      </p>
      {fp ? (
        <>
          <div className="grid grid-cols-8 gap-1 mt-3 text-[22px] text-center select-none" aria-label={tr("Отпечаток ключа")}>
            {fp.emoji.map((e, i) => (
              <span key={i}>{e}</span>
            ))}
          </div>
          <p className="mt-2 text-center font-mono text-[13px] tracking-wider text-muted">{fp.code}</p>
          <p className="mt-2 text-[13px] text-muted leading-snug">
            {tr("Сравните эмодзи с экраном собеседника при встрече или по видеосвязи. Совпадают — переписку никто не перехватывает.")}
          </p>
        </>
      ) : (
        <p className="mt-2 text-[13px] text-muted">{tr("Отпечаток появится, когда собеседник откроет чат.")}</p>
      )}
    </div>
  )
}

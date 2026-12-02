import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import ChatList from '../components/chat/ChatList'
import ChatView from '../components/chat/ChatView'
import Icon from '../components/ui/Icon'
import { useApp } from '../context/AppContext'

const Home = () => {
  const { chatId } = useParams()
  const navigate = useNavigate()
  const { workspace } = useApp()
  const [jump, setJump] = useState(null)

  const openMessage = (cid, messageId) => {
    setJump({ chatId: cid, messageId })
    navigate(`/c/${cid}`)
  }

  return (
    <div className="flex-1 flex min-w-0 h-full">
      <div className={`${chatId ? 'hidden md:flex' : 'flex'} relative w-full md:w-[340px] lg:w-[380px] shrink-0 flex-col border-r border-line`}>
        <ChatList activeId={chatId} onOpenMessage={openMessage} />
      </div>
      <div className={`${chatId ? 'flex' : 'hidden md:flex'} flex-1 min-w-0`}>
        {chatId ? (
          <ChatView
            key={chatId}
            chatId={chatId}
            jumpTo={jump?.chatId === chatId ? jump.messageId : null}
            onJumpDone={() => setJump(null)}
          />
        ) : (
          <div className="flex-1 wallpaper-grid grid place-items-center p-8">
            <div className="max-w-sm text-center">
              <div className="w-16 h-16 mx-auto rounded-2xl bg-panel text-accent grid place-items-center shadow-[var(--shadow)]">
                <Icon name="shield" className="w-8 h-8" />
              </div>
              <p className="mt-4 text-lg font-extrabold">{workspace?.name}</p>
              <p className="mt-1 text-sm text-muted leading-relaxed">
                Выберите чат слева или найдите коллегу через поиск. Все сообщения и файлы хранятся зашифрованными на сервере компании.
              </p>
              {workspace?.secure_mode && (
                <p className="mt-4 inline-flex items-center gap-2 text-[13px] font-semibold text-seal bg-seal-soft rounded-full px-3 py-1.5">
                  <Icon name="eye" className="w-4 h-4" /> Защитный режим включён
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

export default Home

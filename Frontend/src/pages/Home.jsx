import { useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import ChatList from '../components/chat/ChatList'
import ChatView from '../components/chat/ChatView'
import Icon from '../components/ui/Icon'
import { useApp } from '../context/AppContext'
import { useChats } from '../context/ChatsContext'
import { Logo } from '../components/ui/kit'
import ChatBackdrop from '../components/chat/ChatBackdrop'

const Home = () => {
  const { chatId } = useParams()
  const [params, setParams] = useSearchParams()
  const jumpParam = params.get('m')
  const navigate = useNavigate()
  const { workspace, user } = useApp()
  const { pending } = useChats()
  const [jump, setJump] = useState(null)

  const openMessage = (cid, messageId) => {
    setJump({ chatId: cid, messageId })
    navigate(`/c/${cid}`)
  }

  return (
    <div className="flex-1 flex min-w-0 h-full">
      <div className={`${chatId ? 'hidden md:flex' : 'flex'} list-enter relative w-full md:w-[340px] lg:w-[380px] shrink-0 flex-col border-r border-line`}>
        <ChatList activeId={chatId} onOpenMessage={openMessage} />
      </div>
      <div className={`${chatId ? 'flex' : 'hidden md:flex'} flex-1 min-w-0`}>
        {chatId ? (
          <ChatView
            key={chatId}
            chatId={chatId}
            jumpTo={jump?.chatId === chatId ? jump.messageId : jumpParam ? Number(jumpParam) : null}
            onJumpDone={() => {
              setJump(null)
              if (jumpParam) setParams({}, { replace: true })
            }}
          />
        ) : (
          <div className="flex-1 relative isolate grid place-items-center p-8">
            <ChatBackdrop wallpaper={user.wallpaper} image={user.wallpaper_image} className="-z-10" />
            <div className="max-w-sm text-center">
              <Logo size={64} className="mx-auto shadow-[var(--shadow)]" />
              <p className="mt-5 font-display font-bold text-xl">{workspace?.name}</p>
              <p className="mt-2 text-sm text-muted leading-relaxed">
                Выберите чат слева или найдите коллегу через поиск. Сообщения и файлы хранятся зашифрованными на сервере компании.
              </p>
              <div className="mt-5 inline-flex flex-wrap justify-center gap-2">
                {pending.length > 0 && (
                  <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-accent-fg bg-accent rounded-full px-3 py-1.5">
                    <Icon name="stamp" className="w-4 h-4" /> Ждут вашей визы: {pending.length}
                  </span>
                )}
                {workspace?.secure_mode && (
                  <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-accent-ink bg-accent-soft rounded-full px-3 py-1.5">
                    <Icon name="eye" className="w-4 h-4" /> Защитный режим включён
                  </span>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

export default Home

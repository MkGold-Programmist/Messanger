import { lazy, Suspense, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import ChatList from '../components/chat/ChatList'
import ConversationArt from '../components/ui/ConversationArt'
import Icon from '../components/ui/Icon'
import { useApp } from '../context/AppContext'
import { useChats } from '../context/ChatsContext'
import { Spinner } from '../components/ui/kit'
import ChatBackdrop from '../components/chat/ChatBackdrop'

const ChatView = lazy(() => import('../components/chat/ChatView'))

const Home = () => {
  const { chatId } = useParams()
  const [params, setParams] = useSearchParams()
  const jumpParam = params.get('m')
  const navigate = useNavigate()
  const { workspace, user } = useApp()
  const { pending, chats } = useChats()
  const saved = chats.find((c) => c.is_saved)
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
          <Suspense fallback={<div className="flex-1 grid place-items-center"><Spinner /></div>}>
            <ChatView
              key={chatId}
              chatId={chatId}
              jumpTo={jump?.chatId === chatId ? jump.messageId : jumpParam ? Number(jumpParam) : null}
              onJumpDone={() => {
                setJump(null)
                if (jumpParam) setParams({}, { replace: true })
              }}
            />
          </Suspense>
        ) : (
          <div className="welcome flex-1 min-w-0 relative isolate grid place-items-center p-5 overflow-y-auto">
            <ChatBackdrop wallpaper={user.wallpaper} image={user.wallpaper_image} className="-z-10" />
            <div className="relative text-center max-w-[420px]">
              <ConversationArt className="w-[260px] max-w-full max-h-[30vh] mx-auto text-accent-ink" />
              <h1 className="font-display font-bold text-[30px] leading-tight mt-3 break-words">{workspace?.name || 'CompWork'}</h1>
              <p className="mt-2 text-muted">Выберите чат или начните новый разговор</p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
                <button type="button" className="welcome-action select-grad text-white glow-accent" onClick={() => navigate('/people')}>
                  <Icon name="edit" /> Написать
                </button>
                {saved && (
                  <button type="button" className="welcome-action bg-panel border border-line" onClick={() => navigate('/c/' + saved.id)}>
                    <Icon name="bookmark" className="text-accent-ink" /> Избранное
                  </button>
                )}
              </div>
              {pending.length > 0 && (
                <button type="button" onClick={() => openMessage(pending[0].chat_id, pending[0].id)} className="welcome-action mt-3 text-accent-ink bg-accent-soft">
                  <Icon name="stamp" /> Ждут вашей визы · {pending.length}
                </button>
              )}
              {workspace?.secure_mode && <p className="mt-4 text-sm text-muted inline-flex items-center gap-2"><Icon name="shield" /> Защитный режим включён</p>}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

export default Home

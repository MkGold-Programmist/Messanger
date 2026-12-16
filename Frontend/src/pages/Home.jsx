import { lazy, Suspense, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import ChatList from '../components/chat/ChatList'
import ConversationArt from '../components/ui/ConversationArt'
import Icon from '../components/ui/Icon'
import { useApp } from '../context/AppContext'
import { useChats } from '../context/ChatsContext'
import { Logo, Spinner } from '../components/ui/kit'
import Silk from '../components/ui/Silk'
import ChatBackdrop from '../components/chat/ChatBackdrop'
import './welcome.css'

const ChatView = lazy(() => import('../components/chat/ChatView'))

const Home = () => {
  const { chatId } = useParams()
  const [params, setParams] = useSearchParams()
  const jumpParam = params.get('m')
  const navigate = useNavigate()
  const { workspace, user } = useApp()
  const { pending, chats, unreadTotal } = useChats()
  const saved = chats.find((c) => c.is_saved)
  const firstName = user.display_name?.trim().split(/\s+/)[0]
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
          <div className="welcome cw-welcome flex-1 min-w-0 relative isolate overflow-y-auto">
            {user.wallpaper !== 'silk'
              ? <ChatBackdrop wallpaper={user.wallpaper} image={user.wallpaper_image} className="-z-10" />
              : <Silk />}
            <div className="cw-welcome-inner">
              <header className="cw-welcome-brand">
                <Logo size={32}/>
                <div><strong>Comfort</strong><small>{workspace?.name || 'Рабочее пространство'}</small></div>
              </header>
              <div className="cw-welcome-center">
                <div className="cw-welcome-card">
                  <div className="cw-welcome-illustration"><ConversationArt className="w-[220px] max-w-full mx-auto"/></div>
                  <h1 className="font-display">{firstName ? `Здравствуйте, ${firstName}` : 'Добро пожаловать'}</h1>
                  <p className="cw-welcome-description">Ваши разговоры, коллеги и рабочие решения — в одном месте.</p>
                  <div className="cw-welcome-actions">
                    <button type="button" className="welcome-action select-grad text-white" onClick={() => navigate('/people')}><Icon name="edit"/> Написать</button>
                    {saved && <button type="button" className="welcome-action bg-panel border border-line" onClick={()=>navigate('/c/'+saved.id)}><Icon name="bookmark" className="text-accent-ink"/> Избранное</button>}
                  </div>
              <div className="mt-3 flex flex-wrap justify-center gap-2">
                {[
                  ['mentions', 'mention', 'Упоминания', chats.filter(c => !c.is_archived && c.mentions > 0).length],
                  ['drafts', 'draft', 'Черновики', chats.filter(c => !c.is_archived && c.type !== 'secret' && c.draft?.trim()).length],
                ].filter(([, , , count]) => count > 0).map(([action, icon, label, count]) => (
                  <button key={action} type="button" className="welcome-action bg-panel border border-line" onClick={() => window.dispatchEvent(new CustomEvent('bastion:action', { detail: action }))}>
                    <Icon name={icon} /> {label} · {count}
                  </button>
                ))}
              </div>
                  <div className="cw-welcome-links">
                    <button type="button" onClick={()=>window.dispatchEvent(new Event('bastion:palette'))}><Icon name="search"/><span>Быстрый поиск</span><kbd>Ctrl K</kbd></button>
                    {pending.length>0 && <button type="button" onClick={()=>openMessage(pending[0].chat_id,pending[0].id)}><Icon name="stamp"/><span>Ждут вашей визы</span><b>{pending.length}</b></button>}
                  </div>
                </div>
                <p className="cw-welcome-hint">{unreadTotal>0?`Непрочитанных сообщений: ${unreadTotal}`:'Выберите чат слева, чтобы продолжить общение.'}</p>
              </div>
              <footer className="cw-welcome-footer">
                {workspace?.secure_mode ? <><Icon name="shield"/> Защитный режим включён</> : <><Icon name="chat"/> Корпоративное общение</>}
              </footer>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

export default Home

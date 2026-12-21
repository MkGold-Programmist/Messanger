import { tr } from '../lib/i18n.js'
import { lazy, Suspense, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import ChatList from '../components/chat/ChatList'
import ConversationArt from '../components/ui/ConversationArt'
import Icon from '../components/ui/Icon'
import { useApp } from '../context/AppContext'
import { useChats } from '../context/ChatsContext'
import ChatSkeleton from '../components/chat/ChatSkeleton'
import { Logo } from '../components/ui/kit'
import Silk from '../components/ui/Silk'
import ChatBackdrop from '../components/chat/ChatBackdrop'
import FocusAgenda from '../components/work/FocusAgenda'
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
      <div className={`${chatId ? 'hidden md:flex' : 'flex'} list-enter relative w-full md:w-[304px] lg:w-[356px] xl:w-[388px] shrink-0 flex-col border-r border-line`}>
        <ChatList activeId={chatId} onOpenMessage={openMessage} />
      </div>
      <div className={`${chatId ? 'flex' : 'hidden md:flex'} flex-1 min-w-0`}>
        {chatId ? (
          <Suspense fallback={<ChatSkeleton />}>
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
                <div><strong>CompWork</strong><small>{workspace?.name || tr("Рабочее пространство")}</small></div>
              </header>
              <div className="cw-welcome-center">
                <div className="cw-welcome-card">
                  <div className="cw-welcome-illustration"><ConversationArt className="w-[220px] max-w-full mx-auto"/></div>
                  <h1 className="font-display">{firstName ? tr('Здравствуйте, {name}', { name: firstName }) : tr("Добро пожаловать")}</h1>
                  <p className="cw-welcome-description">{tr("Ваши разговоры, коллеги и рабочие решения — в одном месте.")}</p>
                  <div className="cw-welcome-actions">
                    <button type="button" className="welcome-action select-grad text-white" onClick={() => navigate('/people')}><Icon name="edit"/> {tr("Написать")}</button>
                    {saved && <button type="button" className="welcome-action bg-panel border border-line" onClick={()=>navigate('/c/'+saved.id)}><Icon name="bookmark" className="text-accent-ink"/> {tr("Избранное")}</button>}
                  </div>
                  <div className="cw-welcome-links">
<button type="button" onClick={() => navigate("/work")}><Icon name="briefcase"/><span>{tr("Мой рабочий день")}</span></button>
<button type="button" onClick={() => navigate("/calendar")}><Icon name="calendar"/><span>{tr("Встречи и календарь")}</span></button>
                    <button type="button" onClick={()=>window.dispatchEvent(new Event('bastion:palette'))}><Icon name="search"/><span>{tr("Быстрый поиск")}</span><kbd>Ctrl K</kbd></button>
                    {pending.length>0 && <button type="button" onClick={()=>openMessage(pending[0].chat_id,pending[0].id)}><Icon name="stamp"/><span>{tr("Ждут вашей визы")}</span><b>{pending.length}</b></button>}
                  </div>
                </div>
                <FocusAgenda />
                <section className="cw-resume" aria-label={tr("Продолжить общение")}><div className="cw-resume-heading"><h2>{tr("Продолжить общение")}</h2><span>{unreadTotal} {tr("непрочитанных")}</span></div>{chats.filter(c => !c.is_archived && !c.is_saved).slice(0,4).map(c => <button type="button" className="cw-resume-row" key={c.id} onClick={() => navigate("/c/" + c.id)}><span className="cw-resume-avatar" aria-hidden="true">{(c.title || "?").slice(0,1)}</span><span className="cw-resume-title">{c.title || tr("Чат")}</span>{c.unread_count > 0 && <span className="cw-resume-count">{c.unread_count}</span>}</button>)}</section>
<p className="cw-welcome-hint">{unreadTotal>0?tr('Непрочитанных сообщений: {count}', { count: unreadTotal }):tr("Выберите чат слева, чтобы продолжить общение.")}</p>
              </div>
              <footer className="cw-welcome-footer">
                {workspace?.secure_mode ? <><Icon name="shield"/> {tr("Защитный режим включён")}</> : <><Icon name="chat"/> {tr("Корпоративное общение")}</>}
              </footer>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

export default Home

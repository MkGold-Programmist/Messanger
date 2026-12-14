import Silk from '../components/ui/Silk'
import ConversationArt from '../components/ui/ConversationArt'
import { Logo } from '../components/ui/kit'
import Icon from '../components/ui/Icon'

const AuthFrame = ({ workspaceName, title, subtitle, children }) => (
  <div className="min-h-dvh flex bg-panel">
    <aside className="auth-cover relative overflow-hidden isolate hidden lg:flex w-[46%] max-w-[720px] flex-col justify-between gap-6 p-12 text-white">
      <Silk />
      <div className="flex items-center gap-3">
        <Logo size={46} inverted />
        <div>
          <p className="font-brand font-bold text-lg leading-tight">CompWork</p>
          <p className="text-sm text-white/85">{workspaceName || 'Корпоративный мессенджер'}</p>
        </div>
      </div>
      <div className="mx-auto max-w-md">
        <ConversationArt className="mx-auto mb-7 w-[230px] max-h-[26vh] text-white" />
        <h1 className="font-display font-bold text-[clamp(36px,3.6vw,58px)] leading-[1.07]">Свои разговоры — за своими стенами.</h1>
        <p className="mt-5 text-[17px] leading-relaxed text-white/85">Обсуждайте проекты, ставьте задачи и согласовывайте решения в чате команды.</p>
      </div>
      <div className="flex items-center gap-2 text-sm text-white/90">
        <Icon name="shield" /> Доступ по приглашению компании
      </div>
    </aside>

    <section className="auth-stage flex-1 flex items-center justify-center p-4 sm:p-10 relative isolate overflow-hidden">
      <div className="auth-card w-full max-w-[440px] animate-pop border rounded-[28px] px-6 py-8 sm:px-10 sm:py-10">
        <div className="lg:hidden flex items-center gap-3 mb-8">
          <Logo size={44} />
          <div>
            <p className="font-brand font-bold text-lg leading-tight">Comp<span className="text-accent-ink">Work</span></p>
            <p className="text-sm text-muted">{workspaceName || 'Корпоративный мессенджер'}</p>
          </div>
        </div>
        <h2 className="font-display font-bold text-[28px]">{title}</h2>
        {subtitle && <p className="text-muted mt-2 mb-8">{subtitle}</p>}
        {children}
      </div>
    </section>
  </div>
)

export default AuthFrame

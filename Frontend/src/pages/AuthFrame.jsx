import { tr } from '../lib/i18n.js'
import LanguageSelect from '../components/ui/LanguageSelect'
import Silk from '../components/ui/Silk'
import ConversationArt from '../components/ui/ConversationArt'
import { Logo } from '../components/ui/kit'
import Icon from '../components/ui/Icon'
import './auth.css'

const AuthFrame = ({ workspaceName, title, subtitle, children, mode }) => (
  <div className="cw-auth min-h-dvh flex bg-panel" data-mode={mode}>
    <aside className="auth-cover cw-auth-cover relative overflow-hidden isolate hidden lg:flex w-[46%] max-w-[720px] flex-col justify-between gap-6 p-12 text-white">
      <Silk />
      <div className="cw-auth-brand flex items-center gap-3">
        <Logo size={46} inverted />
        <div className="min-w-0">
          <p className="font-brand font-bold text-lg leading-tight">CompWork</p>
          <p className="text-sm text-white/85 break-words">{workspaceName || tr("Корпоративный мессенджер")}</p>
        </div>
      </div>
      <div className="cw-auth-story mx-auto max-w-md">
        <ConversationArt className="mx-auto mb-7 w-[230px] max-h-[26vh] text-white" />
        <h2 className="font-display font-bold text-[clamp(36px,3.6vw,58px)] leading-[1.07]">{tr("Свои разговоры — за своими стенами.")}</h2>
        <p className="mt-5 text-[17px] leading-relaxed text-white/85">{tr("Обсуждайте проекты, ставьте задачи и согласовывайте решения в чате команды.")}</p>
      </div>
      <div className="cw-auth-trust flex items-center gap-2 text-sm text-white/90">
        <Icon name="shield" /> {tr("Доступ по приглашению компании")}
      </div>
    </aside>

    <main className="auth-stage flex-1 flex items-center justify-center p-4 sm:p-10 relative isolate overflow-hidden">
      <div className="auth-card cw-auth-card w-full max-w-[440px] border rounded-[28px] px-6 py-8 sm:px-10 sm:py-10">
        <div className="cw-auth-brand lg:hidden flex items-center gap-3 mb-8">
          <Logo size={44} />
          <div>
            <p className="font-brand font-bold text-lg leading-tight">Comp<span className="text-accent-ink">Work</span></p>
            <p className="text-sm text-muted break-words">{workspaceName || tr("Корпоративный мессенджер")}</p>
          </div>
        </div>
        <LanguageSelect />
        <h1 className="font-display font-bold text-[28px]">{title}</h1>
        {subtitle && <p className="text-muted mt-2 mb-8">{subtitle}</p>}
        {children}
      </div>
    </main>
  </div>
)

export default AuthFrame

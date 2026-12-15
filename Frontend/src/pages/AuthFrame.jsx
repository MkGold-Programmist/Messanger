import { Logo } from '../components/ui/kit'
import Icon from '../components/ui/Icon'
import './auth.css'

const Brand = ({ workspaceName }) => (
  <div className="cw-auth-brand">
    <Logo size={48} />
    <div className="min-w-0">
      <p className="font-brand font-bold cw-auth-wordmark">CompWork</p>
      <p className="cw-auth-company">{workspaceName || 'Корпоративный мессенджер'}</p>
    </div>
  </div>
)

const WorkspacePreview = () => (
  <div className="cw-auth-preview" aria-hidden="true">
    <div className="cw-preview-header">
      <span className="cw-preview-avatar"><Icon name="users" /></span>
      <div><strong>Команда проекта</strong><small>Рабочий чат</small></div>
      <span className="cw-preview-status"><i /> В работе</span>
    </div>
    <div className="cw-preview-body">
      <div className="cw-preview-message cw-preview-in"><small>Обсуждение</small>Коллеги, готовы к запуску?</div>
      <div className="cw-preview-message cw-preview-out">Да, всё согласовано! <span>✓✓</span></div>
      <div className="cw-preview-task"><Icon name="check" /><div><strong>Решение принято</strong><small>Все на одной волне</small></div></div>
    </div>
    <div className="cw-preview-caption"><span /><span /><span /> <i /></div>
  </div>
)

const AuthFrame = ({ workspaceName, title, subtitle, children, mode }) => (
  <div className="cw-auth" data-mode={mode}>
    <aside className="cw-auth-cover">
      <Brand workspaceName={workspaceName} />
      <div className="cw-auth-hero">
        <div className="cw-auth-eyebrow"><span /> Пространство для команды</div>
        <h2>Вся команда.<br /><em>В одном диалоге.</em></h2>
        <p>Обсуждайте проекты, ставьте задачи и согласовывайте решения там, где работает ваша команда.</p>
        <WorkspacePreview />
      </div>
      <div className="cw-auth-cover-footer"><Icon name="shield" /> Закрытое рабочее пространство</div>
    </aside>
    <main className="cw-auth-stage">
      <div className="cw-auth-mobile-brand"><Brand workspaceName={workspaceName} /></div>
      <div className="cw-auth-card">
        <header className="cw-auth-heading">
          <div className="cw-auth-kicker"><span /> {mode === 'register' ? 'Присоединение к команде' : 'Рабочий аккаунт'}</div>
          <h1 className="font-display">{title}</h1>
          {subtitle && <p>{subtitle}</p>}
        </header>
        <div className="cw-auth-content">{children}</div>
      </div>
      <footer className="cw-auth-stage-footer"><Icon name="shield" /> Доступ к пространству — по правилам компании.</footer>
    </main>
  </div>
)

export default AuthFrame

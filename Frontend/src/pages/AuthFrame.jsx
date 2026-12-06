import { Logo } from '../components/ui/kit'

const FACTS = [
  ['Шифрование в базе', 'В базе данных лежит только шифротекст — утечка дампа ничего не раскроет.'],
  ['Вход по приглашению', 'Без кода компании посторонний не зарегистрируется.'],
  ['Подпись на каждом экране', 'Водяной знак с именем зрителя показывает, откуда утёк скриншот.'],
  ['Визы на сообщениях', 'Согласование и «ознакомлен» — прямо в переписке, со сроком и штампом.'],
]

// Общая рамка входа/регистрации: красное полотно слева, форма справа.
const AuthFrame = ({ workspaceName, title, subtitle, children }) => (
  <div className="min-h-dvh flex bg-panel">
    <aside className="hidden lg:flex w-[46%] max-w-[600px] flex-col justify-between p-12 bg-rail text-white relative overflow-hidden isolate">
      {/* Красная пломба уходит за край полотна — единственный яркий акцент экрана */}
      <svg viewBox="0 0 24 24" className="absolute -right-48 -bottom-56 w-[560px] h-[560px] text-[var(--auth-seal)] -z-10 auth-seal" aria-hidden="true">
        <path d="M12 2.3 19.8 5.2V11c0 4.7-3.2 8.6-7.8 10.5C7.4 19.6 4.2 15.7 4.2 11V5.2Z M9.6 7.4H14.4A2 2 0 0 1 16.4 9.4V11.6A2 2 0 0 1 14.4 13.6H11.4L8.9 15.6V13.45A2 2 0 0 1 7.6 11.6V9.4A2 2 0 0 1 9.6 7.4Z M9.1 10.5a.8.8 0 1 0 1.6 0a.8.8 0 1 0-1.6 0Z M11.2 10.5a.8.8 0 1 0 1.6 0a.8.8 0 1 0-1.6 0Z M13.3 10.5a.8.8 0 1 0 1.6 0a.8.8 0 1 0-1.6 0Z" fill="currentColor" fillRule="evenodd" />
      </svg>
      <div className="relative flex items-center gap-3">
        <Logo size={44} tone="rail" />
        <div>
          <p className="font-brand font-bold text-lg leading-tight">CompWork</p>
          <p className="text-sm text-white/75">{workspaceName || 'корпоративный мессенджер'}</p>
        </div>
      </div>
      <div className="relative">
        <h1 className="font-brand font-bold text-[44px] leading-[1.05] max-w-[12ch]">Свои разговоры — за своими стенами.</h1>
        <dl className="mt-10 grid grid-cols-2 gap-x-8 gap-y-6 max-w-md">
          {FACTS.map(([t, d]) => (
            <div key={t} className="border-t border-white/25 pt-3">
              <dt className="font-semibold">{t}</dt>
              <dd className="text-sm text-white/75 mt-1 leading-snug">{d}</dd>
            </div>
          ))}
        </dl>
      </div>
      <p className="relative text-xs text-white/60">Ваш сервер. Ваша база. Ваши ключи шифрования.</p>
    </aside>

    <section className="auth-stage flex-1 flex items-center justify-center p-4 sm:p-10 relative isolate overflow-hidden">
      <div className="w-full max-w-[440px] animate-pop glass-strong border border-glass rounded-[28px] px-6 py-8 sm:px-10 sm:py-10">
        <div className="lg:hidden flex items-center gap-3 mb-10">
          <Logo size={44} />
          <div>
            <p className="font-brand font-bold text-lg leading-tight">Comp<span className="text-accent-ink">Work</span></p>
            <p className="text-sm text-muted">{workspaceName || 'корпоративный мессенджер'}</p>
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

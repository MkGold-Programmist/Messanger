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
    <aside className="hidden lg:flex w-[46%] max-w-[600px] flex-col justify-between p-12 bg-accent text-white relative overflow-hidden">
      {/* Крупный знак уходит за край — как водяной знак на бланке */}
      <svg viewBox="0 0 24 24" className="absolute -right-24 -bottom-28 w-[520px] h-[520px] text-white/[0.09]" aria-hidden="true">
        <path d="M4 4h3v3h3.5V4h3v3H17V4h3v11a2 2 0 0 1-2 2h-8l-4.5 3.5V17H6a2 2 0 0 1-2-2Z" fill="currentColor" />
      </svg>
      <div className="relative flex items-center gap-3">
        <Logo size={44} inverted />
        <div>
          <p className="font-display font-bold text-lg leading-tight">Bastion</p>
          <p className="text-sm text-white/75">{workspaceName || 'корпоративный мессенджер'}</p>
        </div>
      </div>
      <div className="relative">
        <h1 className="font-display font-bold text-[44px] leading-[1.05] max-w-[12ch]">Свои разговоры — за своими стенами.</h1>
        <dl className="mt-10 grid grid-cols-2 gap-x-8 gap-y-6 max-w-md">
          {FACTS.map(([t, d]) => (
            <div key={t} className="border-t border-white/35 pt-3">
              <dt className="font-semibold">{t}</dt>
              <dd className="text-sm text-white/75 mt-1 leading-snug">{d}</dd>
            </div>
          ))}
        </dl>
      </div>
      <p className="relative text-xs text-white/60">Ваш сервер. Ваша база. Ваши ключи шифрования.</p>
    </aside>

    <section className="flex-1 flex items-center justify-center p-5 sm:p-10 bg-bg lg:bg-panel">
      <div className="w-full max-w-[400px] animate-pop">
        <div className="lg:hidden flex items-center gap-3 mb-10">
          <Logo size={44} />
          <div>
            <p className="font-display font-bold text-lg leading-tight">Bastion</p>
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

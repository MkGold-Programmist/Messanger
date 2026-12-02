import Icon from '../components/ui/Icon'

const FACTS = [
  { icon: 'lock', title: 'Сообщения зашифрованы в базе', text: 'В базе данных лежит только шифротекст — утечка дампа ничего не раскроет.' },
  { icon: 'door', title: 'Вход только по приглашению', text: 'Посторонний не зарегистрируется без кода компании.' },
  { icon: 'eye', title: 'Каждый снимок подписан', text: 'Водяной знак с именем зрителя показывает источник утечки.' },
]

// Общая рамка для входа и регистрации.
const AuthFrame = ({ workspaceName, title, subtitle, children }) => (
  <div className="min-h-dvh flex bg-bg">
    <aside className="hidden lg:flex w-[44%] max-w-[560px] flex-col justify-between p-12 bg-panel border-r border-line relative overflow-hidden">
      <div className="absolute inset-0 wallpaper-blueprint opacity-70" aria-hidden="true" />
      <div className="relative flex items-center gap-3">
        <div className="w-11 h-11 rounded-2xl bg-accent text-accent-fg grid place-items-center">
          <Icon name="shield" className="w-6 h-6" />
        </div>
        <div>
          <p className="font-extrabold text-lg leading-tight">Bastion</p>
          <p className="text-sm text-muted">{workspaceName || 'Корпоративный мессенджер'}</p>
        </div>
      </div>
      <div className="relative">
        <h1 className="text-[40px] leading-[1.08] font-extrabold tracking-tight max-w-md">Переписка компании остаётся внутри компании.</h1>
        <ul className="mt-10 space-y-6 max-w-sm">
          {FACTS.map((f) => (
            <li key={f.title} className="flex gap-4">
              <span className="w-10 h-10 shrink-0 rounded-xl bg-accent/12 text-accent grid place-items-center">
                <Icon name={f.icon} />
              </span>
              <span>
                <span className="block font-bold">{f.title}</span>
                <span className="block text-sm text-muted mt-0.5">{f.text}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
      <p className="relative text-xs text-faint">Ваш сервер. Ваша база. Ваши ключи шифрования.</p>
    </aside>

    <section className="flex-1 flex items-center justify-center p-5 sm:p-10">
      <div className="w-full max-w-[400px] animate-pop">
        <div className="lg:hidden flex items-center gap-3 mb-8">
          <div className="w-11 h-11 rounded-2xl bg-accent text-accent-fg grid place-items-center">
            <Icon name="shield" className="w-6 h-6" />
          </div>
          <div>
            <p className="font-extrabold text-lg leading-tight">Bastion</p>
            <p className="text-sm text-muted">{workspaceName || 'Корпоративный мессенджер'}</p>
          </div>
        </div>
        <h2 className="text-[28px] font-extrabold tracking-tight">{title}</h2>
        {subtitle && <p className="text-muted mt-1.5 mb-7">{subtitle}</p>}
        {children}
      </div>
    </section>
  </div>
)

export default AuthFrame

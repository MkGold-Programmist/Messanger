import { Logo } from '../components/ui/kit'
import './auth.css'

function Signature({ workspaceName }) {
  return <div className="comfort-signature">
    <Logo size={44} />
    <div><strong>Comfort</strong><span>{workspaceName || 'Корпоративный мессенджер'}</span></div>
  </div>
}

export default function AuthFrame({ workspaceName, title, subtitle, children }) {
  return <main className="comfort-auth">
    <aside className="comfort-cover">
      <Signature workspaceName={workspaceName} />
      <svg className="comfort-print" viewBox="0 0 500 450" aria-hidden="true">
        <defs><linearGradient id="comfort-ribbon" x1="0" y1="0" x2=".8" y2="1"><stop stopColor="#ecddff"/><stop offset=".48" stopColor="#ba9df6"/><stop offset=".75" stopColor="#8162b4"/><stop offset="1" stopColor="#b4e9d9"/></linearGradient></defs>
        <g transform="rotate(-12 250 225)">
          <path d="M375 132C302 34 121 61 98 194c-9 54 10 102 49 132l-16 61 87-34c67 11 129-15 164-72" fill="none" stroke="url(#comfort-ribbon)" strokeWidth="58" strokeLinejoin="round"/>
          <path d="M361 123C282 47 145 78 119 186" fill="none" stroke="#eee2ff" strokeOpacity=".65" strokeWidth="2"/>
          <circle className="comfort-dot" cx="383" cy="208" r="26" fill="#9ef0cf"/>
        </g>
      </svg>
      <div className="comfort-caption"><p>Рабочее пространство</p><h2>{workspaceName || 'Команда в Comfort'}</h2></div>
    </aside>
    <section className="comfort-form">
      <header><Signature workspaceName={workspaceName}/></header>
      <div className="comfort-fields">
        <h1>{title}</h1>
        {subtitle && <p className="comfort-subtitle">{subtitle}</p>}
        {children}
      </div>
    </section>
  </main>
}

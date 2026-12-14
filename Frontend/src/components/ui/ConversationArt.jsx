// Общая иллюстрация для входа и начала работы. Основной цвет берём из профиля.
const ConversationArt = ({ className }) => (
  <svg viewBox="0 0 360 230" className={className} aria-hidden="true">
    <defs>
      <linearGradient id="cw-ink" x2=".7" y2="1">
        <stop stopColor="color-mix(in oklab, var(--accent) 60%, #ffbd92)" />
        <stop offset=".54" stopColor="var(--accent)" />
        <stop offset="1" stopColor="color-mix(in oklab, var(--accent) 68%, #480741)" />
      </linearGradient>
      <linearGradient id="cw-paper" x2=".5" y2="1">
        <stop stopColor="white" /><stop offset="1" stopColor="#e2e7ff" />
      </linearGradient>
      <linearGradient id="cw-mint" x2=".75" y2="1">
        <stop stopColor="#64f1cd" /><stop offset="1" stopColor="#049e84" />
      </linearGradient>
    </defs>
    <g fill="none" stroke="currentColor" opacity=".3">
      <ellipse cx="182" cy="121" rx="162" ry="66" transform="rotate(-17 182 121)" strokeDasharray="4 6" />
      <ellipse cx="182" cy="112" rx="143" ry="78" transform="rotate(23 182 112)" />
    </g>
    <g transform="rotate(12 220 95)" style={{ filter: 'drop-shadow(0 10px 10px #3815662e)' }}>
      <path d="M148 83Q148 32 198 32H248Q296 32 296 80V94Q296 115 279 130L284 152Q285 158 278 155L248 141H193Q148 141 148 94Z" fill="#acb5ed"/>
      <path d="M148 78Q148 27 198 27H248Q296 27 296 75V89Q296 110 279 125L284 147Q285 153 278 150L248 136H193Q148 136 148 89Z" fill="url(#cw-paper)" stroke="white"/>
      <path d="M200 64H260M220 82H254" stroke="#8899d7" strokeLinecap="round" strokeWidth="9" />
    </g>
    <g transform="rotate(-10 148 126)" style={{ filter: 'drop-shadow(0 14px 14px #6c0a3633)' }}>
      <path d="M65 116Q65 65 119 65H173Q229 65 229 117V134Q229 186 175 186H123L84 204Q78 206 79 199L85 173Q65 158 65 134Z" fill="url(#cw-ink)" />
      <path d="M70 115Q71 70 120 70H169" stroke="white" opacity=".4" strokeWidth="3" fill="none" strokeLinecap="round" />
      <g fill="white"><circle cx="111" cy="124" r="10"/><circle cx="147" cy="124" r="10"/><circle cx="183" cy="124" r="10"/></g>
    </g>
    <g transform="translate(239 172) rotate(9)">
      <circle r="30" fill="url(#cw-mint)" stroke="#b5ffe9" strokeWidth="2"/>
      <path d="m-13 0 9 9 17-19" fill="none" stroke="white" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round"/>
    </g>
    <path fill="#ffb23e" d="M81 21Q84 40 102 42Q84 45 81 63Q78 45 60 42Q78 40 81 21M311 133Q313 145 325 147Q313 149 311 161Q309 149 297 147Q309 145 311 133"/>
    <circle cx="39" cy="133" r="7" fill="#8b79ff"/><circle cx="290" cy="30" r="5" fill="#54dbcd"/>
  </svg>
)

export default ConversationArt

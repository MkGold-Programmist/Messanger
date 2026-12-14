import { useId } from 'react'

// Свет и тень разделены, чтобы блик смещался вместе с передней поверхностью.
export default function ConversationArt({ className = '' }) {
  const key = useId()
  const fill = (id) => `url(#${key}-${id})`
  return (
    <svg aria-hidden="true" className={`conversation-art ${className}`} viewBox="0 0 300 220" fill="none">
      <defs>
        <linearGradient id={key+'-back'} x2=".8" y2="1">
          <stop stopColor="var(--iris)"/>
          <stop offset=".56" stopColor="var(--accent)"/>
          <stop offset="1" stopColor="var(--ocean)"/>
        </linearGradient>
        <linearGradient id={key+'-face'} x1=".2" x2=".65" y2="1">
          <stop stopColor="white" stopOpacity=".85"/>
          <stop offset=".45" stopColor="var(--lens)" stopOpacity=".68"/>
          <stop offset=".83" stopColor="var(--lens)" stopOpacity=".92"/>
          <stop offset="1" stopColor="white" stopOpacity=".75"/>
        </linearGradient>
        <linearGradient id={key+'-rim'} x2=".3" y2="1">
          <stop stopColor="white"/><stop offset=".4" stopColor="white" stopOpacity=".23"/>
          <stop offset=".78" stopColor="white" stopOpacity=".82"/><stop offset="1" stopColor="#afceff"/>
        </linearGradient>
        <radialGradient id={key+'-gloss'} cx=".25" cy="0" r=".94">
          <stop stopColor="#fff" stopOpacity=".75"/>
          <stop offset=".7" stopColor="#fff" stopOpacity="0"/>
          <stop offset=".96" stopColor="#fff" stopOpacity=".12"/>
          <stop offset="1" stopColor="#fff" stopOpacity=".35"/>
        </radialGradient>
        <path id={key+'-shape'} d="M-85 0c0-39 36-67 85-67S85-39 85 0 48 67 0 67q-14 0-26-3-17 13-43 14c-5 0-6-3-3-7q10-11 13-23Q-85 28-85 0Z"/>
      </defs>
      <g className="bubble-rear">
        <g transform="translate(188 88) rotate(10) scale(-.92 .92)">
          <use href={'#'+key+'-shape'} fill={fill('back')} stroke={fill('rim')} strokeWidth="2"/>
          <use href={'#'+key+'-shape'} fill={fill('gloss')}/>
          <path d="M-43-15h78M-35 7h70" stroke="#fff" opacity=".88" strokeWidth="10" strokeLinecap="round"/>
        </g>
      </g>
      <g className="bubble-front">
        <g transform="translate(116 124) rotate(-8)">
          <use href={'#'+key+'-shape'} fill={fill('face')} stroke={fill('rim')} strokeWidth="2.6"/>
          <use href={'#'+key+'-shape'} fill={fill('gloss')}/>
          <path d="M-72-18Q-60-51-10-60" stroke="white" strokeWidth="3.5" strokeLinecap="round" opacity=".8"/>
          {[-32, 0, 32].map((x) => (
            <g key={x} className="conversation-dot" style={{ animationDelay: (x+32)*5+'ms' }}>
              <circle cx={x} cy="2" r="10" fill="white" opacity=".7"/>
              <circle cx={x} r="10" fill={fill('back')}/>
            </g>
          ))}
        </g>
      </g>
    </svg>
  )
}

import { memo } from 'react'
import { absoluteUrl } from '../../lib/api'
import { stickerByName } from '../../lib/stickers'

// «Бастик» — башенка с зубцами. Всё рисуется кодом: стикеры лёгкие и чёткие на любом экране.

const Eyes = ({ kind }) => {
  const L = 64
  const R = 96
  const Y = 84
  const ink = '#2b1d1f'
  switch (kind) {
    case 'happy':
      return (
        <g fill="none" stroke={ink} strokeWidth="5" strokeLinecap="round">
          <path d={`M${L - 8} ${Y + 3} Q${L} ${Y - 8} ${L + 8} ${Y + 3}`} />
          <path d={`M${R - 8} ${Y + 3} Q${R} ${Y - 8} ${R + 8} ${Y + 3}`} />
        </g>
      )
    case 'closed':
      return (
        <g fill="none" stroke={ink} strokeWidth="5" strokeLinecap="round">
          <path d={`M${L - 8} ${Y} Q${L} ${Y + 7} ${L + 8} ${Y}`} />
          <path d={`M${R - 8} ${Y} Q${R} ${Y + 7} ${R + 8} ${Y}`} />
        </g>
      )
    case 'wink':
      return (
        <g>
          <ellipse cx={L} cy={Y} rx="7" ry="8.5" fill={ink} />
          <circle cx={L + 2.5} cy={Y - 3} r="2.6" fill="#fff" />
          <path d={`M${R - 8} ${Y + 2} Q${R} ${Y - 7} ${R + 8} ${Y + 2}`} fill="none" stroke={ink} strokeWidth="5" strokeLinecap="round" />
        </g>
      )
    case 'heart':
      return (
        <g fill="#ff2d55">
          {[L, R].map((x) => (
            <path key={x} d={`M${x} ${Y + 9} C${x - 15} ${Y - 1} ${x - 8} ${Y - 13} ${x} ${Y - 4} C${x + 8} ${Y - 13} ${x + 15} ${Y - 1} ${x} ${Y + 9}Z`} />
          ))}
        </g>
      )
    case 'stars':
      return (
        <g fill="#ffd43b" stroke={ink} strokeWidth="2.5" strokeLinejoin="round">
          {[L, R].map((x) => (
            <path key={x} d={`M${x} ${Y - 11} L${x + 3.5} ${Y - 3} L${x + 11} ${Y - 2} L${x + 5} ${Y + 4} L${x + 7} ${Y + 12} L${x} ${Y + 7} L${x - 7} ${Y + 12} L${x - 5} ${Y + 4} L${x - 11} ${Y - 2} L${x - 3.5} ${Y - 3}Z`} />
          ))}
        </g>
      )
    case 'wide':
      return (
        <g>
          {[L, R].map((x) => (
            <g key={x}>
              <circle cx={x} cy={Y} r="11" fill="#fff" stroke={ink} strokeWidth="3" />
              <circle cx={x} cy={Y + 1} r="5.5" fill={ink} />
            </g>
          ))}
        </g>
      )
    case 'side':
      return (
        <g>
          {[L, R].map((x) => (
            <g key={x}>
              <ellipse cx={x} cy={Y} rx="7" ry="8.5" fill={ink} />
              <circle cx={x - 2.5} cy={Y - 4} r="2.4" fill="#fff" />
            </g>
          ))}
          <path d={`M${L - 9} ${Y - 14} L${L + 7} ${Y - 16}`} stroke={ink} strokeWidth="4" strokeLinecap="round" />
        </g>
      )
    case 'angry':
      return (
        <g>
          {[L, R].map((x) => (
            <ellipse key={x} cx={x} cy={Y + 2} rx="6.5" ry="7.5" fill={ink} />
          ))}
          <path d={`M${L - 11} ${Y - 12} L${L + 8} ${Y - 5}`} stroke={ink} strokeWidth="5" strokeLinecap="round" />
          <path d={`M${R + 11} ${Y - 12} L${R - 8} ${Y - 5}`} stroke={ink} strokeWidth="5" strokeLinecap="round" />
        </g>
      )
    case 'sad':
      return (
        <g>
          {[L, R].map((x) => (
            <g key={x}>
              <ellipse cx={x} cy={Y + 2} rx="7" ry="8" fill={ink} />
              <circle cx={x + 2.5} cy={Y - 1} r="2.5" fill="#fff" />
            </g>
          ))}
          <path d={`M${L - 10} ${Y - 9} L${L + 6} ${Y - 15}`} stroke={ink} strokeWidth="4" strokeLinecap="round" />
          <path d={`M${R + 10} ${Y - 9} L${R - 6} ${Y - 15}`} stroke={ink} strokeWidth="4" strokeLinecap="round" />
        </g>
      )
    default:
      return (
        <g>
          {[L, R].map((x) => (
            <g key={x}>
              <ellipse cx={x} cy={Y} rx="7" ry="8.5" fill={ink} />
              <circle cx={x + 2.5} cy={Y - 3} r="2.6" fill="#fff" />
            </g>
          ))}
        </g>
      )
  }
}

const Mouth = ({ kind }) => {
  const ink = '#2b1d1f'
  switch (kind) {
    case 'grin':
      return (
        <g>
          <path d="M66 100 Q80 122 94 100 Z" fill={ink} />
          <path d="M72 109 Q80 117 88 109 Q80 113 72 109Z" fill="#ff7b8a" />
        </g>
      )
    case 'teeth':
      return (
        <g>
          <path d="M64 99 Q80 124 96 99 Z" fill={ink} />
          <path d="M67 100 L93 100 L91 105 L69 105Z" fill="#fff" />
        </g>
      )
    case 'o':
      return <ellipse cx="80" cy="106" rx="6.5" ry="8" fill={ink} />
    case 'flat':
      return <path d="M70 105 L90 105" stroke={ink} strokeWidth="5" strokeLinecap="round" />
    case 'sad':
      return <path d="M68 110 Q80 98 92 110" fill="none" stroke={ink} strokeWidth="5" strokeLinecap="round" />
    case 'wobble':
      return <path d="M66 106 Q71 100 76 106 T86 106 T96 106" fill="none" stroke={ink} strokeWidth="4.5" strokeLinecap="round" />
    case 'tongue':
      return (
        <g>
          <path d="M68 101 Q80 114 92 101" fill="none" stroke={ink} strokeWidth="5" strokeLinecap="round" />
          <path d="M80 106 Q80 118 87 116 Q91 112 88 105Z" fill="#ff6b81" stroke={ink} strokeWidth="2.5" />
        </g>
      )
    default:
      return <path d="M68 101 Q80 114 92 101" fill="none" stroke={ink} strokeWidth="5" strokeLinecap="round" />
  }
}

// Ручки: позиции подобраны так, чтобы «читались» на маленьком размере.
const Arms = ({ pose, color }) => {
  const stroke = '#2b1d1f'
  const arm = (d, key) => <path key={key} d={d} fill="none" stroke={color} strokeWidth="13" strokeLinecap="round" />
  const outline = (d, key) => <path key={`o${key}`} d={d} fill="none" stroke={stroke} strokeWidth="18" strokeLinecap="round" />
  const hand = (cx, cy, key) => <circle key={key} cx={cx} cy={cy} r="8.5" fill={color} stroke={stroke} strokeWidth="2.5" />
  const pair = (paths, hands) => (
    <g>
      {paths.map((d, i) => outline(d, i))}
      {paths.map((d, i) => arm(d, i))}
      {hands.map(([x, y], i) => hand(x, y, `h${i}`))}
    </g>
  )
  switch (pose) {
    case 'wave':
      return (
        <g>
          {pair(['M40 112 Q30 122 33 132', 'M120 104 Q136 92 138 72'], [[33, 133], [138, 70]])}
          <path d="M146 60 q6 6 2 14 M152 70 q4 5 1 11" fill="none" stroke={stroke} strokeWidth="3" strokeLinecap="round" />
        </g>
      )
    case 'thumbs':
      return (
        <g>
          {pair(['M40 112 Q30 122 33 132', 'M120 112 Q134 108 138 96'], [[33, 133]])}
          <rect x="128" y="84" width="20" height="20" rx="7" fill={color} stroke={stroke} strokeWidth="2.5" />
          <rect x="132" y="66" width="9" height="22" rx="4.5" fill={color} stroke={stroke} strokeWidth="2.5" />
        </g>
      )
    case 'up':
      return pair(['M40 104 Q24 90 22 70', 'M120 104 Q136 90 138 70'], [[22, 68], [138, 68]])
    case 'hug':
      return pair(['M40 108 Q52 124 70 122', 'M120 108 Q108 124 90 122'], [[71, 122], [89, 122]])
    case 'point':
      return pair(['M40 112 Q30 122 33 132', 'M120 110 Q124 96 112 88'], [[33, 133], [110, 87]])
    case 'shrug':
      return pair(['M40 106 Q24 104 20 92', 'M120 106 Q136 104 140 92'], [[19, 90], [141, 90]])
    case 'facepalm':
      return pair(['M40 112 Q30 122 33 132', 'M120 112 Q118 96 100 84'], [[33, 133], [99, 82]])
    default:
      return pair(['M40 112 Q30 122 33 132', 'M120 112 Q130 122 127 132'], [[33, 133], [127, 133]])
  }
}

const Extra = ({ kind }) => {
  const ink = '#2b1d1f'
  switch (kind) {
    case 'confetti':
      return (
        <g>
          {[['#ffd43b', 18, 30, 20], ['#4dabf7', 140, 24, -25], ['#69db7c', 28, 58, 45], ['#ff8787', 136, 50, 10], ['#f783ac', 70, 14, -15], ['#ffd43b', 104, 10, 35]].map(([c, x, y, r], i) => (
            <rect key={i} x={x} y={y} width="9" height="5" rx="2" fill={c} transform={`rotate(${r} ${x} ${y})`} />
          ))}
        </g>
      )
    case 'hearts':
      return (
        <g fill="#ff4d6d" stroke={ink} strokeWidth="2">
          <path d="M136 40 c-8 -6 -2 -14 4 -9 c6 -5 12 3 4 9 l-4 4z" />
          <path d="M22 50 c-6 -5 -1 -11 3 -7 c4 -4 9 2 3 7 l-3 3z" />
        </g>
      )
    case 'sparkles':
      return (
        <g fill="#ffd43b" stroke={ink} strokeWidth="2">
          <path d="M136 36 l3 8 8 3 -8 3 -3 8 -3 -8 -8 -3 8 -3z" />
          <path d="M24 46 l2 5 5 2 -5 2 -2 5 -2 -5 -5 -2 5 -2z" />
        </g>
      )
    case 'tears':
      return (
        <g fill="#74c0fc" stroke={ink} strokeWidth="2">
          <path d="M48 90 q-10 10 -6 18 q8 2 8 -8z" />
          <path d="M112 90 q10 10 6 18 q-8 2 -8 -8z" />
        </g>
      )
    case 'tear':
      return <path d="M58 94 q-6 10 -1 14 q6 0 5 -8z" fill="#74c0fc" stroke={ink} strokeWidth="2" />
    case 'question':
      return <text x="128" y="52" fontSize="34" fontWeight="900" fill="#fff" stroke={ink} strokeWidth="2.5" fontFamily="system-ui, sans-serif">?</text>
    case 'lines':
      return (
        <g stroke={ink} strokeWidth="4" strokeLinecap="round">
          <path d="M22 40 l10 8 M16 62 l12 2 M138 40 l-10 8 M144 62 l-12 2" />
        </g>
      )
    case 'steam':
      return (
        <g fill="#fff" stroke={ink} strokeWidth="2.5">
          <circle cx="30" cy="38" r="9" />
          <circle cx="40" cy="28" r="7" />
          <circle cx="130" cy="38" r="9" />
          <circle cx="120" cy="28" r="7" />
        </g>
      )
    case 'coffee':
      return (
        <g stroke={ink} strokeWidth="2.5">
          <path d="M108 112 h26 v14 a10 10 0 0 1 -10 10 h-6 a10 10 0 0 1 -10 -10z" fill="#fff" />
          <path d="M134 116 a6 6 0 0 1 0 12" fill="none" />
          <path d="M114 104 q-4 -6 0 -12 M124 104 q-4 -6 0 -12" fill="none" strokeLinecap="round" />
        </g>
      )
    case 'zzz':
      return (
        <g fill="#fff" stroke={ink} strokeWidth="2" fontFamily="system-ui, sans-serif" fontWeight="900">
          <text x="116" y="46" fontSize="22">Z</text>
          <text x="134" y="30" fontSize="16">z</text>
          <text x="146" y="18" fontSize="12">z</text>
        </g>
      )
    case 'laptop':
      return (
        <g stroke={ink} strokeWidth="2.5">
          <rect x="50" y="112" width="60" height="30" rx="4" fill="#cfd8e3" />
          <rect x="42" y="140" width="76" height="7" rx="3" fill="#9aa8b8" />
          <circle cx="80" cy="127" r="4" fill="#fff" />
        </g>
      )
    case 'check':
      return (
        <g>
          <circle cx="132" cy="40" r="17" fill="#1f9d55" stroke={ink} strokeWidth="2.5" />
          <path d="M124 40 l6 6 11 -12" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      )
    case 'fire':
      return (
        <g stroke={ink} strokeWidth="2.5" strokeLinejoin="round">
          <path d="M26 72 q-12 -16 2 -34 q0 12 8 14 q-2 -14 10 -22 q-2 16 6 24 q6 14 -8 20 q-14 4 -18 -2z" fill="#ff922b" />
          <path d="M134 72 q12 -16 -2 -34 q0 12 -8 14 q2 -14 -10 -22 q2 16 -6 24 q-6 14 8 20 q14 4 18 -2z" fill="#ff922b" />
        </g>
      )
    case 'bulb':
      return (
        <g stroke={ink} strokeWidth="2.5">
          <circle cx="130" cy="34" r="15" fill="#ffe066" />
          <rect x="124" y="47" width="12" height="9" rx="2" fill="#adb5bd" />
          <path d="M108 24 l-6 -4 M152 24 l6 -4 M130 12 v-7" strokeLinecap="round" />
        </g>
      )
    case 'cross':
      return (
        <g>
          <circle cx="132" cy="40" r="17" fill="#e03131" stroke={ink} strokeWidth="2.5" />
          <path d="M125 33 l14 14 M139 33 l-14 14" stroke="#fff" strokeWidth="5" strokeLinecap="round" />
        </g>
      )
    case 'sweat':
      return <path d="M114 62 q-8 12 -2 16 q8 0 6 -10z" fill="#74c0fc" stroke={ink} strokeWidth="2" />
    case 'rocket':
      return (
        <g stroke={ink} strokeWidth="2.5" strokeLinejoin="round" transform="rotate(35 132 36)">
          <path d="M132 12 q12 14 8 34 h-16 q-4 -20 8 -34z" fill="#f1f3f5" />
          <circle cx="132" cy="30" r="4.5" fill="#4dabf7" />
          <path d="M124 46 l-6 10 10 -4 M140 46 l6 10 -10 -4" fill="#ff6b6b" />
          <path d="M127 48 q5 14 10 0" fill="#ffa94d" />
        </g>
      )
    case 'phone':
      return (
        <g stroke={ink} strokeWidth="2.5">
          <rect x="124" y="72" width="22" height="38" rx="5" fill="#343a40" />
          <rect x="127" y="77" width="16" height="26" rx="2" fill="#74c0fc" />
          <path d="M150 62 q8 8 0 16 M156 56 q14 14 0 28" fill="none" strokeLinecap="round" />
        </g>
      )
    case 'shades':
      return (
        <g stroke={ink} strokeWidth="3">
          <rect x="50" y="74" width="26" height="17" rx="7" fill="#212529" />
          <rect x="84" y="74" width="26" height="17" rx="7" fill="#212529" />
          <path d="M76 80 h8" />
          <circle cx="136" cy="30" r="12" fill="#ffd43b" />
        </g>
      )
    default:
      return null
  }
}

export const BastionSticker = memo(({ name, size = 128, caption = true, className = '' }) => {
  const s = stickerByName[name] || stickerByName.hi
  const body = s.body
  if (s.comfort) return (
    <svg viewBox="0 0 180 160" width={size} height={size} role="img" aria-label={s.label}>
      <path d="M123 47a45 45 0 1 0 1 56" fill="none" stroke="#212438" strokeWidth="35" strokeLinecap="round"/>
      <path d="M123 44a45 45 0 1 0 1 56" fill="none" stroke={body} strokeWidth="29" strokeLinecap="round"/>
      <path d="M48 75q0-5 4-5m9 5q0-5 4-5" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round"/>
      <text x="107" y="85" textAnchor="middle" fontSize="31">{s.emoji}</text>
      {caption && <g><rect x="2" y="130" width="176" height="27" rx="13" fill="white" stroke={body} strokeWidth="3"/>
        <text x="90" y="148" textAnchor="middle" fontSize="13" fontWeight="700" fill="#212438">{s.label}</text></g>}
    </svg>
  )
  const covered = s.extra === 'shades'
  return (
    <svg viewBox="0 0 160 176" width={size} height={size * 1.1} className={className} role="img" aria-label={`Стикер: ${s.label}`}>
      <ellipse cx="80" cy="150" rx="44" ry="7" fill="#000" opacity=".12" />
      <Arms pose={s.pose} color={body} />
      {/* Зубцы башенки */}
      {[46, 72, 98].map((x) => (
        <rect key={x} x={x} y="34" width="16" height="22" rx="4" fill={body} stroke="#2b1d1f" strokeWidth="3" />
      ))}
      <rect x="36" y="46" width="88" height="100" rx="30" fill={body} stroke="#2b1d1f" strokeWidth="3.5" />
      <rect x="46" y="54" width="68" height="8" rx="4" fill="#fff" opacity=".18" />
      <ellipse cx="80" cy="124" rx="26" ry="15" fill="#fff" opacity=".22" />
      {!covered && <Eyes kind={s.eyes} />}
      <circle cx="54" cy="100" r="6" fill="#ff8fa3" opacity=".55" />
      <circle cx="106" cy="100" r="6" fill="#ff8fa3" opacity=".55" />
      <Mouth kind={s.mouth} />
      <Extra kind={s.extra} />
      {caption && (
        <g>
          <rect x={80 - s.label.length * 4.6 - 12} y="148" width={s.label.length * 9.2 + 24} height="24" rx="12" fill="#fff" stroke="#2b1d1f" strokeWidth="2.5" />
          <text x="80" y="165" textAnchor="middle" fontSize="15" fontWeight="800" fill="#2b1d1f" fontFamily="'Manrope', system-ui, sans-serif">
            {s.label}
          </text>
        </g>
      )}
    </svg>
  )
})
BastionSticker.displayName = 'BastionSticker'

// Стикер из сообщения: встроенный (рисуем) или корпоративный (картинка из набора).
export const StickerView = ({ sticker, file, size = 150 }) => {
  if (sticker?.startsWith('bastion/')) return <BastionSticker name={sticker.slice(8)} size={size} />
  if (file?.url) {
    return <img src={absoluteUrl(file.url)} alt="Стикер" className="object-contain select-none" style={{ width: size, height: size }} loading="lazy" draggable={false} />
  }
  return <span className="grid place-items-center text-5xl" style={{ width: size, height: size }}>🖼</span>
}

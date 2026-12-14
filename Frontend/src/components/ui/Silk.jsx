import { useId } from 'react'

// Семейство кривых Безье. Анимируем слой целиком, без пересчёта путей по кадрам.
const contours = Array.from({ length: 20 }, (_, i) =>
  `M-30 ${575 + 10*i}C300 ${1040-5*i} 650 ${915-16*i} 1030 ${485+12*i}`)
export default function Silk() {
  const key = useId()
  return (
    <svg aria-hidden="true" className="silk" viewBox="0 0 1000 900" preserveAspectRatio="none" fill="none">
      <defs>
        <linearGradient id={key+'-wave'} x1="0" y1=".25" x2="1" y2=".85">
          <stop stopColor="var(--ocean)" stopOpacity=".2"/>
          <stop offset=".29" stopColor="var(--ocean)"/>
          <stop offset=".67" stopColor="var(--accent)"/>
          <stop offset="1" stopColor="var(--iris)"/>
        </linearGradient>
        <linearGradient id={key+'-light'} x1="0" y1=".1" x2=".22" y2="1">
          <stop stopColor="var(--silk-shine)" stopOpacity=".95"/>
          <stop offset=".54" stopColor="var(--silk-shine)" stopOpacity=".2"/>
          <stop offset="1" stopColor="var(--silk-shine)" stopOpacity="0"/>
        </linearGradient>
        <g id={key+'-ribbon'}>
          <path d="M-40 512C204 976 621 962 1040 390V950H-40Z" fill={`url(#${key}-wave)`} opacity=".22"/>
          <path d="M-40 630C318 963 541 912 1040 516V960H-40Z" fill={`url(#${key}-wave)`} opacity=".56"/>
          <path d="M-40 866C351 1020 736 398 1040 704V960H-40Z" fill={`url(#${key}-wave)`} opacity=".76"/>
          <path d="M-40 866C351 1020 736 398 1040 704V960H-40Z" fill={`url(#${key}-light)`}/>
          <path d="M-40 864C340 1015 734 398 1040 704" stroke="white" opacity=".36" strokeWidth="1.8"/>
          <path d="M-40 548C205 1080 530 570 1040 893L1040 960H-40Z" fill={`url(#${key}-light)`} opacity=".67"/>
          <g stroke="var(--silk-shine)" opacity=".27" strokeWidth=".85">
            {contours.map((d) => <path key={d} d={d}/>)}
          </g>
        </g>
      </defs>
      <use href={'#'+key+'-ribbon'} transform="translate(1000 584) scale(-1 -.66)" opacity=".37"/>
      <use href={'#'+key+'-ribbon'} className="silk-flow"/>
    </svg>
  )
}

import { chatGlyphs } from './chatGlyphs'
import Icon from './Icon'

// Два слоя одного оттенка. Внутренний штрих может двигаться отдельно от контура.
const drawings = {
  ...chatGlyphs,
  mic: <><rect className="tint" x="8.5" y="2" width="7" height="13" rx="3.5"/><path d="M5 11a7 7 0 0 0 14 0m-7 7v4"/></>,
  image: <><rect className="tint" x="2.5" y="3.5" width="19" height="17" rx="4"/><circle cx="8" cy="9" r="1.8"/><path d="m4 19 5-5 2.5 2.5 5-6 5 5"/></>,
  file: <><path className="tint" d="M5 5q0-3 3-3h6l5 5v12q0 3-3 3H8q-3 0-3-3Z"/><path d="M13 2v6h6M9 13h6m-6 4h4"/></>,
  smile: <><circle className="tint" cx="12" cy="12" r="9.5"/><path className="detail" d="M8.5 10v.5m7-.5v.5M8 14q4 5 8 0"/></>,
  sticker: <><path className="tint" d="M13 21h-3q-7 0-7-7v-4q0-7 7-7h4q7 0 7 7v3Z"/><path d="M13 21v-4q0-4 4-4h4M8 9h.1m5 0h.1"/></>,
  reply: <path className="tint" d="M10 4 2 12l8 8v-5c6-.4 9 1 12 4q-1-10-12-10Z"/>,
  edit: <><path className="tint" d="m3 21 1-5L17 3c2-2 6 2 4 4L8 20Z"/><path d="m14 6 4 4"/></>,
  sun: <><circle className="tint" cx="12" cy="12" r="5"/><path d="M12 2v1.5m0 17V22M2 12h1.5m17 0H22M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1"/></>,
  moon: <path className="tint" d="M13 2.5A9.5 9.5 0 1 0 21.5 14 8 8 0 0 1 13 2.5Z"/>,
  chats: (
    <>
      <path className="tint" d="M5 16.6A7 7 0 0 1 2.5 11C2.5 6.6 6.6 3 12 3s9.5 3.6 9.5 8-4.1 8-9.5 8q-1.9 0-3.2-.5l-5.1 2.1Z"/>
      <path className="detail" d="M8 11h.01M12 11h.01M16 11h.01" strokeWidth="2.6"/>
    </>
  ),
  briefcase: (
    <>
      <path d="M8 6V4.8Q8 3 10 3h4q2 0 2 1.8V6"/>
      <rect className="tint" x="2" y="6.2" width="20" height="14.5" rx="3.8"/>
      <path d="M2.4 11a23 23 0 0 0 19.2 0"/>
      <path className="detail" d="M12 12v3"/>
    </>
  ),
  calendar: (
    <>
      <rect className="tint" x="3" y="4.5" width="18" height="17" rx="4"/>
      <path d="M7.7 2.5v4m8.6-4v4M3 10h18"/>
      <path className="detail" d="M8 14h.1m3.9 0h.1m3.9 0h.1m-8.1 3.5h.1m3.9 0h.1" strokeWidth="2.2"/>
    </>
  ),
  feed: (
    <>
      <path className="tint" d="M17.8 8H21v9.8q0 2.7-2.7 2.7H6.5q-4 0-4-4V6.8q0-3.3 3.3-3.3h8.4q3.3 0 3.3 3.3v11c0 1.8.6 2.7 1.3 2.7"/>
      <path className="detail" d="M6.4 8h7.2m-7.2 4h7.2m-7.2 4h4"/>
    </>
  ),
  book: (
    <>
      <path className="tint" d="M12 6Q7 3 2 4.5v14q5-1.5 10 1.5 5-3 10-1.5v-14Q17 3 12 6Z"/>
      <path d="M12 6v14"/>
      <path className="detail" d="M5.5 9q1.5-.3 3 .4m-3 3.3q1.5-.3 3 .4"/>
    </>
  ),
  users: (
    <>
      <circle className="tint" cx="9" cy="7.5" r="4"/>
      <path className="tint" d="M2 19q.5-5 7-5t7 5q.1 1.5-2 1.5H4Q2 20.5 2 19Z"/>
      <path className="detail" d="M16 4a3.8 3.8 0 0 1 0 7.4m2 3q4 1 4 5.1"/>
    </>
  ),
  settings: (
    <>
      <path className="tint" d="M9 4.8 10 2h4l1 2.8 1.8 1.1 3-.4 2 3.4-2 2.3v2l2 2.1-2 3.4-3-.5-1.8 1-1 2.8h-4l-1-2.8-1.8-1-3 .5-2-3.4 2-2.1v-2l-2-2.3 2-3.4 3 .4Z"/>
      <circle cx="12" cy="12" r="3.6"/>
    </>
  ),
  shield: <><path className="tint" d="M12 2q4.5 3 9 3v5c0 6.2-4.3 9.9-9 12-4.7-2.1-9-5.8-9-12V5q4.5 0 9-3Z"/><path className="detail" d="m8.4 11.8 2.5 2.6 5-5.2"/></>,
  grid: <>{[3,13.5].flatMap((x) => [3,13.5].map((y) => <rect key={x+'-'+y} className="tint" x={x} y={y} width="7.5" height="7.5" rx="2.5"/>))}</>,
  user: <><circle cx="12" cy="7.4" r="4.5" className="tint"/><path className="tint" d="M4 20q0-5.4 8-5.4t8 5.4q0 1-2 1H6q-2 0-2-1Z"/></>,
  unread: <><path className="tint" d="M11.5 3.5C3 3 0 12 4.8 16.8L3.5 21l5-2a9 9 0 0 0 12.3-7"/><circle cx="18" cy="5.7" r="3.2" fill="currentColor" stroke="none"/></>,
  mention: <><circle cx="12" cy="12" r="4" className="tint"/><path d="M16 8v6c0 4 6 2.5 6-2a10 10 0 1 0-5 8.6"/></>,
  megaphone: <><path className="tint" d="M5 8h4l10-5v16L9 14H5a3 3 0 0 1 0-6Zm4 0v6"/><path d="m6 14 2 7h3l-2-7m13-5v4"/></>,
  stamp: <><path className="tint" d="M4 17v-2q0-2 2-2h3q1-1-.5-5C6 1 18 1 15.5 8Q14 12 15 13h3q2 0 2 2v2Z"/><path d="M4 21h16"/></>,
  draft: <><path className="tint" d="M12 3H7Q3 3 3 7v10q0 4 4 4h10q4 0 4-4v-5"/><path d="m10 14 1-4 7-7a2.2 2.2 0 0 1 3 3l-7 7Z"/></>,
  archive: <><path className="tint" d="M4 8v10q0 3 3 3h10q3 0 3-3V8Z"/><rect x="2" y="3" width="20" height="5" rx="1.5"/><path d="M10 13h4"/></>,
  folder: <path className="tint" d="M2 17V6q0-2 2-2h5l3 3h7q3 0 3 3v7q0 3-3 3H5q-3 0-3-3Z"/>,
  sunrise: <><path className="tint" d="M6 15a6 6 0 0 1 12 0Z"/><path d="M2 15h20M5 19h14M12 3v2m-9 2 2 2m16-2-2 2"/></>,
  tasks: <><rect className="tint" x="3" y="3" width="18" height="18" rx="5"/><path className="detail" d="m7.5 12 3 3.1 6-6.2"/></>,
  funnel: <path className="tint" d="M3 4h18v3l-7 7v5l-4 2v-7L3 7Z"/>,
  star: <path className="tint" d="m12 2 3.1 6.3 7 1-5.1 4.9 1.2 7-6.2-3.3-6.2 3.3 1.2-7-5.1-4.9 7-1Z"/>,
  heart: <path className="tint" d="M12 21C-8 8 5-1 12 6c7-7 20 2 0 15Z"/>,
  send: <><path className="tint" d="M2 11 22 2l-9 20-3-8Z"/><path d="M10 14 22 2"/></>,
  list: <path d="M3 5h.5m4 0H21M3 12h.5m4 0H21M3 19h.5m4 0H21"/>,
  board: <><rect className="tint" x="3" y="3" width="7" height="18" rx="2"/><rect className="tint" x="14" y="3" width="7" height="12" rx="2"/></>,
  chart: <path d="M5 20v-7m7 7V4m7 16V8" strokeWidth="3.5"/>,
  activity: <path d="M2 12h4l4-9 4 18 4-9h4"/>,
  eye: <><path className="tint" d="M2 12q10-15 20 0-10 15-20 0Z"/><circle cx="12" cy="12" r="3"/></>,
  timer: <><circle cx="12" cy="13" r="8.5" className="tint"/><path d="M10 2h4m-2 6v5l3 1.5"/></>,
  gift: <><rect x="2" y="8" width="20" height="5" rx="1.5" className="tint"/><path d="M4 13v8h16v-8M12 21V8C0 8 10-4 12 8c2-12 12 0 0 0"/></>,
}

export default function TabArt({ name, className = 'size-[18px]' }) {
  if (!Object.hasOwn(drawings, name)) return <Icon name={name} className={`tab-art ${className}`} strokeWidth={1.75} />
  return (
    <svg aria-hidden="true" className={`tab-art ${className}`} data-glyph={name} viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" fill="none">
      {drawings[name]}
    </svg>
  )
}

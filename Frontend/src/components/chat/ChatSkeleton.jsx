import { tr } from '../../lib/i18n.js'

export default function ChatSkeleton({ list = false }) {
  return (
    <div role="status" aria-label={tr('Загрузка…')} className={list ? 'cw-loading-list' : 'cw-loading-chat'}>
      {[61, 45, 73, 52, 38, 68, 54].map((width, i) => (
        <div key={width} aria-hidden="true" style={{ '--line-width': width + '%' }}>
          {list ? <><i /><span><i /><i /></span></> : <i style={{ height: i % 3 === 0 ? 64 : 40 }} />}
        </div>
      ))}
    </div>
  )
}

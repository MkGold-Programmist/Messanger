import { useId } from 'react'

// ---------- кольцо вокруг аватара: по сегменту на историю ----------
const StoryRing = ({ stories, size, mine }) => {
  const id = useId().replace(/:/g, '')
  const r = size / 2 - 2
  const c = 2 * Math.PI * r
  const n = Math.min(stories.length, 30)
  const gap = n > 1 ? Math.min(6, c / n / 3) : 0
  const seg = c / n
  const important = stories.some((s) => s.important && !s.seen)
  return (
    <svg className="story-ring absolute inset-0" width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <defs>
        <linearGradient id={`g${id}`} x1="0" y1="1" x2="1" y2="0">
          {important ? (
            <>
              <stop offset="0" stopColor="#f59e0b" />
              <stop offset="0.5" stopColor="#ff3d4a" />
              <stop offset="1" stopColor="#ffd166" />
            </>
          ) : (
            <>
              {/* Кольцо новой истории — в цвете мессенджера, который выбрал сотрудник. */}
              <stop offset="0" style={{ stopColor: 'color-mix(in oklab, var(--accent) 55%, #ffb347)' }} />
              <stop offset="0.55" style={{ stopColor: 'var(--accent)' }} />
              <stop offset="1" style={{ stopColor: 'color-mix(in oklab, var(--accent) 60%, #ff4f8b)' }} />
            </>
          )}
        </linearGradient>
      </defs>
      <g transform={`rotate(-90 ${size / 2} ${size / 2})`}>
        {stories.slice(0, n).map((s, i) => (
          <circle
            key={s.id}
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            strokeLinecap={n > 1 ? 'round' : 'butt'}
            strokeWidth={s.seen && !mine ? 1.6 : 2.6}
            stroke={s.seen && !mine ? 'var(--faint)' : `url(#g${id})`}
            strokeDasharray={`${Math.max(0.1, seg - gap)} ${c - seg + gap}`}
            strokeDashoffset={-(i * seg) - gap / 2}
          />
        ))}
      </g>
    </svg>
  )
}

export default StoryRing

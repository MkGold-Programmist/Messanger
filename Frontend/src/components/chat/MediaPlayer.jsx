import { useEffect, useMemo, useRef, useState } from 'react'
import Icon from '../ui/Icon'

const fmt = (s) => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '0:00')

// Псевдо-волна по имени файла: стабильная форма для каждого голосового.
const useBars = (seed, n = 36) =>
  useMemo(() => {
    let h = 0
    for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619) >>> 0
    const bars = []
    for (let i = 0; i < n; i++) {
      h = Math.imul(h ^ (i + 7), 2654435761) >>> 0
      bars.push(0.25 + ((h % 1000) / 1000) * 0.75)
    }
    return bars
  }, [seed, n])

// Голосовое сообщение / аудиофайл: кнопка, «волна» с прогрессом, время.
export const VoicePlayer = ({ src, name, mine }) => {
  const audio = useRef(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const bars = useBars(name || src)

  useEffect(() => {
    const a = audio.current
    if (!a) return
    const onTime = () => setTime(a.currentTime)
    const onMeta = () => {
      // У webm из MediaRecorder длительность бывает Infinity, пока не прокрутить в конец.
      if (a.duration === Infinity) {
        a.currentTime = 1e9
        a.ontimeupdate = () => {
          a.ontimeupdate = null
          setDuration(a.duration)
          a.currentTime = 0
        }
      } else setDuration(a.duration)
    }
    const onEnd = () => { setPlaying(false); setTime(0) }
    a.addEventListener('timeupdate', onTime)
    a.addEventListener('loadedmetadata', onMeta)
    a.addEventListener('ended', onEnd)
    return () => {
      a.removeEventListener('timeupdate', onTime)
      a.removeEventListener('loadedmetadata', onMeta)
      a.removeEventListener('ended', onEnd)
    }
  }, [])

  const toggle = (e) => {
    e.stopPropagation()
    const a = audio.current
    if (playing) a.pause()
    else {
      document.querySelectorAll('audio').forEach((x) => x !== a && x.pause())
      a.play()
    }
    setPlaying(!playing)
  }

  const seek = (e) => {
    e.stopPropagation()
    if (!duration) return
    const r = e.currentTarget.getBoundingClientRect()
    audio.current.currentTime = ((e.clientX - r.left) / r.width) * duration
  }

  const progress = duration ? time / duration : 0
  return (
    <div className="flex items-center gap-3 py-1 pr-1 min-w-[230px]">
      <audio ref={audio} src={src} preload="metadata" onPause={() => setPlaying(false)} onPlay={() => setPlaying(true)} />
      <button
        type="button"
        onClick={toggle}
        className={`w-11 h-11 rounded-full grid place-items-center shrink-0 cursor-pointer ${mine ? 'bg-white text-accent' : 'bg-accent text-accent-fg'}`}
        aria-label={playing ? 'Пауза' : 'Слушать'}
      >
        <Icon name={playing ? 'pause' : 'play'} className="w-5 h-5" />
      </button>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-[2px] h-7 cursor-pointer" onClick={seek} role="slider" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Перемотка">
          {bars.map((b, i) => (
            <span
              key={i}
              className={`flex-1 rounded-full transition-colors ${i / bars.length < progress ? (mine ? 'bg-white' : 'bg-accent') : mine ? 'bg-white/40' : 'bg-faint/60'}`}
              style={{ height: `${b * 100}%` }}
            />
          ))}
        </div>
        <p className={`text-[12px] mt-0.5 tabular-nums ${mine ? 'opacity-75' : 'text-muted'}`}>{fmt(playing || time ? time : duration)}</p>
      </div>
    </div>
  )
}

export const VideoPlayer = ({ src }) => (
  <video src={src} controls preload="metadata" className="block -mx-1.5 -mt-1 mb-1 rounded-xl max-h-80 w-[calc(100%+12px)] bg-black" onClick={(e) => e.stopPropagation()} />
)

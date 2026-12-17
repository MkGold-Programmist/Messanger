import { useEffect, useRef, useState } from 'react'
import { animatedFile } from '../../lib/emojiAnimated'

// Анимированное эмодзи (Lottie, Google Noto Animated Emoji, CC BY 4.0).
// Проигрыватель (~50 КБ gzip) и сама анимация грузятся только при первом показе.
// Пока грузится, при ошибке или при «уменьшить движение» — обычный значок.
const texts = new Map()
let player = null
const loadPlayer = () => (player ||= import('lottie-web/build/player/lottie_light').then((m) => m.default || m))
const loadText = (file) => {
  if (!texts.has(file)) {
    texts.set(
      file,
      fetch(`/emoji/anim/${file}.json`).then((r) => {
        if (!r.ok) throw new Error(String(r.status))
        return r.text()
      }),
    )
  }
  return texts.get(file)
}
const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

const AnimatedEmoji = ({ emoji, size = 112, loops = 3, className = '', title }) => {
  const box = useRef(null)
  const animRef = useRef(null)
  const [ready, setReady] = useState(false)
  const file = animatedFile(emoji)

  useEffect(() => {
    if (!file || reducedMotion()) return undefined
    let anim = null
    let io = null
    let played = 0
    let gone = false
    Promise.all([loadPlayer(), loadText(file)])
      .then(([lottie, text]) => {
        if (gone || !box.current) return
        // lottie меняет данные анимации на месте — каждому экземпляру своя копия.
        anim = lottie.loadAnimation({ container: box.current, renderer: 'svg', loop: false, autoplay: false, animationData: JSON.parse(text) })
        animRef.current = anim
        anim.addEventListener('DOMLoaded', () => !gone && setReady(true))
        anim.addEventListener('complete', () => {
          played += 1
          if (played < loops) anim.goToAndPlay(0, true)
        })
        // Вне экрана не тратим процессор; снова в кадре — проигрываем заново.
        io = new IntersectionObserver(([entry]) => {
          if (!anim) return
          if (entry.isIntersecting) {
            played = 0
            anim.goToAndPlay(0, true)
          } else anim.pause()
        })
        io.observe(box.current)
      })
      .catch(() => {})
    return () => {
      gone = true
      io?.disconnect()
      anim?.destroy()
      animRef.current = null
    }
  }, [file, loops])

  // Наведение мышью — сыграть ещё раз.
  const replay = () => animRef.current?.goToAndPlay(0, true)

  return (
    <span
      className={`relative inline-grid place-items-center align-middle ${className}`}
      style={{ width: size, height: size }}
      role="img"
      aria-label={title || emoji}
      onMouseEnter={replay}
    >
      <span ref={box} className={`absolute inset-0 transition-opacity duration-200 ${ready ? 'opacity-100' : 'opacity-0'}`} aria-hidden="true" />
      {!ready && (
        <span className="leading-none select-text" style={{ fontSize: Math.round(size * 0.78) }} aria-hidden="true">
          {emoji}
        </span>
      )}
    </span>
  )
}

export default AnimatedEmoji

import { findWallpaper } from '../../lib/wallpapers'
import { absoluteUrl } from '../../lib/api'

// Фон чата: мягкий градиент + узор-маска, либо своя фотография пользователя.
const ChatBackdrop = ({ wallpaper, image, className = '', preview = false }) => {
  if (wallpaper === 'custom' && image) {
    return (
      <div className={`absolute inset-0 overflow-hidden ${className}`} aria-hidden="true">
        <img src={absoluteUrl(image)} alt="" className="w-full h-full object-cover" draggable={false} decoding="async" />
        <div className="absolute inset-0 bg-white/25 dark:bg-black/45" />
      </div>
    )
  }
  const w = findWallpaper(wallpaper)
  if (w.css) return <div className={`absolute inset-0 ${w.css} ${className}`} aria-hidden="true" />
  // В превью узор мельче, чтобы в маленькой карточке был виден рисунок целиком.
  const size = preview ? w.size.replace(/(\d+)px/g, (_, n) => `${Math.round(n * 0.45)}px`) : w.size
  const mask = {
    WebkitMaskImage: `url(${w.src})`,
    maskImage: `url(${w.src})`,
    WebkitMaskSize: size,
    maskSize: size,
    WebkitMaskPosition: w.position || '0 0',
    maskPosition: w.position || '0 0',
    WebkitMaskRepeat: w.repeat || 'repeat',
    maskRepeat: w.repeat || 'repeat',
    opacity: w.opacity ?? 1,
  }
  return (
    <div className={`absolute inset-0 backdrop-base ${className}`} aria-hidden="true">
      <div className="absolute inset-0 backdrop-pattern" style={mask} />
    </div>
  )
}

export default ChatBackdrop

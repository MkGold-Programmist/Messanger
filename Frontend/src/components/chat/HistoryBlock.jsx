import { useEffect, useRef, useState } from 'react'
import { observeBlock } from '../../lib/timeline.js'

export default function HistoryBlock({ root, virtual, initial, pinned, count, children }) {
  const ref = useRef(null)
  const [height, setHeight] = useState(() => virtual && !initial ? count * 72 : null)
  useEffect(() => {
    const node = ref.current
    if (!virtual || !root.current) return
    let near = true
    const update = () => {
      if (near) return setHeight(null)
      if (node.contains(document.activeElement)) return
      if (Array.from(node.querySelectorAll('video,audio')).some(media => !media.paused)) return
      setHeight(node.getBoundingClientRect().height || null)
    }
    const stop = observeBlock(root.current, node, visible => {
      near = visible
      update()
    })
    node.addEventListener('focusout', update)
    node.addEventListener('pause', update, true)
    return () => {
      stop()
      node.removeEventListener('focusout', update)
      node.removeEventListener('pause', update, true)
    }
  }, [root, virtual])
  const hidden = virtual && !pinned && height !== null
  return (
    <div ref={ref} data-history-row="" style={{ display: 'flow-root', height: hidden ? height : undefined }}>
      {hidden ? null : children()}
    </div>
  )
}

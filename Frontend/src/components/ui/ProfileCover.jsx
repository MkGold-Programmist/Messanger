// The cover follows the active workspace palette without fetching an image.
export default function ProfileCover({ avatar, children }) {
  return (
    <div className="cw-identity">
      <div className="cw-cover" aria-hidden="true">
        <svg viewBox="0 0 600 112" preserveAspectRatio="none" fill="none">
          {Array.from({ length: 17 }, (_, i) => (
            <path key={i} d={`M-20 ${34+i*7} C 132 ${-85+i*9}, 233 ${182-i*3}, 390 ${71-i*5} S 535 ${-38+i*11}, 625 ${38+i*6}`} />
          ))}
        </svg>
      </div>
      <div className="cw-portrait">{avatar}</div>
      <div className="cw-identity-text">{children}</div>
    </div>
  )
}

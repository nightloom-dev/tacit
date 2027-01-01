import type { ButtonHTMLAttributes, CSSProperties } from 'react'
import type { LabId, PublicState } from '../lib/core/types.ts'

const LAB_KEYS = ['atlas', 'boreal', 'cobalt'] as const
/** Value for `data-lab`: picks the colour and pattern by position, so any three labs work. */
export const labKey = (pub: PublicState, lab: LabId) => LAB_KEYS[pub.labs.indexOf(lab)]

/** A lab's letter on its colour. Always next to a name or a sentence about that lab. */
export const LabMark = ({ pub, lab }: { pub: PublicState; lab: LabId }) => (
  <span className="ls-mark" data-lab={labKey(pub, lab)} title={lab}>
    {lab[0]}
  </span>
)

const PATHS = {
  play: <path d="M4.5 3v10l8-5z" fill="currentColor" />,
  pause: <path d="M5 3v10M11 3v10" />,
  prev: <path d="M10 3L5 8l5 5" />,
  next: <path d="M6 3l5 5-5 5" />,
  open: <path d="M2 7l6-4.5L14 7v6.5H2zM2 7l6 4 6-4" />,
  sealed: <path d="M2 3.5h12v9H2zM2 3.5l6 5 6-5" />,
  run: <path d="M13.5 8.5a5.5 5.5 0 1 1-1.4-4.2l1.4 1.5M13.5 2.3v3.5H10" />,
  sun: <path d="M8 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM8 1v1.2M8 13.8V15M1 8h1.2M13.8 8H15M3 3l.9.9M12.1 12.1l.9.9M3 13l.9-.9M12.1 3.9L13 3" />,
  moon: <path d="M13.5 9.5A6 6 0 0 1 6.5 2.5a6 6 0 1 0 7 7z" />,
  edit: <path d="M3 13l.7-3L11 2.7 13.3 5 6 12.3z" />,
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon?: keyof typeof PATHS
  /** 'icon' hides the words on screen but keeps them for screen readers. */
  kind?: 'main' | 'icon'
  children: string
}
export const Button = ({ icon, kind, children, ...rest }: ButtonProps) => (
  <button type="button" className="ls-btn label" data-kind={kind} aria-label={children} {...rest}>
    {icon && (
      <svg viewBox="0 0 16 16" aria-hidden>
        {PATHS[icon]}
      </svg>
    )}
    {kind !== 'icon' && <span>{children}</span>}
  </button>
)

/** Text that changes while the page stays still: an invisible copy of the longest version keeps the room. */
export const Steady = ({ longest, children }: { longest: string; children: string }) => (
  <span className="ls-steady">
    <span aria-hidden>{longest}</span>
    {/* A new sentence is a new element, so it fades in. */}
    <span key={children} className="ls-new">
      {children}
    </span>
  </span>
)

/** A number whose digits roll to the new value. The digits themselves are drawn by the stylesheet. */
export const Num = ({ value }: { value: number }) => (
  <span className="ls-num">
    <span className="ls-sr">{value}</span>
    {[...String(value)].map((digit, i, all) => (
      <i key={all.length - i} aria-hidden style={{ '--d': digit } as CSSProperties} />
    ))}
  </span>
)

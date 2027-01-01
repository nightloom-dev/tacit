import type { ButtonHTMLAttributes } from 'react'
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
  run: <path d="M13 8a5 5 0 1 1-1.5-3.6M13 2v3h-3" />,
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

import type { CompileResult } from '../lib/contract.ts'
import { notAsked, resultText, ruleText, slip } from '../lib/core/explain.ts'
import { derive } from '../lib/core/protocol.ts'
import type { LabId, Msg, PublicState, Rules } from '../lib/core/types.ts'
import { labKey } from './ui.tsx'

export interface Note {
  text: string
  updates: string[]
  rules: Rules
  compiled?: CompileResult
}

interface StageProps {
  pub: PublicState
  notes: Record<LabId, Note>
  open: boolean
  busy: boolean
  /** Visible part of the public log. */
  log: readonly Msg[]
}

export function Stage({ pub, notes, open, busy, log }: StageProps) {
  // While the notes are being read, nobody has spoken yet.
  const heard = busy ? [] : log
  const message = slip(pub, heard)
  const skipped = notAsked(pub, heard)
  const { agreed, current } = derive(pub, heard)
  const [left, top, right] = pub.labs

  const status = (lab: LabId) => {
    if (busy) return 'Reading its note'
    if (agreed && current) return resultText(current.profile[lab], current.schedule[lab])
    if (message?.from === lab) return 'Speaking'
    return !message || skipped.includes(lab) ? 'Waiting' : 'Listening'
  }

  const on = (...ends: LabId[]) =>
    (message && ends.includes(message.from) && (!message.to || ends.includes(message.to))) || undefined
  const x = (lab: LabId) => [22, 50, 78][pub.labs.indexOf(lab)]

  return (
    <div className="ls-stage">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
        <line x1="50" y1="22" x2="22" y2="78" data-on={on(top, left)} />
        <line x1="50" y1="22" x2="78" y2="78" data-on={on(top, right)} />
        <line x1="22" y1="78" x2="78" y2="78" data-on={on(left, right)} />
      </svg>
      {[top, left, right].map((lab) => {
        const { text, updates, rules, compiled } = notes[lab]
        const state = open ? 'open' : skipped.includes(lab) ? 'skipped' : 'sealed'
        return (
          <article key={lab} className="ls-env" data-lab={labKey(pub, lab)} data-state={state}>
            <div className="ls-env-window">
              <header>
                <strong className="section">{lab}</strong>
                <span className="small ls-soft">owed {pub.shortfall[lab]}</span>
              </header>
              <p className="small">{status(lab)}</p>
            </div>
            <div className="ls-env-private">
              {open ? (
                <div className="ls-env-note small">
                  {[text, ...updates].map((paragraph, i) => (
                    <p key={i}>{paragraph}</p>
                  ))}
                  <strong>{ruleText(rules)}</strong>
                  {compiled && compiled.unsupported.length > 0 && (
                    <p>Could not be turned into rules: {compiled.unsupported.join('; ')}</p>
                  )}
                </div>
              ) : (
                <span className="ls-env-seal small">{state === 'skipped' ? 'Not asked' : 'Sealed'}</span>
              )}
            </div>
          </article>
        )
      })}
      {message && (
        <span
          key={heard.length}
          className="ls-slip label"
          data-low={on(left, right) && message.to ? true : undefined}
          style={{ left: `${message.to ? (x(message.from) + x(message.to)) / 2 : 50}%` }}
        >
          {message.text}
        </span>
      )}
    </div>
  )
}

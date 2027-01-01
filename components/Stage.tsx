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

/** A slip may wrap, but never inside "Slots 1–2". */
const unbroken = (text: string) => text.replace(/(slots?) /i, '$1\u00a0').replace(/–/g, '\u2060–\u2060')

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
  const low = Boolean(message?.to && on(left, right))
  const side = message?.to && !low ? (message.from === left || message.to === left ? -1 : 1) : 0
  /** A short answer sits on its line. A longer offer moves outwards, clear of the words in the middle. */
  const slipX = 50 + side * (message && message.text.length > 4 ? 21 : 14)

  return (
    <div className="ls-stage" data-open={open || undefined}>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
        <line x1="50" y1="22" x2="22" y2="78" data-on={on(top, left)} />
        <line x1="50" y1="22" x2="78" y2="78" data-on={on(top, right)} />
        <line x1="22" y1="78" x2="78" y2="78" data-on={on(left, right)} />
      </svg>
      {[top, left, right].map((lab) => {
        const { text, updates, rules, compiled } = notes[lab]
        const state =
          message?.from === lab && !agreed ? 'speaking' : open ? 'open' : skipped.includes(lab) ? 'skipped' : 'sealed'
        const past = pub.shortfall[lab]
        return (
          <article key={lab} className="ls-env" data-lab={labKey(pub, lab)} data-state={state}>
            <div className="ls-env-window">
              <header>
                <strong className="section">{lab}</strong>
                <span className="small ls-soft">
                  {past} past short run{past !== 1 && 's'}
                </span>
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
                  {compiled?.explanation && <p className="ls-soft">How the AI read it: {compiled.explanation}</p>}
                  {compiled && compiled.unsupported.length > 0 && (
                    <p className="ls-soft">Flagged by the AI: {compiled.unsupported.join('; ')}</p>
                  )}
                </div>
              ) : (
                <span className="ls-env-seal small">{state === 'skipped' ? 'Not asked' : 'Sealed'}</span>
              )}
            </div>
          </article>
        )
      })}
      {/* A message to everyone lands in the middle and takes the place of these words. */}
      <p className="ls-p2p small ls-soft" data-covered={(message && !message.to) || undefined}>
        <span>No coordinator</span> <span aria-hidden>·</span> <span>Direct P2P</span>
      </p>
      {message && (
        <span
          key={heard.length}
          className="ls-slip label"
          data-low={low || undefined}
          data-side={side || undefined}
          style={{ left: `${slipX}%` }}
        >
          {unbroken(message.text)}
        </span>
      )}
    </div>
  )
}

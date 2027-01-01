import type { CSSProperties, RefObject } from 'react'
import type { CompileResult } from '../lib/contract.ts'
import { caption, ladder, notAsked, resultText, ruleText, slip, slotText } from '../lib/core/explain.ts'
import { derive } from '../lib/core/protocol.ts'
import { SLOTS } from '../lib/core/rules.ts'
import type { PhaseResult } from '../lib/core/session.ts'
import type { LabId, Msg, PublicState, Rules, Slot } from '../lib/core/types.ts'
import type { Phase } from '../lib/scenarios.ts'
import './board.css'
import { MODES, type FactsByMode } from './modes.ts'
import { Ladder, NO_CHANGE, Scrub, table } from './Plan.tsx'
import { ownersOf, Strip } from './Strip.tsx'
import { Button, labKey, Num, Steady } from './ui.tsx'

/** What lies in the envelope of one lab. */
export interface Note {
  text: string
  updates: string[]
  rules: Rules
  compiled?: CompileResult
}

/** One fan module on the card: an hour, or two hours side by side when a full run fits together. */
interface Piece {
  lab: LabId
  slots: Slot[]
  /** Hangs over its bay until the lab says yes. */
  offer: boolean
}

const keyOf = ({ lab, slots }: Piece) => lab + slots.join()

function piecesOf(pub: PublicState, log: readonly Msg[]): Piece[] {
  const { schedule, offered } = table(pub, log)
  const owners = ownersOf(pub, schedule)
  const pieces: Piece[] = []
  for (const s of SLOTS) {
    const lab = owners[s - 1]
    if (!lab || pub.offline.includes(s)) continue
    const offer = pub.used[s] === undefined && offered.includes(lab)
    const last = pieces.at(-1)
    if (last?.lab === lab && last.offer === offer && last.slots.length === 1 && last.slots[0] === s - 1) last.slots.push(s)
    else pieces.push({ lab, slots: [s], offer })
  }
  return pieces
}

/** Centre of a module in bays, counted from the middle of the card. */
const middle = (slots: readonly Slot[]) => slots.reduce((sum, s) => sum + s, 0) / slots.length - 3.5

function Card({ pub, seen, moments }: { pub: PublicState; seen: readonly Msg[]; moments: readonly (readonly Msg[])[] }) {
  const now = piecesOf(pub, seen)
  const at = (s: number) => now.find((p) => p.slots.includes(s as Slot))
  // Every module of this negotiation stays in the page, so it can fly in and out without bookkeeping.
  const all = new Map([...moments.flatMap((log) => piecesOf(pub, log)), ...now].map((p) => [keyOf(p), p]))
  const spoken = SLOTS.map((s) => {
    const piece = at(s)
    return `${s} ${pub.offline.includes(s) ? 'down' : (piece?.lab ?? 'free')}${piece?.offer ? ', only offered' : ''}`
  })

  return (
    <div className="board-card" role="img" aria-label={`Slots: ${spoken.join('; ')}`}>
      {SLOTS.map((s) => {
        const down = pub.offline.includes(s)
        const [left, right] = [at(s - 1), at(s + 1)]
        const split = down && left && left.lab === right?.lab && !left.offer && !right.offer ? left.lab : null
        return (
          <span key={s} className="board-bay" data-down={down || undefined} style={{ '--x': s - 3.5 } as CSSProperties}>
            <b>{s}</b>
            <small>{down ? 'down' : pub.used[s] ? 'already ran' : at(s)?.offer ? 'offered' : ''}</small>
            {down && <i className="board-tape" />}
            {down && <i className="board-cable" data-lab={split ? labKey(pub, split) : undefined} />}
          </span>
        )
      })}
      {[...all].map(([key, { lab, slots }]) => {
        const here = now.find((p) => keyOf(p) === key)
        // Its hours belong to the lab, but as a part of another module: it waits in place, unseen.
        const merged = slots.some((s) => at(s)?.lab === lab)
        const x = middle(slots)
        return (
          <span
            key={key}
            className="board-mod"
            data-lab={labKey(pub, lab)}
            data-two={slots.length === 2 || undefined}
            data-state={here ? (here.offer ? 'offer' : 'in') : merged ? 'merged' : 'away'}
            style={{ '--x': x, '--home': pub.labs.indexOf(lab) } as CSSProperties}
          >
            <i className="board-body" />
            {slots.map((s) => (
              <span key={s} className="board-fan" data-still={pub.used[s] !== undefined || undefined} style={{ '--i': s - 3.5 - x } as CSSProperties}>
                <i />
                <b>{here?.offer ? '?' : lab[0]}</b>
              </span>
            ))}
            <span className="board-name">
              <b>{lab}</b> {slots.length === 2 && 'full run'}
            </span>
          </span>
        )
      })}
    </div>
  )
}

/** One lamp per private fact. A red one got out. */
const Lamps = ({ total, leaked }: { total: number; leaked: number }) => (
  <span className="board-lamps" aria-hidden style={{ '--n': total } as CSSProperties}>
    {Array.from({ length: total }, (_, i) => (
      <i key={i} data-on={i < leaked || undefined} />
    ))}
  </span>
)

interface BoardProps {
  pub: PublicState
  results: PhaseResult[]
  phase: number
  notes: Record<LabId, Note>
  /** Envelopes are open: the private notes are on screen. */
  open: boolean
  onEnvelopes: () => void
  /** The notes are being read by a live model, nobody has spoken yet. */
  busy: boolean
  /** How many messages of the whole log are visible. */
  step: number
  /** The log is not shown to its end, so nothing may give the end away. */
  talking: boolean
  playing: boolean
  onStep: (step: number) => void
  onPlay: () => void
  facts: FactsByMode
  headline: string
  outcome: string
  story: Phase | null
  recorded: boolean
  heading: RefObject<HTMLHeadingElement | null>
}

/** The first screen: what was agreed, what leaked, and what every lab said and kept. */
export function Board(props: BoardProps) {
  const { pub, results, phase, notes, open, onEnvelopes, busy, step, talking, playing, onStep, onPlay, facts, story } = props
  const { log, from } = results[phase].leastsaid
  const seen = busy ? [] : log.slice(0, step)
  const { agreed, current } = derive(pub, seen)
  const { schedule, offered } = table(pub, seen)
  const said = slip(pub, seen)
  const skipped = notAsked(pub, seen)
  const count = log.length - from
  const at = step - from
  const moments = Array.from({ length: count }, (_, i) => log.slice(0, from + i + 1))
  const words = moments.slice(0, at).flatMap((l) => slip(pub, l) ?? [])
  const rows = Math.max(...[log, ...moments].map((l) => ladder(pub, l).rungs.length))
  const longest = moments.map((l) => caption(pub, l)).reduce((a, b) => (b.length > a.length ? b : a), '')
  const before = results[phase - 1]?.leastsaid.agreement.schedule
  const status = (lab: LabId) => {
    if (busy) return 'Reading its note'
    if (agreed && current) return resultText(current.profile[lab], current.schedule[lab])
    if (said?.from === lab) return 'Speaking'
    return !said || skipped.includes(lab) ? 'Waiting' : 'Listening'
  }

  return (
    <div className="board">
      <div className="board-head">
        <div>
          <h1 ref={props.heading} tabIndex={-1} className="headline">
            {props.headline.split(/(?<=\.) /).map((sentence) => (
              <span key={sentence}>{sentence} </span>
            ))}
          </h1>
          <p>
            <Steady longest={props.outcome}>{talking ? 'Negotiating…' : props.outcome}</Steady>
          </p>
          {story?.quote && (
            <p className="small">
              <q>{story.quote.text}</q> <span className="ls-soft">{story.quote.lab}’s private note</span>
            </p>
          )}
          {story?.note && (
            <p className="small ls-soft">
              {story.note} {props.recorded && story.recordedNote}
            </p>
          )}
        </div>
        <section className="board-leaks" aria-label="Private facts leaked">
          <p className="small">
            Private facts leaked beyond the deal, out of {facts.naive.total}
          </p>
          {MODES.map(([mode, name]) => {
            const f = facts[mode]
            return (
              <div key={mode} data-mode={mode}>
                <span className="label">
                  {name} {talking && mode === 'leastsaid' && <small className="small">so far</small>}
                </span>
                <Lamps total={facts.naive.total} leaked={f?.extra ?? 0} />
                <b>{f ? <Num value={f.extra} /> : '–'}</b>
              </div>
            )
          })}
        </section>
      </div>

      <section aria-label="Schedule">
        <Card pub={pub} seen={seen} moments={moments} />
        <div className="board-deck">
          {count > 0 && (
            <div className="board-keys">
              <Button kind="main" icon={playing ? 'pause' : 'play'} onClick={onPlay}>
                {playing ? 'Pause' : 'Replay'}
              </Button>
              <Button kind="icon" icon="prev" disabled={at < 2} onClick={() => onStep(step - 1)}>
                Previous message
              </Button>
              <Button kind="icon" icon="next" disabled={at >= count} onClick={() => onStep(step + 1)}>
                Next message
              </Button>
            </div>
          )}
          {count > 0 && (
            <div className="board-fader">
              <span className="board-ticks" aria-hidden>
                {log.slice(from).map(({ agent }, i) => (
                  <i
                    key={i}
                    data-lab={labKey(pub, agent)}
                    data-past={i < at || undefined}
                    style={{ '--at': count > 1 ? i / (count - 1) : 1 } as CSSProperties}
                  />
                ))}
              </span>
              <Scrub at={at} count={count} onStep={(n) => onStep(from + n)} />
              <span className="small">
                Message <Num value={at} /> of {count}
              </span>
            </div>
          )}
          <div className="board-screen" aria-live="polite">
            {said && count > 0 && (
              <p className="board-said" key={seen.length}>
                <b data-lab={labKey(pub, said.from)}>{said.from}</b>
                {said.to && <span>to {said.to}</span>}
                <q>{said.text}</q>
              </p>
            )}
            <p className="small">
              {count === 0 && from > 0 ? NO_CHANGE : <Steady longest={longest}>{caption(pub, seen)}</Steady>}
            </p>
          </div>
        </div>
      </section>

      <div className="board-labs">
        {pub.labs.map((lab) => {
          const { text, updates, rules, compiled } = notes[lab]
          const lines = words.filter((w) => w.from === lab)
          // What the deal itself shows is no secret, so only the rest can be kept.
          const secrets = facts.leastsaid.cells[lab].filter((f) => f.status !== 'closed' && !f.needed)
          const leaked = secrets.filter((f) => f.status !== 'private').length
          return (
            <article key={lab} data-lab={labKey(pub, lab)} data-open={open || undefined} data-on={(said?.from === lab && !agreed) || undefined}>
              <i className="board-env" />
              <div>
                <header>
                  <h2 className="section">{lab}</h2>
                  <p className="label">{status(lab)}</p>
                </header>
                <dl className="board-tell">
                  <dt>Said aloud</dt>
                  <dd>
                    {lines.length > 0 ? <q key={lines.length}>{lines.at(-1)!.text}</q> : 'nothing'}
                    {lines.length > 1 && <small>+{lines.length - 1}</small>}
                  </dd>
                  <dt>Kept private</dt>
                  <dd>
                    <Lamps total={secrets.length} leaked={leaked} />
                    <b>
                      {secrets.length - leaked} of {secrets.length}
                    </b>
                  </dd>
                </dl>
              </div>
              {open && (
                <div className="board-note small">
                  {[text, ...updates].map((paragraph, i) => (
                    <p key={i}>{paragraph}</p>
                  ))}
                  <strong>{ruleText(rules)}</strong>
                  {compiled?.explanation && <p className="ls-soft">How the AI read it: {compiled.explanation}</p>}
                  {compiled && compiled.unsupported.length > 0 && (
                    <p className="ls-soft">Flagged by the AI: {compiled.unsupported.join('; ')}</p>
                  )}
                </div>
              )}
            </article>
          )
        })}
      </div>

      <div className="board-why">
        <section aria-label="Fairest first">
          <h2 className="section">Fairest first</h2>
          <p className="small ls-soft">
            Most labs served, then most full runs, then most owed time paid back. Past short runs:{' '}
            {pub.labs.map((l) => `${l} ${pub.shortfall[l]}`).join(', ')}
          </p>
          <Ladder pub={pub} log={seen} rows={rows} />
          {story?.why && (
            <p className="small" style={{ visibility: talking ? 'hidden' : undefined }}>
              {story.why}
            </p>
          )}
        </section>
        <section aria-label="Before">
          <h2 className="section">
            {before
              ? 'Agreed before the change'
              : `Booked before${pub.offline.length > 0 ? ` ${slotText(pub.offline)} went down` : ''}`}
          </h2>
          <Strip pub={pub} owners={before ? ownersOf(pub, before) : pub.baseline} down={before ? undefined : []} ticks />
          <h2 className="section">{agreed ? 'Agreed now' : 'On the table'}</h2>
          <Strip pub={pub} owners={ownersOf(pub, schedule)} offered={offered} />
          <Button icon={open ? 'sealed' : 'open'} onClick={onEnvelopes}>
            {open ? 'Seal the three envelopes' : 'Open the three envelopes'}
          </Button>
        </section>
      </div>
    </div>
  )
}

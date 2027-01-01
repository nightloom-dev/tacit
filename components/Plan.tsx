import type { CSSProperties } from 'react'
import { caption, ladder, slip, slotText } from '../lib/core/explain.ts'
import { derive } from '../lib/core/protocol.ts'
import { cellKey } from '../lib/core/rules.ts'
import type { PhaseResult } from '../lib/core/session.ts'
import { tiers } from '../lib/core/tiers.ts'
import type { LabId, Msg, Profile, PublicState, Schedule } from '../lib/core/types.ts'
import { ownersOf, Strip } from './Strip.tsx'
import { Button, labKey, Steady } from './ui.tsx'

/** What lies on the table after the last message of `log`. Labs in `offered` have not said yes to it. */
function table(pub: PublicState, log: readonly Msg[]): { schedule: Schedule; offered: LabId[] } {
  const { agreed, current, proposal, tier } = derive(pub, log)
  const last = log.at(-1)
  if (agreed && current) return { schedule: current.schedule, offered: [] }
  if (proposal) {
    const { profile, proposer } = tiers(pub)[tier]
    const start = log.findLastIndex((m) => m.type === 'WITHDRAW' || m.type === 'REVISE') + 1
    const yes = log.slice(start).flatMap((m) => (m.type === 'ACCEPT' ? cellKey(m.agent, m.slots, m.role) : []))
    return {
      schedule: proposal,
      offered: pub.labs.filter((l) => l !== proposer && !yes.includes(cellKey(l, proposal[l], profile[l]))),
    }
  }
  if (last?.type === 'REJECT') {
    const { schedule, offered } = table(pub, log.slice(0, -1))
    return { schedule: { ...schedule, [last.agent]: [] }, offered }
  }
  if (last?.type === 'WITHDRAW' && current)
    return { schedule: { ...current.schedule, [last.agent]: [] }, offered: pub.labs }
  return { schedule: {}, offered: [] }
}

const Glyph = ({ pub, profile }: { pub: PublicState; profile: Profile }) => (
  <span
    className="ls-deal"
    role="img"
    aria-label={pub.labs.map((l) => `${l} ${{ FULL: 'full', LIMITED: 'limited', NONE: 'nothing' }[profile[l]]}`).join(', ')}
  >
    {pub.labs
      .filter((l) => profile[l] !== 'NONE')
      .map((l) => (
        <i key={l} data-lab={labKey(pub, l)} data-full={profile[l] === 'FULL' || undefined}>
          {l[0]}
          {profile[l] === 'FULL' && ' full'}
        </i>
      ))}
  </span>
)

/** `rows` is the most this negotiation ever shows, so the player below never moves. */
function Ladder({ pub, log, rows }: { pub: PublicState; log: readonly Msg[]; rows: number }) {
  const { rungs, hidden } = ladder(pub, log)
  const owed = pub.labs.reduce((sum, l) => sum + pub.shortfall[l], 0)
  return (
    <ol className="ls-ladder" style={{ '--rows': rows } as CSSProperties}>
      {rungs.map((rung, i) =>
        rung ? (
          <li key={i} data-state={rung.state}>
            {Object.values(rung.profile).every((role) => role === 'NONE') ? (
              <span className="small">Nobody runs</span>
            ) : (
              <Glyph pub={pub} profile={rung.profile} />
            )}
            <span className="small ls-soft">{owed > 0 && `pays back ${rung.pays} of ${owed} owed`}</span>
            <span>{rung.text}</span>
          </li>
        ) : (
          <li key={i}>
            <span className="small ls-soft ls-more">{hidden} more levels, none fits</span>
          </li>
        ),
      )}
    </ol>
  )
}

export const NO_CHANGE = 'The private change didn’t touch the deal, so nobody had to speak.'

interface PlanProps {
  pub: PublicState
  result: PhaseResult
  /** The deal that stood before this phase. Missing in the first one, which starts from the bookings. */
  before?: Schedule
  /** One line on why the final deal looks like this. */
  why?: string
  /** How many messages of the whole log are visible. */
  step: number
  playing: boolean
  onStep: (step: number) => void
  onPlay: () => void
}

export function Plan({ pub, result, before, why, step, playing, onStep, onPlay }: PlanProps) {
  const { log, from } = result.leastsaid
  const seen = log.slice(0, step)
  const { schedule, offered } = table(pub, seen)
  const count = log.length - from
  const at = step - from
  const moments = Array.from({ length: count }, (_, i) => log.slice(0, from + i + 1))
  const rows = Math.max(...[log, ...moments].map((l) => ladder(pub, l).rungs.length))
  const longest = moments.map((l) => caption(pub, l)).reduce((a, b) => (b.length > a.length ? b : a), '')
  const said = slip(pub, seen)

  return (
    <section className="ls-plan" aria-label="Schedule">
      <div className="ls-plan-deal">
        <div className="ls-before">
          <span className="small ls-soft">
            {before
              ? 'Agreed before the change'
              : `Booked before${pub.offline.length > 0 ? ` ${slotText(pub.offline)} went down` : ''}`}
          </span>
          {before ? (
            <Strip pub={pub} owners={ownersOf(pub, before)} size="s" />
          ) : (
            <Strip pub={pub} owners={pub.baseline} down={[]} size="s" />
          )}
        </div>
        <div>
          <span className="label">{derive(pub, seen).agreed ? 'Agreed now' : 'On the table'}</span>
          <Strip pub={pub} owners={ownersOf(pub, schedule)} offered={offered} ticks ran />
        </div>
        <div>
          <p className="ls-plan-head">
            <span className="label">Fairest first</span>
            <span className="small ls-soft">
              Order: most labs served → most full runs → most owed time paid back
            </span>
          </p>
          <Ladder pub={pub} log={seen} rows={rows} />
          {why && (
            // Keeps its room during a replay, but does not give the ending away.
            <p className="ls-why small" style={{ visibility: step < log.length ? 'hidden' : undefined }}>
              {why}
            </p>
          )}
        </div>
      </div>
      <div>
        {said && count > 0 && (
          <p className="ls-words label">
            {said.from}: “{said.text}”
          </p>
        )}
        <p className="ls-cap" aria-live="polite">
          {count === 0 && from > 0 ? NO_CHANGE : <Steady longest={longest}>{caption(pub, seen)}</Steady>}
        </p>
        {count > 0 && (
          <div className="ls-steps">
            <Button kind="main" icon={playing ? 'pause' : 'play'} onClick={onPlay}>
              {playing ? 'Pause' : 'Replay'}
            </Button>
            <span>
              <Button kind="icon" icon="prev" disabled={at < 2} onClick={() => onStep(step - 1)}>
                Previous message
              </Button>{' '}
              <Button kind="icon" icon="next" disabled={at >= count} onClick={() => onStep(step + 1)}>
                Next message
              </Button>
            </span>
            <input
              type="range"
              aria-label="Message"
              min={1}
              max={count}
              value={at}
              onChange={(e) => onStep(from + e.target.valueAsNumber)}
              style={{ '--p': `${count > 1 ? ((at - 1) / (count - 1)) * 100 : 100}%` } as CSSProperties}
            />
            <span className="small ls-soft">
              Message {at} of {count}
            </span>
          </div>
        )}
      </div>
    </section>
  )
}

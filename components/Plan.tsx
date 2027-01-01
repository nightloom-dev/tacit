import { useState, type CSSProperties, type PointerEvent } from 'react'
import { ladder } from '../lib/core/explain.ts'
import { derive } from '../lib/core/protocol.ts'
import { cellKey } from '../lib/core/rules.ts'
import { tiers } from '../lib/core/tiers.ts'
import type { LabId, Msg, Profile, PublicState, Schedule } from '../lib/core/types.ts'
import { labKey } from './ui.tsx'

/** What lies on the table after the last message of `log`. Labs in `offered` have not said yes to it. */
export function table(pub: PublicState, log: readonly Msg[]): { schedule: Schedule; offered: LabId[] } {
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

export const Glyph = ({ pub, profile }: { pub: PublicState; profile: Profile }) => (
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
export function Ladder({ pub, log, rows }: { pub: PublicState; log: readonly Msg[]; rows: number }) {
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

/** Room for half of the knob at each end, in pixels, as in the stylesheet. */
const KNOB = 20

/** The native slider does the work. The drawn knob follows the hand, then glides to the nearest message. */
export function Scrub({ at, count, onStep }: { at: number; count: number; onStep: (n: number) => void }) {
  const [held, setHeld] = useState<number | null>(null)
  const follow = (e: PointerEvent<HTMLInputElement>) => {
    if (!e.buttons) return
    const { left, width } = e.currentTarget.getBoundingClientRect()
    setHeld(Math.min(1, Math.max(0, (e.clientX - left - KNOB / 2) / (width - KNOB))))
  }
  const release = () => setHeld(null)
  const rest = count > 1 ? (at - 1) / (count - 1) : 1
  return (
    <span className="ls-scrub" data-held={held !== null || undefined} style={{ '--at': held ?? rest } as CSSProperties}>
      <input
        type="range"
        aria-label="Message"
        min={1}
        max={count}
        value={at}
        onChange={(e) => onStep(e.target.valueAsNumber)}
        onPointerDown={follow}
        onPointerMove={follow}
        onPointerUp={release}
        onPointerCancel={release}
        onLostPointerCapture={release}
      />
      <b />
    </span>
  )
}

export const NO_CHANGE = 'The private change didn’t touch the deal, so nobody had to speak.'

import { Fragment, type CSSProperties } from 'react'
import { slotText } from '../lib/core/explain.ts'
import type { FactCell, Facts } from '../lib/core/facts.ts'
import type { LabId, PublicState } from '../lib/core/types.ts'
import { LabMark } from './ui.tsx'

/** One cell per private fact. `said` tells how a fact got out when it was not merely worked out. */
export function FactGrid({ pub, facts, said = 'said aloud' }: { pub: PublicState; facts: Facts; said?: string }) {
  const { cells, extra, total } = facts
  const columns = (size: 1 | 2) => {
    const all = cells[pub.labs[0]].flatMap(({ slots }, i) => (slots.length === size ? [i] : []))
    // Slots that nobody can use are public, so they get no column.
    const open = all.filter((i) => pub.labs.some((l) => cells[l][i].status !== 'closed'))
    return open.length ? open : all.slice(0, 1) // the grid template can't repeat zero times
  }
  const singles = columns(1)
  const pairs = columns(2)

  const title = (lab: LabId, { slots, status, needed, value }: FactCell) => {
    const how = needed ? 'the deal shows it' : status === 'said' ? said : 'can be worked out'
    return `${lab}, ${slotText(slots)}: ${status === 'private' ? 'still private' : `${value ? 'works' : 'does not work'}, ${how}`}`
  }
  const cell = (lab: LabId, i: number) => {
    const c = cells[lab][i]
    if (c.status === 'closed') return <u key={i} />
    const out = c.status !== 'private'
    return (
      <u
        key={i}
        data-f={!out ? '' : c.needed ? 'needed' : 'leak'}
        data-how={out ? c.status : undefined}
        title={title(lab, c)}
      />
    )
  }
  /** A pair stacks its two slot numbers, so it stays as narrow as its cells. */
  const number = (i: number) => (
    <span key={i} className="ls-facts-n">
      {cells[pub.labs[0]][i].slots.map((s) => (
        <span key={s}>{s}</span>
      ))}
    </span>
  )
  return (
    <div
      className="ls-facts"
      role="img"
      aria-label={`${extra} of ${total} private facts are out although the deal doesn’t need them`}
      style={{ '--singles': singles.length, '--pairs': pairs.length } as CSSProperties}
    >
      <span className="ls-soft small" style={{ gridColumn: `2 / span ${singles.length}` }}>
        One slot
      </span>
      <span className="ls-soft small" style={{ gridColumn: `${singles.length + 3} / span ${pairs.length}` }}>
        Two slots
      </span>
      <span />
      {singles.map(number)}
      <span />
      {pairs.map(number)}
      {pub.labs.map((lab) => (
        <Fragment key={lab}>
          <LabMark pub={pub} lab={lab} />
          {singles.map((i) => cell(lab, i))}
          <span />
          {pairs.map((i) => cell(lab, i))}
        </Fragment>
      ))}
    </div>
  )
}

const KEY = [
  ['', undefined, 'Still private'],
  ['needed', 'said', 'Out, the deal needs it'],
  ['needed', 'worked', 'Worked out, the deal needs it'],
  ['leak', 'said', 'Out, not needed'],
  ['leak', 'worked', 'Worked out, not needed'],
] as const

export const FactKey = () => (
  <ul className="ls-key small">
    {KEY.map(([kind, how, text]) => (
      <li key={text}>
        <span className="ls-facts">
          <u data-f={kind} data-how={how} />
        </span>
        {text}
      </li>
    ))}
  </ul>
)

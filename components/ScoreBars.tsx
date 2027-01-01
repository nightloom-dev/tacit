import type { WireMode } from '../lib/contract.ts'
import type { Facts } from '../lib/core/facts.ts'

export type Mode = WireMode
export type FactsByMode = { chat: Facts | null; naive: Facts; leastsaid: Facts }

/** The three ways to agree, in column order. */
export const MODES: readonly (readonly [Mode, string])[] = [
  ['chat', 'Plain chat'],
  ['naive', 'Open offers'],
  ['leastsaid', 'LeastSaid'],
]

/** More than a quarter of the secrets got out needlessly. The same bar for every column, ours included. */
export const isBad = ({ extra, total }: Facts) => extra * 4 > total

export const ScoreBars = ({ facts }: { facts: FactsByMode }) => (
  <div className="ls-scores">
    <p className="small ls-soft">Extra private facts let out, of {facts.naive.total}</p>
    {MODES.map(([mode, name]) => {
      const f = facts[mode]
      return (
        <div key={mode}>
          <span className={mode === 'leastsaid' ? 'label' : undefined}>{name}</span>
          {f ? (
            <span className="ls-scores-bar">
              <i style={{ width: `${(f.extra / (f.total || 1)) * 100}%` }} data-bad={isBad(f) || undefined} />
            </span>
          ) : (
            <span />
          )}
          <b className="label">{f ? f.extra : '–'}</b>
        </div>
      )
    })}
  </div>
)

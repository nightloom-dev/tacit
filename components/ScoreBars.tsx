import type { WireMode } from '../lib/contract.ts'
import type { Facts } from '../lib/core/facts.ts'

export type Mode = WireMode
export type FactsByMode = { chat: Facts | null; naive: Facts; leastsaid: Facts }

/** The three ways to agree, in column order. */
export const MODES: readonly (readonly [Mode, string])[] = [
  ['chat', 'Plain chat'],
  ['naive', 'Open offers'],
  ['leastsaid', 'Tacit'],
]
const HOW: Record<Mode, string> = {
  chat: 'free text',
  naive: 'posts all valid slots',
  leastsaid: 'one offer, yes or no',
}

/** `talking`: Tacit is being replayed, so its count is not final yet. */
export const ScoreBars = ({ facts, talking }: { facts: FactsByMode; talking: boolean }) => (
  <div className="ls-scores">
    <p className="small ls-soft">
      Private facts leaked beyond the deal itself (of {facts.naive.total}, lower is better)
    </p>
    {MODES.map(([mode, name]) => {
      const f = facts[mode]
      return (
        <div key={mode} data-mode={mode}>
          <span className={mode === 'leastsaid' ? 'label' : undefined}>{name}</span>
          <span className="small ls-soft">{talking && mode === 'leastsaid' ? 'so far' : HOW[mode]}</span>
          {f ? (
            <span className="ls-scores-bar">
              <i style={{ width: `${(f.extra / (f.total || 1)) * 100}%` }} />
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

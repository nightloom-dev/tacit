import { slotText } from '../lib/core/explain.ts'
import { SLOTS } from '../lib/core/rules.ts'
import type { LabId, PublicState, Schedule, Slot } from '../lib/core/types.ts'
import { labKey } from './ui.tsx'

/** Owner of slots 1..6. Used slots always show their owner, even if the schedule forgot them. */
export const ownersOf = (pub: PublicState, schedule: Schedule): (LabId | null)[] =>
  SLOTS.map((s) => pub.used[s] ?? pub.labs.find((l) => schedule[l]?.includes(s)) ?? null)

interface StripProps {
  pub: PublicState
  /** Index 0 is slot 1. */
  owners: readonly (LabId | null)[]
  /** Drawn as an outline: not agreed yet. What a lab already used stays filled. */
  offered?: readonly LabId[]
  /** Pass [] for the original booking. */
  down?: readonly Slot[]
  size?: 's'
  /** First letter instead of the name. */
  letters?: boolean
  /** Slot numbers on top. */
  ticks?: boolean
  /** Write "already ran" in a used slot. */
  ran?: boolean
}

export function Strip({ pub, owners, offered = [], down = pub.offline, size, letters, ticks, ran }: StripProps) {
  const works = (s: Slot) => !down.includes(s)
  const owner = (s: Slot) => (works(s) ? owners[s - 1] : null)
  const isOffer = (s: Slot) => pub.used[s] === undefined && offered.includes(owner(s) ?? '')

  // Neighbouring slots of one lab merge, so a full run shows by its width.
  const blocks: Slot[][] = []
  for (const s of SLOTS) {
    const last = blocks.at(-1)
    const before = last?.at(-1)
    if (last && before && owner(s) && owner(before) === owner(s) && isOffer(before) === isOffer(s)) last.push(s)
    else blocks.push([s])
  }

  /** The lab whose agreed run this broken slot splits. */
  const bridged = (s: Slot) => {
    const left = SLOTS.findLast((x) => x < s && works(x))
    const right = SLOTS.find((x) => x > s && works(x))
    const lab = left && right && owner(left) === owner(right) ? owner(left) : null
    return lab && !offered.includes(lab) ? lab : null
  }

  const row = ticks ? 2 : 1
  const spoken = SLOTS.map((s) => `${s} ${works(s) ? (owner(s) ?? 'free') : 'down'}${isOffer(s) ? ', only offered' : ''}`)

  return (
    <div className="ls-strip" data-size={size} role="img" aria-label={`Slots: ${spoken.join('; ')}`}>
      {ticks && SLOTS.map((s) => <span key={s} className="ls-tick small">{s}</span>)}
      {/* One cell per slot stays in place, so a change of owner is a change of colour. */}
      {SLOTS.map((s) => {
        const lab = owner(s)
        if (!works(s)) {
          const split = bridged(s)
          return (
            <span
              key={s}
              className="ls-down small"
              data-bridge={split ? true : undefined}
              data-lab={split ? labKey(pub, split) : undefined}
              style={{ gridArea: `${row} / ${s}` }}
            >
              <span>down</span>
            </span>
          )
        }
        const block = blocks.find((b) => b.includes(s))!
        return (
          <i
            key={s}
            className="ls-cell"
            data-lab={lab ? labKey(pub, lab) : undefined}
            data-offer={isOffer(s) || undefined}
            data-more={block.at(-1) !== s || undefined}
            data-cont={block[0] !== s || undefined}
            style={{ gridArea: `${row} / ${s}` }}
          />
        )
      })}
      {blocks.map((block) => {
        const [s] = block
        const lab = owner(s)
        if (!lab) return null
        const used = block.filter((x) => pub.used[x] !== undefined)
        return (
          <span
            key={`${lab}${block.join()}`}
            className="ls-run"
            data-lab={labKey(pub, lab)}
            data-offer={isOffer(s) || undefined}
            style={{ gridArea: `${row} / ${s} / auto / span ${block.length}` }}
          >
            <span className="label">{letters ? lab[0] : lab}</span>
            {ran && used.length > 0 && (
              <small>{used.length < block.length ? `${slotText(used)} already ran` : 'already ran'}</small>
            )}
          </span>
        )
      })}
    </div>
  )
}

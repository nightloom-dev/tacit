import { PAIRS, SINGLES, SLOTS, cellKey, setsFor, valid } from './rules.ts'
import { tiers } from './tiers.ts'
import type { Agreement, LabId, Msg, PublicState, Role, Rules, Slot } from './types.ts'

export type CellStatus = 'closed' | 'unknown' | 'inferable' | 'stated'
export interface Cell {
  slots: Slot[]
  role: 'LIMITED' | 'FULL'
  /** 'closed' = publicly impossible (offline or used by someone else), so not a secret at all. */
  status: CellStatus
  /** What the observer knows the answer to be. */
  value?: boolean
}
export interface Exposure {
  cells: Record<LabId, Cell[]>
  stated: number
  /** Includes the stated cells. */
  inferable: number
  total: number
}

/** Every rule set the compiler can produce: 64 slot subsets x 5 pause limits. */
const FAMILY: Rules[] = Array.from({ length: 64 }, (_, mask) => SLOTS.filter((s) => (mask >> (s - 1)) & 1)).flatMap(
  (eligible) => ([0, 1, 2, 3, null] as const).map((maxGap) => ({ eligible, maxGap })),
)

interface Fact {
  slots: Slot[]
  role: Role
  value: boolean
}
type Facts = Record<LabId, Map<string, Fact>>

/** Turns known answers into everything that logically follows from them. */
function expose(pub: PublicState, facts: Facts, stated: Record<LabId, Set<string>>): Exposure {
  const out: Exposure = { cells: {}, stated: 0, inferable: 0, total: 0 }
  for (const lab of pub.labs) {
    const known = [...facts[lab].values()]
    const possible = FAMILY.filter((r) => known.every((f) => valid(r, f.slots, f.role) === f.value))
    const open = new Set((['LIMITED', 'FULL'] as const).flatMap((role) => setsFor(pub, lab, role).map((s) => s.join())))
    out.cells[lab] = [...SINGLES, ...PAIRS].map((slots): Cell => {
      const role = slots.length === 1 ? 'LIMITED' : 'FULL'
      if (!open.has(slots.join())) return { slots, role, status: 'closed' }
      out.total++
      const isStated = stated[lab].has(cellKey(lab, slots, role))
      if (isStated) out.stated++
      const first = possible.length > 0 && valid(possible[0], slots, role)
      const settled = possible.length > 0 && possible.every((r) => valid(r, slots, role) === first)
      if (settled || isStated) out.inferable++
      const value = facts[lab].get(cellKey(lab, slots, role))?.value ?? (settled ? first : undefined)
      return { slots, role, status: isStated ? 'stated' : settled ? 'inferable' : 'unknown', value }
    })
  }
  return out
}

const blank = (pub: PublicState) => ({
  facts: Object.fromEntries(pub.labs.map((l) => [l, new Map<string, Fact>()])) as Facts,
  stated: Object.fromEntries(pub.labs.map((l) => [l, new Set<string>()])) as Record<LabId, Set<string>>,
})

/**
 * The strongest eavesdropper: knows the algorithm, the rule family and the whole log.
 * It also reads silence. Skipping a candidate that comes earlier in the public order
 * tells everyone that it does not work for the proposer.
 */
export function observe(pub: PublicState, log: readonly Msg[]): Exposure {
  const { facts, stated } = blank(pub)
  const nogoods = new Set<string>()
  const learn = (lab: LabId, slots: Slot[], role: Role, value: boolean, direct: boolean) => {
    if (role === 'NONE') return
    const key = cellKey(lab, slots, role)
    facts[lab].set(key, { slots, role, value })
    if (direct) stated[lab].add(key)
  }

  for (const m of log) {
    switch (m.type) {
      case 'REVISE':
        facts[m.agent].clear()
        for (const key of [...nogoods]) if (key.startsWith(`${m.agent}|`)) nogoods.delete(key)
        break
      case 'WITHDRAW':
        // Rules got tighter: old refusals still hold, old approvals may not.
        for (const [key, fact] of facts[m.agent]) if (fact.value) facts[m.agent].delete(key)
        learn(m.agent, m.slots, m.role, false, true)
        nogoods.add(cellKey(m.agent, m.slots, m.role))
        break
      case 'ACCEPT':
        learn(m.agent, m.slots, m.role, true, true)
        break
      case 'REJECT':
        learn(m.agent, m.slots, m.role, false, true)
        nogoods.add(cellKey(m.agent, m.slots, m.role))
        break
      case 'PROPOSE':
      case 'PASS': {
        const { profile, candidates } = tiers(pub)[m.tier]
        const chosen = m.type === 'PROPOSE' ? m.schedule : null
        for (const c of candidates) {
          if (chosen && pub.labs.every((l) => c[l].join() === chosen[l].join())) break
          if (pub.labs.every((l) => !nogoods.has(cellKey(l, c[l], profile[l]))))
            learn(m.agent, c[m.agent], profile[m.agent], false, false)
        }
        if (chosen) learn(m.agent, chosen[m.agent], profile[m.agent], true, true)
        break
      }
    }
  }
  return expose(pub, facts, stated)
}

export interface Outcome {
  agreement: Pick<Agreement, 'schedule' | 'profile'>
  /** Labs whose private rules changed right before this agreement. */
  changed: LabId[]
}

/** What anyone learns from the agreed schedules alone. No protocol can disclose less than this. */
export function impliedByOutcomes(pub: PublicState, outcomes: readonly Outcome[]): Exposure {
  const { facts, stated } = blank(pub)
  for (const { agreement, changed } of outcomes) {
    for (const lab of changed) facts[lab].clear()
    for (const lab of pub.labs) {
      const role = agreement.profile[lab]
      const slots = agreement.schedule[lab]
      if (role !== 'NONE') facts[lab].set(cellKey(lab, slots, role), { slots, role, value: true })
    }
  }
  return expose(pub, facts, stated)
}

/** Publishing full lists answers every open question. */
export function observeOffers(pub: PublicState, rules: Record<LabId, Rules>): Exposure {
  const { facts, stated } = blank(pub)
  for (const lab of pub.labs)
    for (const role of ['LIMITED', 'FULL'] as const)
      for (const slots of setsFor(pub, lab, role)) {
        const key = cellKey(lab, slots, role)
        facts[lab].set(key, { slots, role, value: valid(rules[lab], slots, role) })
        stated[lab].add(key)
      }
  return expose(pub, facts, stated)
}

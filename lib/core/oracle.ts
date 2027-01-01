import { bookable, valid } from './rules.ts'
import { firstFeasible, sameScore, scoreOf } from './tiers.ts'
import type { Agreement, LabId, Profile, PublicState, Role, Rules, Schedule, Score } from './types.ts'

/** Omniscient planner: sees every private rule. Used only to check the others. */
export const oracle = (pub: PublicState, rules: Record<LabId, Rules>): Agreement =>
  firstFeasible(pub, (lab, slots, role) => valid(rules[lab], slots, role))

export interface Assessment {
  /** What each lab really gets out of its slots, given its private rules. */
  profile: Profile
  score: Score
  optimal: boolean
  violations: { kind: 'double-booking' | 'unavailable-slot' | 'useless-slot'; text: string }[]
}

/** Scores a schedule from any source, including one three chatting LLMs made up. */
export function assess(pub: PublicState, rules: Record<LabId, Rules>, schedule: Schedule): Assessment {
  const violations: Assessment['violations'] = []
  const owner = new Map<number, LabId>()
  const profile: Profile = {}

  for (const lab of pub.labs) {
    const usable = bookable(pub, lab)
    const slots = [...new Set(schedule[lab] ?? [])].sort((a, b) => a - b)
    const real = slots.filter((s) => {
      if (!usable.includes(s)) {
        violations.push({ kind: 'unavailable-slot', text: `${lab} was given slot ${s}, which is not available` })
        return false
      }
      const other = owner.get(s)
      if (other) {
        violations.push({ kind: 'double-booking', text: `Slot ${s} went to both ${other} and ${lab}` })
        return false
      }
      owner.set(s, lab)
      return true
    })
    // History counts even if the schedule forgot to mention it.
    const held = [...new Set([...real, ...usable.filter((s) => pub.used[s] === lab)])].sort((a, b) => a - b)
    const pairs = held.flatMap((a) => held.filter((b) => b > a).map((b) => [a, b]))
    const role: Role = pairs.some((p) => valid(rules[lab], p, 'FULL'))
      ? 'FULL'
      : held.some((s) => valid(rules[lab], [s], 'LIMITED'))
        ? 'LIMITED'
        : 'NONE'
    profile[lab] = role
    const needed = role === 'FULL' ? 2 : role === 'LIMITED' ? 1 : 0
    const open = real.filter((s) => pub.used[s] === undefined)
    if (open.length > 0 && held.length > needed)
      violations.push({ kind: 'useless-slot', text: `${lab} holds more slots than its result can use` })
  }

  const score = scoreOf(pub, profile)
  const broken = violations.some((v) => v.kind !== 'useless-slot')
  return { profile, score, optimal: !broken && sameScore(score, oracle(pub, rules).score), violations }
}

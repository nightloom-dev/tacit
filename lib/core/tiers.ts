import { cellBit, setsFor } from './rules.ts'
import type { Agreement, LabId, Profile, PublicState, Role, Schedule, Score, Slot } from './types.ts'

/** One level of the lab's public fairness rule, best first. */
export interface Tier {
  profile: Profile
  score: Score
  /** Speaks first on this level. Undefined only when nobody gets anything. */
  proposer: LabId | undefined
  /** Asked one by one, in this order. */
  peers: LabId[]
  /** Non-overlapping schedules for this profile, in the public order everyone shares. */
  candidates: Schedule[]
  /** The same candidates as one cell bit per lab, in the order of `pub.labs`. */
  cells: number[][]
}

const ROLES: Role[] = ['FULL', 'LIMITED', 'NONE']

export function scoreOf(pub: PublicState, profile: Profile): Score {
  const full = pub.labs.filter((l) => profile[l] === 'FULL')
  return [
    pub.labs.filter((l) => profile[l] !== 'NONE').length,
    full.length,
    full.reduce((sum, l) => sum + pub.shortfall[l], 0),
  ]
}

export const sameScore = (a: Score, b: Score) => a.every((v, i) => v === b[i])

const cache = new WeakMap<PublicState, Tier[]>()

/** All reachable fairness levels. Depends on public data only, so every agent derives the same list. */
export function tiers(pub: PublicState): Tier[] {
  const hit = cache.get(pub)
  if (hit) return hit

  let profiles: Profile[] = [{}]
  for (const lab of pub.labs) profiles = profiles.flatMap((p) => ROLES.map((role) => ({ ...p, [lab]: role })))

  const byShortfall = (labs: LabId[]) =>
    [...labs].sort((a, b) => pub.shortfall[b] - pub.shortfall[a] || (a < b ? -1 : 1))

  const result = profiles
    .map((profile) => ({ profile, score: scoreOf(pub, profile) }))
    // Array.prototype.sort is stable, so full ties keep the order of `pub.labs`.
    .sort((a, b) => b.score[0] - a.score[0] || b.score[1] - a.score[1] || b.score[2] - a.score[2])
    .map(({ profile, score }): Tier => {
      const withRole = (role: Role) => byShortfall(pub.labs.filter((l) => profile[l] === role))
      const proposer = withRole('FULL')[0] ?? withRole('LIMITED')[0]
      const schedules = candidates(pub, profile)
      return {
        profile,
        score,
        proposer,
        peers: byShortfall(pub.labs.filter((l) => l !== proposer && profile[l] !== 'NONE')),
        candidates: schedules,
        cells: schedules.map((c) => pub.labs.map((l) => cellBit(c[l]))),
      }
    })
    .filter((t) => t.candidates.length > 0)

  cache.set(pub, result)
  return result
}

function candidates(pub: PublicState, profile: Profile): Schedule[] {
  let partial: Schedule[] = [{}]
  for (const lab of pub.labs) {
    const options = setsFor(pub, lab, profile[lab])
    partial = partial.flatMap((schedule) => {
      const taken = new Set<Slot>(Object.values(schedule).flat())
      return options.filter((set) => !set.some((s) => taken.has(s))).map((set) => ({ ...schedule, [lab]: set }))
    })
  }
  return partial
    .map((schedule) => {
      let moved = 0
      let open = 0
      for (const lab of pub.labs)
        for (const slot of schedule[lab]) {
          if (pub.used[slot] !== undefined) continue
          open++
          if (pub.baseline[slot - 1] !== lab) moved++
        }
      return { schedule, moved, open, lex: pub.labs.map((l) => schedule[l].join('')).join('|') }
    })
    .sort((a, b) => a.moved - b.moved || a.open - b.open || (a.lex < b.lex ? -1 : 1))
    .map((c) => c.schedule)
}

/** Best level where some schedule satisfies everyone, given a checker that may see private data. */
export function firstFeasible(
  pub: PublicState,
  ok: (lab: LabId, slots: Slot[], role: Role) => boolean,
): Agreement {
  const all = tiers(pub)
  for (let tier = 0; tier < all.length; tier++) {
    const { profile, score } = all[tier]
    const schedule = all[tier].candidates.find((c) => pub.labs.every((l) => ok(l, c[l], profile[l])))
    if (schedule) return { tier, schedule, profile, score }
  }
  throw new Error('unreachable: the empty schedule is always feasible')
}

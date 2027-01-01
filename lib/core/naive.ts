import { setsFor, valid } from './rules.ts'
import { firstFeasible } from './tiers.ts'
import type { Agreement, LabId, PublicState, Rules, Slot } from './types.ts'

export type Offers = Record<LabId, { LIMITED: Slot[][]; FULL: Slot[][] }>

/** Baseline: no reasons given, but every lab publishes the full list of slot sets that work for it. */
export function naiveOffers(pub: PublicState, rules: Record<LabId, Rules>): Offers {
  return Object.fromEntries(
    pub.labs.map((lab) => [
      lab,
      {
        LIMITED: setsFor(pub, lab, 'LIMITED').filter((s) => valid(rules[lab], s, 'LIMITED')),
        FULL: setsFor(pub, lab, 'FULL').filter((s) => valid(rules[lab], s, 'FULL')),
      },
    ]),
  )
}

/** Everyone applies the same public rule to the published lists. */
export function naiveAgreement(pub: PublicState, offers: Offers): Agreement {
  return firstFeasible(
    pub,
    (lab, slots, role) => role === 'NONE' || offers[lab][role].some((s) => s.join() === slots.join()),
  )
}

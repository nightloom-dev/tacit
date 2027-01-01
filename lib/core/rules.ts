import type { LabId, PublicState, Role, Rules, Slot } from './types.ts'

export const SLOTS: readonly Slot[] = [1, 2, 3, 4, 5, 6]
export const SINGLES: readonly Slot[][] = SLOTS.map((s) => [s])
export const PAIRS: readonly Slot[][] = SLOTS.flatMap((a) => SLOTS.filter((b) => b > a).map((b) => [a, b]))

/** Does this exact set of slots give the lab this result? */
export function valid(rules: Rules, slots: readonly Slot[], role: Role): boolean {
  if (role === 'NONE') return slots.length === 0
  if (!slots.every((s) => rules.eligible.includes(s))) return false
  if (role === 'LIMITED') return slots.length === 1
  return slots.length === 2 && (rules.maxGap === null || slots[1] - slots[0] - 1 <= rules.maxGap)
}

/** Slots a lab could still count: not offline and not used up by someone else. */
export function bookable(pub: PublicState, lab: LabId): Slot[] {
  return SLOTS.filter((s) => !pub.offline.includes(s) && (pub.used[s] === undefined || pub.used[s] === lab))
}

/** Every publicly possible slot set for a lab in a given role. */
export function setsFor(pub: PublicState, lab: LabId, role: Role): Slot[][] {
  if (role === 'NONE') return [[]]
  const open = bookable(pub, lab)
  return (role === 'LIMITED' ? SINGLES : PAIRS).filter((set) => set.every((s) => open.includes(s)))
}

/** Identifies one private yes/no fact: "does `slots` give `lab` the result `role`?" */
export const cellKey = (lab: LabId, slots: readonly Slot[], role: Role) => `${lab}|${slots.join(',')}|${role}`

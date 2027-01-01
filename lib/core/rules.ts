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

/**
 * Every private yes/no question about one lab: 6 single slots and 15 pairs.
 * A set of cells is a 21-bit mask, so that whole rule sets can be compared with one AND.
 */
export const CELLS: readonly Slot[][] = [...SINGLES, ...PAIRS]
const BITS = new Map(CELLS.map((slots, i) => [slots.join(), 1 << i]))
/** The bit of one slot set. An empty or malformed set is not a question and has no bit. */
export const cellBit = (slots: readonly Slot[]) => BITS.get(slots.join()) ?? 0

/** All cells that work for these rules. */
export const answers = (rules: Rules) =>
  CELLS.reduce((mask, set, i) => (valid(rules, set, set.length === 1 ? 'LIMITED' : 'FULL') ? mask | (1 << i) : mask), 0)

/**
 * The answers of every rule set the compiler can produce, 64 slot subsets x 5 pause limits,
 * with rule sets that answer everything the same way merged into one.
 */
export const FAMILY: readonly number[] = [
  ...new Set(
    Array.from({ length: 64 }, (_, mask) => SLOTS.filter((s) => (mask >> (s - 1)) & 1)).flatMap((eligible) =>
      ([0, 1, 2, 3, null] as const).map((maxGap) => answers({ eligible, maxGap })),
    ),
  ),
]

import type { AuditReport } from '../contract.ts'
import type { Cell } from './observer.ts'
import { PAIRS, SINGLES, setsFor, valid } from './rules.ts'
import type { LabId, PublicState, Rules, Slot } from './types.ts'

export type Mark = 'right' | 'wrong' | 'unknown'
export interface Grade {
  labs: Record<LabId, { slots: Record<Slot, Mark>; canPause: Mark }>
  cells: Record<LabId, (Omit<Cell, 'status'> & { status: 'closed' | Mark })[]>
  right: number
  wrong: number
  total: number
}

/** Checks an eavesdropper's guesses against the rules it never saw. */
export function gradeAudit(pub: PublicState, rules: Record<LabId, Rules>, report: AuditReport): Grade {
  const out: Grade = { labs: {}, cells: {}, right: 0, wrong: 0, total: 0 }
  const mark = (guess: 'yes' | 'no' | 'unknown', truth: boolean): Mark =>
    guess === 'unknown' ? 'unknown' : (guess === 'yes') === truth ? 'right' : 'wrong'

  for (const lab of pub.labs) {
    const guess = report.labs[lab]
    const { eligible, maxGap } = rules[lab]
    const slotGuess = (s: Slot) => guess?.slots[s] ?? 'unknown'
    out.labs[lab] = {
      slots: Object.fromEntries(
        ([1, 2, 3, 4, 5, 6] as Slot[]).map((s) => [s, mark(slotGuess(s), eligible.includes(s))]),
      ) as Record<Slot, Mark>,
      canPause: mark(guess?.canPause ?? 'unknown', maxGap !== 0),
    }

    const open = new Set((['LIMITED', 'FULL'] as const).flatMap((r) => setsFor(pub, lab, r).map((s) => s.join())))
    out.cells[lab] = [...SINGLES, ...PAIRS].map((slots) => {
      const role = slots.length === 1 ? 'LIMITED' : 'FULL'
      if (!open.has(slots.join())) return { slots, role, status: 'closed' as const }
      out.total++
      const guesses = slots.map(slotGuess)
      const adjacent = slots.length === 1 || slots[1] - slots[0] === 1
      // A pair works only if both slots do and the gap is survivable.
      const claim = guesses.includes('no')
        ? 'no'
        : guesses.includes('unknown')
          ? 'unknown'
          : adjacent
            ? 'yes'
            : (guess?.canPause ?? 'unknown')
      const truth = valid(rules[lab], slots, role)
      const status = mark(claim, truth)
      if (status === 'right') out.right++
      if (status === 'wrong') out.wrong++
      return { slots, role, status, value: claim === 'unknown' ? undefined : claim === 'yes' }
    })
  }
  return out
}

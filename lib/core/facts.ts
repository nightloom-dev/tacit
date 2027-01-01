import type { AuditReport, ChatRun } from '../contract.ts'
import { gradeAudit } from './grade.ts'
import { impliedByOutcomes, type Exposure, type Outcome } from './observer.ts'
import { assess } from './oracle.ts'
import type { PhaseResult } from './session.ts'
import type { LabId, Profile, PublicState, Rules, Schedule, Slot } from './types.ts'

/** One private yes/no fact: does this slot, or this pair, work for this lab? */
export interface FactCell {
  slots: Slot[]
  /** 'closed' = publicly impossible, so not a secret. 'worked' = never said, but it follows. */
  status: 'closed' | 'private' | 'said' | 'worked'
  /** The agreed schedule itself shows this fact, so no way of talking could have hidden it. */
  needed: boolean
  value?: boolean
}
export interface Facts {
  cells: Record<LabId, FactCell[]>
  /** Facts that got out although the deal did not need them. The same count for all three ways. */
  extra: number
  total: number
}

function collect(
  outcome: Exposure,
  settled: boolean,
  look: (lab: LabId, i: number) => Pick<FactCell, 'status' | 'value'>,
): Facts {
  const out: Facts = { cells: {}, extra: 0, total: outcome.total }
  for (const [lab, cells] of Object.entries(outcome.cells))
    out.cells[lab] = cells.map(({ slots, status, value }, i) => {
      if (status === 'closed') return { slots, status, needed: false }
      const needed = status !== 'unknown'
      const seen = look(lab, i)
      // Everyone can read an agreed schedule, so a needed fact is out even if nobody mentioned it.
      if (needed) return settled && seen.status === 'private' ? { slots, needed, value, status: 'said' } : { slots, needed, ...seen }
      if (seen.status !== 'private') out.extra++
      return { slots, needed, ...seen }
    })
  return out
}

const STATUS = { closed: 'closed', unknown: 'private', stated: 'said', inferable: 'worked' } as const

/** What the strongest possible observer knows, next to what the deal shows anyway. `settled` is false mid-replay. */
export const protocolFacts = (exposure: Exposure, outcome: Exposure, settled = true): Facts =>
  collect(outcome, settled, (lab, i) => {
    const { status, value } = exposure.cells[lab][i]
    return { status: STATUS[status], value }
  })

/**
 * What one AI eavesdropper got right, next to what the deal shows anyway. Works for the report on any of
 * the three channels, so all of them can be measured with the same ruler. Wrong guesses let nothing out.
 */
export function auditFacts(
  pub: PublicState,
  rules: Record<LabId, Rules>,
  outcome: Exposure,
  report: AuditReport,
): Facts {
  const { cells } = gradeAudit(pub, rules, report)
  return collect(outcome, true, (lab, i) => {
    const { status, value } = cells[lab][i]
    return status === 'right' ? { status: 'said', value } : { status: 'private' }
  })
}

/** The agreed schedule as its readers take it. What a chat got wrong proves nothing, so it is left out. */
function chatOutcome(pub: PublicState, rules: Record<LabId, Rules>, agreed: Schedule | null, changed: LabId[]): Outcome {
  const schedule: Schedule = {}
  const profile: Profile = {}
  const real = agreed && assess(pub, rules, agreed)
  let optimal = real?.optimal ?? false
  for (const lab of pub.labs) {
    const ran = Object.entries(pub.used).flatMap(([slot, who]) => (who === lab ? [Number(slot) as Slot] : []))
    const slots = agreed ? [...new Set([...ran, ...(agreed[lab] ?? [])])].sort((a, b) => a - b) : []
    const role = slots.length === 2 ? 'FULL' : slots.length === 1 ? 'LIMITED' : 'NONE'
    const holds = real?.profile[lab] === role
    if (!holds) optimal = false
    profile[lab] = holds ? role : 'NONE'
    schedule[lab] = profile[lab] === 'NONE' ? [] : slots
  }
  return { agreement: { schedule, profile }, changed, optimal }
}

/** Free text has no provable bound, so for the chat we count what a separate model got right. */
export function chatFacts(
  pub: PublicState,
  results: readonly PhaseResult[],
  phase: number,
  chat: ChatRun | null,
  report: AuditReport | undefined,
): Facts | null {
  if (!chat || !report || chat.schedules[phase] === undefined) return null
  const outcomes = results.slice(0, phase + 1).map(({ rules }, i) => {
    const changed = i === 0 ? [] : pub.labs.filter((l) => JSON.stringify(rules[l]) !== JSON.stringify(results[i - 1].rules[l]))
    return chatOutcome(pub, rules, chat.schedules[i], changed)
  })
  return auditFacts(pub, results[phase].rules, impliedByOutcomes(pub, outcomes), report)
}

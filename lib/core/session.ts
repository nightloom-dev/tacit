import { naiveAgreement, naiveOffers, type Offers } from './naive.ts'
import { impliedByOutcomes, observe, observeOffers, type Exposure, type Outcome, type PhaseChange } from './observer.ts'
import { oracle } from './oracle.ts'
import { Agent, derive, runBus } from './protocol.ts'
import type { Agreement, LabId, Msg, PublicState, Rules } from './types.ts'

interface Outcomes {
  agreement: Agreement
  /** What an observer of the wire knows. */
  exposure: Exposure
  /** What the agreed schedules show on their own. No protocol can disclose less. */
  outcome: Exposure
}

export interface PhaseResult {
  /** Private rules in force during this phase. */
  rules: Record<LabId, Rules>
  oracle: Agreement
  leastsaid: Outcomes & {
    log: Msg[]
    /** Index of the first message of this phase. */
    from: number
    /** Who changed and when, up to this phase. Pass it to `observe` together with any part of `log`. */
    changes: PhaseChange[]
  }
  naive: Outcomes & { offers: Offers }
}

/** Runs both deterministic protocols through an initial state and any later private changes. */
export function runPhases(pub: PublicState, phases: readonly Record<LabId, Rules>[]): PhaseResult[] {
  const agents = pub.labs.map((lab) => new Agent(lab, phases[0][lab]))
  const ours: Outcome[] = []
  const naive: Outcome[] = []
  const changes: PhaseChange[] = []
  let log: Msg[] = []

  return phases.map((rules, i) => {
    const from = log.length
    const changed = i === 0 ? [] : pub.labs.filter((l) => JSON.stringify(rules[l]) !== JSON.stringify(phases[i - 1][l]))
    if (i > 0) changes.push({ from, changed })
    // All changes of a phase are in force before anyone negotiates again, so nobody answers by outdated rules.
    const news = agents.filter((a) => changed.includes(a.id)).flatMap((a) => a.update(pub, log, rules[a.id]))
    log = runBus(pub, agents, [...log, ...news])

    const agreement = derive(pub, log).current!
    const offers = naiveOffers(pub, rules)
    const naiveResult = naiveAgreement(pub, offers)
    ours.push({ agreement, changed })
    naive.push({ agreement: naiveResult, changed })
    return {
      rules,
      oracle: oracle(pub, rules),
      leastsaid: {
        log,
        from,
        changes: [...changes],
        agreement,
        exposure: observe(pub, log, changes),
        outcome: impliedByOutcomes(pub, ours),
      },
      naive: {
        offers,
        agreement: naiveResult,
        exposure: observeOffers(pub, rules),
        outcome: impliedByOutcomes(pub, naive),
      },
    }
  })
}

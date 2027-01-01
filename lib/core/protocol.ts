import { cellKey, setsFor, valid } from './rules.ts'
import { sameScore, tiers } from './tiers.ts'
import type { Agreement, LabId, Msg, PublicState, Role, Rules, Schedule, Slot } from './types.ts'

export interface ProtocolState {
  /** Slot sets their owners have already refused. */
  nogoods: ReadonlySet<string>
  tier: number
  proposal: Schedule | null
  /** Whose answer the current proposal is waiting for. */
  asked: LabId | null
  /** Last schedule everyone accepted. */
  current: Agreement | null
  agreed: boolean
}

/**
 * Replays the public log. Pure, and uses nothing private: each agent runs it on its own
 * and reaches the same state, which is why nobody has to coordinate the negotiation.
 */
export function derive(pub: PublicState, log: readonly Msg[]): ProtocolState {
  const levels = tiers(pub)
  const nogoods = new Set<string>()
  let accepted = new Set<string>() // valid for one epoch only: private rules may change between epochs
  let tier = 0
  let end = levels.length
  let proposal: Schedule | null = null
  let current: Agreement | null = null
  let agreed = false
  let justRevised = false

  const agree = (schedule: Schedule) => {
    current = { tier, schedule, profile: levels[tier].profile, score: levels[tier].score }
    proposal = null
    agreed = true
  }
  /** The last level gives nobody anything, so there is nothing to ask. */
  const enterLevel = () => {
    if (levels[tier].proposer === undefined) agree(levels[tier].candidates[0])
  }
  const nextAsked = () =>
    levels[tier].peers.find((l) => !accepted.has(cellKey(l, proposal![l], levels[tier].profile[l]))) ?? null
  const settle = () => {
    if (proposal && nextAsked() === null) agree(proposal)
  }
  const startEpoch = (from: number, to: number) => {
    accepted = new Set()
    proposal = null
    agreed = false
    tier = from
    end = to
  }
  /** First level exactly as good as the current agreement. */
  const currentLevel = () => levels.findIndex((l) => sameScore(l.score, current!.score))

  enterLevel()
  for (const m of log) {
    const revisedBefore = justRevised
    justRevised = false
    switch (m.type) {
      case 'PROPOSE':
        proposal = m.schedule
        settle()
        break
      case 'ACCEPT':
        accepted.add(cellKey(m.agent, m.slots, m.role))
        settle()
        break
      case 'REJECT':
        nogoods.add(cellKey(m.agent, m.slots, m.role))
        proposal = null
        break
      case 'PASS':
        tier++
        if (tier >= end) {
          // A REVISE epoch found nothing strictly better, so the old agreement stands.
          tier = current!.tier
          agreed = true
        } else enterLevel()
        break
      case 'REVISE':
        for (const key of [...nogoods]) if (key.startsWith(`${m.agent}|`)) nogoods.delete(key)
        justRevised = true
        if (currentLevel() > 0) startEpoch(0, currentLevel())
        break
      case 'WITHDRAW':
        nogoods.add(cellKey(m.agent, m.slots, m.role))
        // After a pure tightening, every better level is still impossible: no need to ask again.
        startEpoch(revisedBefore ? 0 : currentLevel(), levels.length)
        break
    }
  }
  return { nogoods, tier, proposal, asked: proposal ? nextAsked() : null, current, agreed }
}

/** One lab's negotiator. Its rules are unreachable from outside; only protocol messages come out. */
export class Agent {
  readonly id: LabId
  #rules: Rules

  constructor(id: LabId, rules: Rules) {
    this.id = id
    this.#rules = rules
  }

  /** My next message, or null when it is not my turn. */
  step(pub: PublicState, log: readonly Msg[]): Msg | null {
    const state = derive(pub, log)
    if (state.agreed) return null
    const { profile, proposer, candidates } = tiers(pub)[state.tier]

    if (state.proposal) {
      if (state.asked !== this.id) return null
      const slots = state.proposal[this.id]
      const role = profile[this.id]
      return { type: valid(this.#rules, slots, role) ? 'ACCEPT' : 'REJECT', agent: this.id, slots, role }
    }

    if (proposer !== this.id) return null
    const schedule = candidates.find(
      (c) =>
        valid(this.#rules, c[this.id], profile[this.id]) &&
        pub.labs.every((l) => !state.nogoods.has(cellKey(l, c[l], profile[l]))),
    )
    return schedule
      ? { type: 'PROPOSE', agent: this.id, tier: state.tier, schedule }
      : { type: 'PASS', agent: this.id, tier: state.tier }
  }

  /** Swap in new private rules and say only what the others need to know. Often that is nothing. */
  update(pub: PublicState, log: readonly Msg[], next: Rules): Msg[] {
    const { agreed, current, nogoods } = derive(pub, log)
    if (!agreed || !current) throw new Error('rules can only change between negotiations')
    const old = this.#rules
    this.#rules = next

    const gained = (['LIMITED', 'FULL'] as Role[]).some((role) =>
      setsFor(pub, this.id, role).some((s) => !valid(old, s, role) && valid(next, s, role)),
    )
    const refusedBefore = [...nogoods].some((key) => key.startsWith(`${this.id}|`))
    const slots: Slot[] = current.schedule[this.id]
    const role = current.profile[this.id]

    const out: Msg[] = []
    if (gained && (current.tier > 0 || refusedBefore)) out.push({ type: 'REVISE', agent: this.id })
    if (!valid(next, slots, role)) out.push({ type: 'WITHDRAW', agent: this.id, slots, role })
    return out
  }
}

const MAX_TURNS = 5000

/** A dumb wire: asks who wants to speak and appends the answer. No negotiation logic lives here. */
export function runBus(pub: PublicState, agents: readonly Agent[], log: readonly Msg[] = []): Msg[] {
  const out = [...log]
  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const said = agents.map((a) => a.step(pub, out)).filter((m) => m !== null)
    if (said.length > 1) throw new Error('protocol error: two agents spoke at once')
    if (said.length === 0) {
      if (derive(pub, out).agreed) return out
      throw new Error('protocol error: nobody spoke before an agreement')
    }
    out.push(said[0])
  }
  throw new Error('protocol error: no agreement within the turn limit')
}

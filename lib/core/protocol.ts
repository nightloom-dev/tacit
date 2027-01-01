import { FAMILY, cellBit, cellKey, setsFor, valid } from './rules.ts'
import { sameScore, tiers, type Tier } from './tiers.ts'
import type { Agreement, LabId, Msg, PublicState, Role, Rules, Schedule, Slot } from './types.ts'

/** Cells that one message says work, and do not work, for its author. */
export type Claim = readonly [works: number, fails: number]

export interface ProtocolState {
  /** Cells each owner has refused since it last reopened its answers. */
  nogoods: Readonly<Record<LabId, number>>
  tier: number
  proposal: Schedule | null
  /** Whose answer the current proposal is waiting for. */
  asked: LabId | null
  /** Last schedule everyone accepted. */
  current: Agreement | null
  agreed: boolean
  /** One entry per message. null = the message broke the protocol, so everyone ignores it. */
  claims: readonly (Claim | null)[]
}

/** Does candidate `i` of a level contain a part that its owner has already refused? */
const blocked = (pub: PublicState, level: Tier, i: number, nogoods: ProtocolState['nogoods']) =>
  pub.labs.some((lab, l) => (level.cells[i][l] & nogoods[lab]) !== 0)

/**
 * If an agreement stands and this lab's rules may have changed since: would the lab have had to
 * say so, had anything new become possible? If yes, all its old refusals still hold.
 */
export const gainIsAnnounced = ({ current, nogoods }: Pick<ProtocolState, 'current' | 'nogoods'>, lab: LabId) =>
  current!.tier > 0 || nogoods[lab] !== 0

/**
 * The latest replay per case, continued when a log only got longer. All three agents, and then the page,
 * ask about the same log in a row. Messages are never changed after they are sent, so comparing references
 * is enough. This saves time only: `derive` gives the same answer without it.
 */
const latest = new WeakMap<PublicState, { heard: Msg[]; state: ProtocolState; replay: ReturnType<typeof startReplay> }>()

/**
 * Replays the public log. Pure, and uses nothing private: each agent runs it on its own
 * and reaches the same state, which is why nobody has to coordinate the negotiation.
 *
 * A message counts only if it is its author's turn, it answers what was asked, and some rule set
 * fits everything the author has said since its rules could last change. Others are ignored.
 */
export function derive(pub: PublicState, log: readonly Msg[]): ProtocolState {
  let last = latest.get(pub)
  if (!last || last.heard.length > log.length || !last.heard.every((m, i) => m === log[i])) {
    const replay = startReplay(pub)
    last = { heard: [], state: replay.state(), replay }
    latest.set(pub, last)
  }
  if (last.heard.length < log.length) {
    for (const m of log.slice(last.heard.length)) {
      last.replay.hear(m)
      last.heard.push(m)
    }
    last.state = last.replay.state()
  }
  return last.state
}

function startReplay(pub: PublicState) {
  const levels = tiers(pub)
  const zero = () => Object.fromEntries(pub.labs.map((l) => [l, 0])) as Record<LabId, number>
  const nogoods = zero()
  const works = zero()
  const fails = zero()
  let accepted = new Set<string>() // valid for one epoch only: private rules may change between epochs
  let tier = 0
  let end = levels.length
  let proposal: Schedule | null = null
  let current: Agreement | null = null
  let agreed = false
  /** Somebody has negotiated since the epoch began, so it is too late to announce a change. */
  let talking = true
  // Changes of several labs can arrive together and in any order. Both flags last until the next agreement.
  let revised = false // something new is possible: better levels are worth asking about again
  let dead = false // the old agreement no longer works: every level down to the last is open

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
  /** First level exactly as good as the current agreement. */
  const currentLevel = () => levels.findIndex((l) => sameScore(l.score, current!.score))
  const startEpoch = () => {
    accepted = new Set()
    proposal = null
    agreed = false
    talking = false
    // After a pure tightening, every better level is still impossible: no need to ask again.
    tier = revised ? 0 : currentLevel()
    end = dead ? levels.length : currentLevel()
  }
  /** Notes what a lab claims, unless no possible rule set fits it together with the earlier claims. */
  const learn = (lab: LabId, yes: number, no: number): Claim | null => {
    const y = works[lab] | yes
    const n = fails[lab] | no
    if (!FAMILY.some((shape) => (shape & y) === y && (shape & n) === 0)) return null
    works[lab] = y
    fails[lab] = n
    return [yes, no]
  }

  const hear = (m: Msg): Claim | null => {
    const level = levels[tier]
    switch (m.type) {
      case 'PROPOSE':
      case 'PASS': {
        if (agreed || proposal || m.agent !== level.proposer || m.tier !== tier) return null
        const all = level.candidates
        let at = all.length
        if (m.type === 'PROPOSE') {
          at = all.indexOf(m.schedule)
          if (at < 0) at = all.findIndex((c) => pub.labs.every((l) => c[l].join() === m.schedule[l]?.join()))
          if (at < 0 || blocked(pub, level, at, nogoods)) return null
        }
        // Skipping an earlier candidate says that it does not work for the proposer.
        const me = pub.labs.indexOf(m.agent)
        let no = 0
        for (let i = 0; i < at; i++) {
          const bit = level.cells[i][me]
          if (!(no & bit) && !blocked(pub, level, i, nogoods)) no |= bit
        }
        const claim = learn(m.agent, level.cells[at]?.[me] ?? 0, no)
        if (!claim) return null
        talking = true
        if (m.type === 'PROPOSE') {
          proposal = all[at]
          settle()
        } else if (++tier < end) enterLevel()
        else {
          // Nothing strictly better was found and the old agreement still works, so it stands.
          tier = current!.tier
          agreed = true
        }
        return claim
      }
      case 'ACCEPT':
      case 'REJECT': {
        if (!proposal || m.agent !== nextAsked()) return null
        if (m.role !== level.profile[m.agent] || m.slots.join() !== proposal[m.agent].join()) return null
        const bit = cellBit(m.slots)
        const claim = m.type === 'ACCEPT' ? learn(m.agent, bit, 0) : learn(m.agent, 0, bit)
        if (!claim) return null
        if (m.type === 'ACCEPT') {
          accepted.add(cellKey(m.agent, m.slots, m.role))
          settle()
        } else {
          nogoods[m.agent] |= bit
          proposal = null
        }
        return claim
      }
      case 'REVISE':
      case 'WITHDRAW': {
        if (!current || (!agreed && talking) || !pub.labs.includes(m.agent)) return null
        const { schedule, profile } = current
        if (m.type === 'WITHDRAW' && (m.role !== profile[m.agent] || m.slots.join() !== schedule[m.agent].join() || !m.slots.length))
          return null
        if (agreed) {
          revised = dead = false
          // Any lab may have changed without a word. What its silence guarantees is still known.
          for (const l of pub.labs) {
            works[l] = cellBit(schedule[l])
            if (!gainIsAnnounced({ current, nogoods }, l)) fails[l] = 0
          }
        }
        if (m.type === 'REVISE') {
          nogoods[m.agent] = fails[m.agent] = 0
          revised = true
          // On the best level there is nothing to gain, unless the agreement has to be replaced anyway.
          if (dead || currentLevel() > 0) startEpoch()
          return [0, 0]
        }
        const bit = cellBit(m.slots)
        works[m.agent] = 0
        fails[m.agent] |= bit
        nogoods[m.agent] |= bit
        dead = true
        startEpoch()
        return [0, bit]
      }
    }
  }

  enterLevel()
  const claims: (Claim | null)[] = []
  return {
    hear: (m: Msg) => void claims.push(hear(m)),
    state: (): ProtocolState => ({
      nogoods: { ...nogoods },
      tier,
      proposal,
      asked: proposal ? nextAsked() : null,
      current,
      agreed,
      claims: [...claims],
    }),
  }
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
    const level = tiers(pub)[state.tier]
    const { profile, proposer, candidates } = level

    if (state.proposal) {
      if (state.asked !== this.id) return null
      const slots = state.proposal[this.id]
      const role = profile[this.id]
      return { type: valid(this.#rules, slots, role) ? 'ACCEPT' : 'REJECT', agent: this.id, slots, role }
    }

    if (proposer !== this.id) return null
    const schedule = candidates.find(
      (c, i) => !blocked(pub, level, i, state.nogoods) && valid(this.#rules, c[this.id], profile[this.id]),
    )
    return schedule
      ? { type: 'PROPOSE', agent: this.id, tier: state.tier, schedule }
      : { type: 'PASS', agent: this.id, tier: state.tier }
  }

  /**
   * Swap in new private rules and say only what the others need to know. Often that is nothing.
   * Labs that change at the same time all pass the same agreed log and append their messages in any order.
   */
  update(pub: PublicState, log: readonly Msg[], next: Rules): Msg[] {
    const state = derive(pub, log)
    const { agreed, current } = state
    if (!agreed || !current) throw new Error('rules can only change between negotiations')
    const old = this.#rules
    this.#rules = next

    const gained = (['LIMITED', 'FULL'] as Role[]).some((role) =>
      setsFor(pub, this.id, role).some((s) => !valid(old, s, role) && valid(next, s, role)),
    )
    const slots: Slot[] = current.schedule[this.id]
    const role = current.profile[this.id]

    const out: Msg[] = []
    if (gained && gainIsAnnounced(state, this.id)) out.push({ type: 'REVISE', agent: this.id })
    if (!valid(next, slots, role)) out.push({ type: 'WITHDRAW', agent: this.id, slots, role })
    return out
  }
}

const MAX_TURNS = 5000

/** A dumb wire: asks who wants to speak and appends the answer. No negotiation logic lives here. */
export function runBus(pub: PublicState, agents: readonly Agent[], log: readonly Msg[] = []): Msg[] {
  const out = [...log]
  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const { agreed, claims } = derive(pub, out)
    // An ignored message changes nothing, so its author would repeat it forever.
    if (turn > 0 && claims.at(-1) === null) throw new Error(`protocol error: ${out.at(-1)!.agent} sent an invalid message`)
    if (agreed) return out
    const said = agents.map((a) => a.step(pub, out)).filter((m) => m !== null)
    if (said.length > 1) throw new Error('protocol error: two agents spoke at once')
    if (said.length === 0) throw new Error('protocol error: nobody spoke before an agreement')
    out.push(said[0])
  }
  throw new Error('protocol error: no agreement within the turn limit')
}

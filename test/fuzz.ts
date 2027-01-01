import assert from 'node:assert/strict'
import { protocolFacts } from '../lib/core/facts.ts'
import { impliedByOutcomes, observe, type Exposure, type Outcome, type PhaseChange } from '../lib/core/observer.ts'
import { oracle } from '../lib/core/oracle.ts'
import { Agent, derive, runBus } from '../lib/core/protocol.ts'
import { SLOTS, valid } from '../lib/core/rules.ts'
import type { LabId, PublicState, Rules, Slot } from '../lib/core/types.ts'

export const LABS = ['A', 'B', 'C']

/** Repeatable random cases. */
export function dice(seed: number) {
  let x = seed >>> 0
  const random = () => (x = (Math.imul(x, 1664525) + 1013904223) >>> 0) / 2 ** 32
  const int = (n: number) => Math.floor(random() * n)
  const randomRules = (): Rules => {
    const from = 1 + int(6)
    const to = from + int(7 - from)
    return {
      eligible: SLOTS.filter((s) => s >= from && s <= to && random() > 0.12),
      maxGap: ([0, 0, 0, null, null, 1, 2, 3] as const)[int(8)],
    }
  }
  const randomPublic = (): PublicState => {
    const offline = random() < 0.8 ? [(2 + int(5)) as Slot] : []
    const used: PublicState['used'] = {}
    for (let s = 1, n = int(3); s <= n; s++) if (!offline.includes(s as Slot)) used[s as Slot] = LABS[int(3)]
    return {
      labs: LABS,
      shortfall: { A: int(4), B: int(4), C: int(4) },
      baseline: ['A', 'A', 'B', 'B', 'C', 'C'],
      used,
      offline,
    }
  }
  return { int, randomRules, randomPublic }
}

/**
 * The best score there is, found by giving every slot to every lab in turn. Written from the brief alone:
 * it shares no code with lib/core, so a mistake in the levels or in `valid` can't hide in both.
 */
export function bruteForce(pub: PublicState, rules: Record<LabId, Rules>): number[] {
  const result = (lab: LabId, held: number[]) => {
    const good = held.filter((s) => (rules[lab].eligible as number[]).includes(s))
    const pause = rules[lab].maxGap ?? 99
    for (const a of good) for (const b of good) if (b > a && b - a - 1 <= pause) return 2
    return good.length ? 1 : 0
  }
  const table = Object.fromEntries(
    pub.labs.map((lab) => [
      lab,
      Array.from({ length: 64 }, (_, mask) => result(lab, [1, 2, 3, 4, 5, 6].filter((s) => mask & (2 ** (s - 1))))),
    ]),
  )
  let best = [-1, 0, 0]
  const deal = (slot: number, held: Record<LabId, number>) => {
    if (slot > 6) {
      const got = pub.labs.map((l) => table[l][held[l]])
      const score = [
        got.filter((r) => r > 0).length,
        got.filter((r) => r === 2).length,
        pub.labs.reduce((sum, l, i) => sum + (got[i] === 2 ? pub.shortfall[l] : 0), 0),
      ]
      const diff = score.map((v, i) => v - best[i]).find((d) => d !== 0) ?? 0
      if (diff > 0) best = score
      return
    }
    if ((pub.offline as number[]).includes(slot)) return deal(slot + 1, held)
    const owner = pub.used[slot as Slot]
    // An extra slot never makes a result worse, so no slot has to stay empty.
    for (const lab of owner ? [owner] : pub.labs) deal(slot + 1, { ...held, [lab]: held[lab] + 2 ** (slot - 1) })
  }
  deal(1, Object.fromEntries(pub.labs.map((l) => [l, 0])))
  return best
}

/** Random labs with chains of private changes, often several at once. Every state is checked in full. */
export function fuzz(seed: number, sessions: number) {
  const { int, randomRules, randomPublic } = dice(seed)
  const count = { joint: 0, dropAndGain: 0 }

  for (let i = 0; i < sessions; i++) {
    const pub = randomPublic()
    const rules: Record<LabId, Rules> = { A: randomRules(), B: randomRules(), C: randomRules() }
    const agents = LABS.map((l) => new Agent(l, rules[l]))
    let log = runBus(pub, agents) // throws if two agents speak at once or nobody does
    const changes: PhaseChange[] = []
    const outcomes: Outcome[] = []

    for (let change = 0; change <= 4; change++) {
      const where = `seed ${seed}#${i}.${change}`
      let changed: LabId[] = []
      if (change > 0) {
        // One lab, two or all three, and their messages arrive in any order.
        const order = [...agents].sort(() => int(2) - 0.5).slice(0, 1 + int(3))
        changed = order.map((a) => a.id)
        for (const l of changed) rules[l] = randomRules()
        const news = order.flatMap((a) => a.update(pub, log, rules[a.id]))
        changes.push({ from: log.length, changed })
        log = runBus(pub, agents, [...log, ...news])
        if (new Set(news.map((m) => m.agent)).size > 1) {
          count.joint++
          if (news.some((m) => m.type === 'REVISE') && news.some((m) => m.type === 'WITHDRAW')) count.dropAndGain++
        }
      }

      const { current, claims } = derive(pub, log)
      const { schedule, profile, score } = current!
      assert.ok(!claims.includes(null), `an honest message was ignored, ${where}`)
      assert.deepEqual(score, bruteForce(pub, rules), `not optimal, ${where}`)
      assert.deepEqual(oracle(pub, rules).score, score, `the planner is wrong, ${where}`)
      const all = LABS.flatMap((l) => schedule[l])
      assert.equal(new Set(all).size, all.length, `double booking, ${where}`)
      for (const l of LABS) {
        assert.ok(valid(rules[l], schedule[l], profile[l]), `${l} got an invalid part, ${where}`)
        for (const s of schedule[l]) assert.ok(!pub.offline.includes(s) && (pub.used[s] ?? l) === l, `bad slot, ${where}`)
      }

      const truthful = (exposure: Exposure, who: string) => {
        for (const lab of LABS)
          for (const { slots, role, value, status } of exposure.cells[lab]) {
            assert.equal(value === undefined, status === 'unknown' || status === 'closed', `${who}: status without a value, ${where}`)
            if (value !== undefined) assert.equal(value, valid(rules[lab], slots, role), `${who} is wrong, ${where}`)
          }
      }
      const exposure = observe(pub, log, changes)
      truthful(exposure, 'observer')
      // Without the list nobody can tell that an entirely silent change has happened.
      if (log.length > (changes.at(-1)?.from ?? 0)) truthful(observe(pub, log), 'observer without a list of changes')
      outcomes.push({ agreement: current!, changed })
      const outcome = impliedByOutcomes(pub, outcomes)
      truthful(outcome, 'base')
      for (const lab of LABS)
        outcome.cells[lab].forEach((cell, k) => {
          if (cell.value !== undefined) assert.equal(exposure.cells[lab][k].value, cell.value, `base above observer, ${where}`)
        })
      assert.equal(protocolFacts(exposure, outcome).extra, exposure.inferable - outcome.inferable, where)
    }
  }
  assert.ok(count.joint > sessions / 2 && count.dropAndGain > sessions / 10, 'too few simultaneous changes to mean anything')
}

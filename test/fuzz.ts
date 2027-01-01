import assert from 'node:assert/strict'
import { valid } from '../lib/core/rules.ts'
import { oracle } from '../lib/core/oracle.ts'
import { Agent, derive, runBus } from '../lib/core/protocol.ts'
import { observe } from '../lib/core/observer.ts'
import { SLOTS } from '../lib/core/rules.ts'
import type { LabId, PublicState, Rules, Slot } from '../lib/core/types.ts'

/** Random labs with chains of private changes. Every state must match the omniscient planner. */
export function fuzz(seed: number, sessions: number) {
  let x = seed >>> 0
  const random = () => (x = (Math.imul(x, 1664525) + 1013904223) >>> 0) / 2 ** 32
  const int = (n: number) => Math.floor(random() * n)
  const randomRules = (): Rules => {
    const from = 1 + int(6)
    const to = from + int(7 - from)
    return {
      eligible: SLOTS.filter((s) => s >= from && s <= to && random() > 0.12),
      maxGap: ([0, 0, 0, null, null, 1] as const)[int(6)],
    }
  }

  for (let i = 0; i < sessions; i++) {
    const labs = ['A', 'B', 'C']
    const offline = random() < 0.8 ? [(2 + int(5)) as Slot] : []
    const used: PublicState['used'] = {}
    for (let s = 1, n = int(3); s <= n; s++) if (!offline.includes(s as Slot)) used[s as Slot] = labs[int(3)]
    const pub: PublicState = {
      labs,
      shortfall: { A: int(4), B: int(4), C: int(4) },
      baseline: ['A', 'A', 'B', 'B', 'C', 'C'],
      used,
      offline,
    }
    const rules: Record<LabId, Rules> = { A: randomRules(), B: randomRules(), C: randomRules() }
    const agents = labs.map((l) => new Agent(l, rules[l]))
    let log = runBus(pub, agents) // throws if two agents speak at once or nobody does

    for (const lab of labs)
      for (const cell of observe(pub, log).cells[lab])
        if (cell.value !== undefined)
          assert.equal(cell.value, valid(rules[lab], cell.slots, cell.role), `observer is wrong, seed ${seed}#${i}`)

    for (let change = 0; change <= 4; change++) {
      if (change > 0) {
        const agent = agents[int(3)]
        rules[agent.id] = randomRules()
        log = runBus(pub, agents, [...log, ...agent.update(pub, log, rules[agent.id])])
      }
      const where = `seed ${seed}#${i}.${change}`
      const { schedule, profile, score } = derive(pub, log).current!
      assert.deepEqual(score, oracle(pub, rules).score, `not optimal, ${where}`)
      const all = labs.flatMap((l) => schedule[l])
      assert.equal(new Set(all).size, all.length, `double booking, ${where}`)
      for (const l of labs) {
        assert.ok(valid(rules[l], schedule[l], profile[l]), `${l} got an invalid part, ${where}`)
        for (const s of schedule[l]) assert.ok(!offline.includes(s) && (used[s] ?? l) === l, `bad slot, ${where}`)
      }
    }
  }
}

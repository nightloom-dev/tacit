import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assess } from '../lib/core/oracle.ts'
import { Agent, derive, runBus } from '../lib/core/protocol.ts'
import { runPhases } from '../lib/core/session.ts'
import type { Msg, Rules } from '../lib/core/types.ts'
import { SCENARIOS, scenarioById } from '../lib/scenarios.ts'

const fmt = (m: Msg) =>
  m.type === 'PROPOSE'
    ? `${m.agent} PROPOSE #${m.tier} ${Object.values(m.schedule).map((s) => `[${s}]`).join(' ')}`
    : m.type === 'PASS'
      ? `${m.agent} PASS #${m.tier}`
      : m.type === 'REVISE'
        ? `${m.agent} REVISE`
        : `${m.agent} ${m.type} [${m.slots}] ${m.role}`
const play = (id: string) => {
  const s = scenarioById(id)!
  return runPhases(s.public, s.phases.map((p) => p.expected))
}

test('canonical case follows the reference trace', () => {
  const [act1, act2] = play('canonical')
  assert.deepEqual(act1.leastsaid.log.map(fmt), [
    'Boreal PROPOSE #0 [1,2] [3,5] [6]',
    'Atlas ACCEPT [1,2] FULL',
    'Cobalt ACCEPT [6] LIMITED',
  ])
  assert.deepEqual(act2.leastsaid.log.slice(act2.leastsaid.from).map(fmt), [
    'Boreal WITHDRAW [3,5] FULL',
    'Boreal PROPOSE #0 [1,5] [2,3] [6]',
    'Atlas REJECT [1,5] FULL',
    'Boreal PROPOSE #0 [1,6] [2,3] [5]',
    'Atlas REJECT [1,6] FULL',
    'Boreal PASS #0',
    'Boreal PROPOSE #1 [1] [2,3] [5,6]',
    'Atlas ACCEPT [1] LIMITED',
    'Cobalt ACCEPT [5,6] FULL',
  ])
})

test('every scenario reaches the expected schedule and the oracle score', () => {
  const expected: Record<string, [string, string][]> = {
    canonical: [['1,2|3,5|6', '3,2,3'], ['1|2,3|5,6', '3,2,2']],
    persuasion: [['1,2|3,5|6', '3,2,3']],
    relax: [['1,2|4|5,6', '3,2,1'], ['1,2|4,5|6', '3,2,4']],
    cov2: [['1,2|6|', '2,1,1']],
  }
  for (const s of SCENARIOS)
    play(s.id).forEach((phase, i) => {
      const { agreement } = phase.leastsaid
      assert.deepEqual(
        [s.public.labs.map((l) => agreement.schedule[l].join()).join('|'), agreement.score.join()],
        expected[s.id][i],
      )
      assert.deepEqual(agreement.score, phase.oracle.score)
      assert.deepEqual(phase.naive.agreement.score, phase.oracle.score)
    })
})

test('disclosure numbers match the spec table', () => {
  const row = (id: string, i: number) => {
    const { leastsaid: o, naive: n } = play(id)[i]
    return [o.log.length, o.exposure.stated, o.exposure.inferable, o.outcome.inferable, o.exposure.total, n.exposure.inferable - n.outcome.inferable]
  }
  assert.deepEqual(row('canonical', 0), [3, 3, 7, 7, 35, 28])
  assert.deepEqual(row('canonical', 1), [12, 8, 16, 9, 35, 26])
  assert.deepEqual(row('relax', 0), [5, 3, 14, 7, 35, 28])
  assert.deepEqual(row('relax', 1), [9, 5, 9, 9, 35, 26])
  assert.deepEqual(row('cov2', 0), [31, 11, 28, 4, 35, 31])
})

test('the public log has no room for a reason', () => {
  const allowed = new Set(['type', 'agent', 'tier', 'schedule', 'slots', 'role'])
  for (const s of SCENARIOS)
    for (const m of play(s.id).at(-1)!.leastsaid.log) for (const key of Object.keys(m)) assert.ok(allowed.has(key), key)
})

test('a silent change stays silent', () => {
  const pub = scenarioById('canonical')!.public
  const rules = scenarioById('canonical')!.phases[0].expected
  const agents = pub.labs.map((l) => new Agent(l, rules[l]))
  const log = runBus(pub, agents)
  // Cobalt loses slot 4 as an option, which was offline anyway.
  assert.deepEqual(agents[2].update(pub, log, { eligible: [5, 6], maxGap: 0 }), [])
  assert.ok(derive(pub, log).agreed)
})

test('no slots left still ends in an agreement', () => {
  const pub = { ...scenarioById('canonical')!.public, used: {}, offline: [1, 2, 3, 4, 5, 6] as const } as never
  const none: Rules = { eligible: [1], maxGap: 0 }
  const [phase] = runPhases(pub, [{ Atlas: none, Boreal: none, Cobalt: none }])
  assert.deepEqual(phase.leastsaid.agreement.score, [0, 0, 0])
})

test('assess catches what a chat can get wrong', () => {
  const { public: pub, phases } = scenarioById('canonical')!
  const rules = phases[0].expected
  const kinds = (schedule: object) => assess(pub, rules, schedule as never).violations.map((v) => v.kind)
  assert.ok(assess(pub, rules, { Atlas: [1, 2], Boreal: [3, 5], Cobalt: [6] }).optimal)
  assert.ok(!assess(pub, rules, { Atlas: [1, 2], Boreal: [3], Cobalt: [5, 6] }).optimal)
  assert.deepEqual(kinds({ Atlas: [1, 2], Boreal: [2, 3], Cobalt: [6] }), ['double-booking'])
  assert.deepEqual(kinds({ Atlas: [1, 2], Boreal: [3, 4], Cobalt: [6] }), ['unavailable-slot'])
  assert.deepEqual(kinds({ Atlas: [1, 5], Boreal: [2, 3], Cobalt: [6] }), ['useless-slot'])
})

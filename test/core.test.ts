import assert from 'node:assert/strict'
import { test } from 'node:test'
import { protocolFacts } from '../lib/core/facts.ts'
import { impliedByOutcomes, observe } from '../lib/core/observer.ts'
import { assess } from '../lib/core/oracle.ts'
import { Agent, derive, runBus } from '../lib/core/protocol.ts'
import { PAIRS, SLOTS, valid } from '../lib/core/rules.ts'
import { runPhases } from '../lib/core/session.ts'
import type { LabId, Msg, PublicState, Rules } from '../lib/core/types.ts'
import { SCENARIOS, scenarioById } from '../lib/scenarios.ts'
import { LABS, bruteForce, dice } from './fuzz.ts'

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
    const extra = [o, n].map(({ exposure, outcome }) => protocolFacts(exposure, outcome).extra)
    return [o.log.length, o.exposure.stated, o.exposure.inferable, o.outcome.inferable, o.exposure.total, ...extra]
  }
  // messages, stated, known in the end, shown by the deals alone, all facts, extra: LeastSaid, extra: open offers
  assert.deepEqual(row('canonical', 0), [3, 3, 7, 7, 35, 0, 28])
  assert.deepEqual(row('canonical', 1), [12, 8, 16, 15, 35, 1, 20])
  assert.deepEqual(row('persuasion', 0), [3, 3, 7, 7, 35, 0, 28])
  assert.deepEqual(row('relax', 0), [5, 3, 14, 14, 35, 0, 21])
  assert.deepEqual(row('relax', 1), [9, 5, 9, 9, 35, 0, 26])
  assert.deepEqual(row('cov2', 0), [31, 11, 28, 19, 35, 9, 16])
})

test('the page can replay a log without the list of changes and end on the same numbers', () => {
  for (const s of SCENARIOS)
    for (const { leastsaid: o } of play(s.id)) {
      assert.deepEqual(observe(s.public, o.log), o.exposure)
      assert.deepEqual(observe(s.public, o.log, o.changes), o.exposure)
    }
})

/** Every rule set a lab can have, straight from the definition. */
const EVERY_RULE: Rules[] = Array.from({ length: 64 }, (_, mask) => SLOTS.filter((s) => mask & (1 << (s - 1)))).flatMap(
  (eligible) => ([0, 1, 2, 3, null] as const).map((maxGap) => ({ eligible, maxGap })),
)

test('facts the deal shows: the same as trying all rule sets against an independent planner', () => {
  // Few open slots, so that all combinations of answers can be tried one by one.
  const pub: PublicState = { ...scenarioById('relax')!.public, offline: [3, 5] }
  const [Dune, Ember, Fjord]: Rules[] = [
    { eligible: [1, 2], maxGap: 0 },
    { eligible: [4], maxGap: 0 },
    { eligible: [4, 6], maxGap: 1 },
  ]
  const [{ leastsaid }] = runPhases(pub, [{ Dune, Ember, Fjord }])
  const { schedule, profile, score } = leastsaid.agreement
  const questions = (lab: LabId) => leastsaid.outcome.cells[lab].filter((c) => c.status !== 'closed')
  const reply = (lab: LabId, r: Rules) => questions(lab).map((c) => valid(r, c.slots, c.role))
  const choices = pub.labs.map((lab) => {
    const byReply = new Map(EVERY_RULE.map((r) => [reply(lab, r).join(), r]))
    return [...byReply.values()].filter((r) => valid(r, schedule[lab], profile[lab]))
  })
  const seen = pub.labs.map((lab) => questions(lab).map(() => new Set<boolean>()))
  for (const a of choices[0])
    for (const b of choices[1])
      for (const c of choices[2]) {
        const rules = { Dune: a, Ember: b, Fjord: c }
        if (bruteForce(pub, rules).join() !== score.join()) continue
        pub.labs.forEach((lab, l) => reply(lab, rules[lab as 'Dune']).forEach((v, k) => seen[l][k].add(v)))
      }
  pub.labs.forEach((lab, l) =>
    questions(lab).forEach((c, k) =>
      assert.deepEqual(c.value, seen[l][k].size === 1 ? [...seen[l][k]][0] : undefined, `${lab} ${c.slots}`),
    ),
  )
})

test('the base handles a case where every combination is still open', () => {
  const pub: PublicState = { ...scenarioById('canonical')!.public, used: {}, offline: [] }
  const rules: Rules = { eligible: [1, 2, 3, 4, 5, 6], maxGap: null }
  const all = { Atlas: rules, Boreal: rules, Cobalt: rules }
  const { agreement } = runPhases(pub, [all])[0].leastsaid
  const outcome = impliedByOutcomes(pub, [
    { agreement, changed: [] },
    { agreement, changed: ['Boreal'] },
  ])
  // Two slots each: three facts per lab, and nothing could have been fairer.
  assert.deepEqual([outcome.inferable, outcome.total], [9, 63])
})

test('one lab drops out while another gains time: nobody is left with a stale deal', () => {
  // The changes arrive in both orders, and both must lead to the same, fairest schedule.
  const { int, randomRules, randomPublic } = dice(2027)
  let seen = 0
  for (let i = 0; i < 1500; i++) {
    const pub = randomPublic()
    const before: Record<LabId, Rules> = { A: randomRules(), B: randomRules(), C: randomRules() }
    const after: Record<LabId, Rules> = { ...before, B: randomRules(), C: randomRules() }
    if (int(2)) after.A = randomRules()
    const changed = LABS.filter((l) => after[l] !== before[l])
    const results = [changed, [...changed].reverse()].map((order) => {
      const agents = LABS.map((l) => new Agent(l, before[l]))
      const log = runBus(pub, agents)
      const news = order.flatMap((l) => agents[LABS.indexOf(l)].update(pub, log, after[l]))
      if (news.some((m) => m.type === 'REVISE') && news.some((m) => m.type === 'WITHDRAW')) seen++
      return derive(pub, runBus(pub, agents, [...log, ...news])).current!
    })
    for (const { schedule, profile, score } of results) {
      for (const l of LABS) assert.ok(valid(after[l], schedule[l], profile[l]), `#${i}: ${l} got ${schedule[l]}`)
      assert.deepEqual(score, bruteForce(pub, after), `#${i}: not the fairest`)
    }
    assert.deepEqual(results[0], results[1], `#${i}: the order of the messages matters`)
  }
  assert.ok(seen > 300, `only ${seen} cases mix a loss with a gain`)
})

test('messages that break the protocol are ignored by everyone', () => {
  const pub = scenarioById('canonical')!.public
  const log = play('canonical')[1].leastsaid.log
  const plain = ({ claims: _, ...state }: ReturnType<typeof derive>) => state
  const Atlas = [1, 2] as const
  const junk = [
    { type: 'PROPOSE', agent: 'Cobalt', tier: 0, schedule: { Atlas, Boreal: [3, 5], Cobalt: [6] } }, // not its turn
    { type: 'PROPOSE', agent: 'Boreal', tier: 7, schedule: { Atlas, Boreal: [3, 5], Cobalt: [6] } }, // wrong level
    { type: 'PROPOSE', agent: 'Boreal', tier: 0, schedule: { Atlas, Boreal: [2, 3], Cobalt: [6] } }, // slot 2 twice
    { type: 'PROPOSE', agent: 'Boreal', tier: 0, schedule: { Atlas, Boreal: [3, 4], Cobalt: [6] } }, // slot 4 is offline
    { type: 'PROPOSE', agent: 'Boreal', tier: 0, schedule: { Boreal: [3, 5] } }, // incomplete
    { type: 'PASS', agent: 'Atlas', tier: 0 },
    { type: 'ACCEPT', agent: 'Cobalt', slots: [1], role: 'LIMITED' }, // nobody offered that
    { type: 'REJECT', agent: 'Nobody', slots: [6], role: 'LIMITED' },
    { type: 'WITHDRAW', agent: 'Atlas', slots: [2, 3], role: 'FULL' }, // not its part of the deal
  ] as unknown as Msg[]
  for (let i = 0; i <= log.length; i++)
    for (const bad of junk) {
      const spoiled = [...log.slice(0, i), bad, ...log.slice(i)]
      const state = derive(pub, spoiled)
      assert.equal(state.claims[i], null, `${fmt(bad)} at ${i}`)
      assert.deepEqual(plain(state), plain(derive(pub, log)), `${fmt(bad)} at ${i}`)
      assert.deepEqual(observe(pub, spoiled), observe(pub, log))
    }

  // An offer that a lab has already refused can't come back.
  const refused = log.findIndex((m) => m.type === 'REJECT')
  assert.equal(derive(pub, [...log.slice(0, refused + 1), log[refused - 1]]).claims.at(-1), null)
  // Nor can anyone reopen the deal in the middle of the talks.
  assert.equal(derive(pub, [...log.slice(0, 5), { type: 'REVISE', agent: 'Atlas' }]).claims.at(-1), null)
})

test('an answer is ignored exactly when no rule set fits it together with the earlier ones', () => {
  const { randomRules, randomPublic } = dice(99)
  const count = { ignored: 0, heard: 0 }
  for (let i = 0; i < 400; i++) {
    const pub = randomPublic()
    const log = runBus(pub, LABS.map((l) => new Agent(l, randomRules())))
    log.forEach((m, at) => {
      if (m.type !== 'ACCEPT' && m.type !== 'REJECT') return
      const lie: Msg = { ...m, type: m.type === 'ACCEPT' ? 'REJECT' : 'ACCEPT' }
      const { claims } = derive(pub, [...log.slice(0, at), lie])
      const sets = [...SLOTS.map((s) => [s]), ...PAIRS]
      const fits = EVERY_RULE.some((r) => {
        const works = (slots: readonly number[]) => valid(r, slots as never, slots.length === 1 ? 'LIMITED' : 'FULL')
        if (works(lie.slots) !== (lie.type === 'ACCEPT')) return false
        return claims.slice(0, at).every(
          (claim, k) =>
            log[k].agent !== lie.agent ||
            sets.every((s, bit) => (!(claim![0] & (1 << bit)) || works(s)) && (!(claim![1] & (1 << bit)) || !works(s))),
        )
      })
      assert.equal(claims[at] !== null, fits, `#${i} ${fmt(lie)}`)
      count[fits ? 'heard' : 'ignored']++
    })
  }
  assert.ok(count.ignored > 20 && count.heard > 200, JSON.stringify(count))
})

test('a run stops with an error when an agent breaks the protocol', () => {
  const { public: pub, phases } = scenarioById('canonical')!
  const agents = pub.labs.map((l) => new Agent(l, phases[0].expected[l]))
  agents[1].step = () => ({ type: 'PASS', agent: 'Boreal', tier: 5 })
  assert.throws(() => runBus(pub, agents), /Boreal sent an invalid message/)
})

test('after a change no cell is left "stated" without a value', () => {
  // Ember reopens its answers but keeps slot 4, so that part of the deal is still known to work.
  const { public: pub } = scenarioById('relax')!
  const { log, from } = play('relax')[1].leastsaid
  assert.equal(log[from].type, 'REVISE')
  const ember = observe(pub, log.slice(0, from + 1), [{ from, changed: ['Ember'] }]).cells.Ember
  for (const c of ember) assert.equal(c.value === undefined, c.status === 'unknown' || c.status === 'closed')

  // Without a word from Atlas its part still works, and nothing else about its new rules is known.
  const silent = scenarioById('canonical')!
  const first = play('canonical')[0].leastsaid.log
  const { cells } = observe(silent.public, first, [{ from: first.length, changed: ['Atlas'] }])
  assert.deepEqual(cells.Atlas.filter((c) => c.value !== undefined).map((c) => [c.slots.join(), c.value]), [
    ['1', true],
    ['2', true],
    ['1,2', true],
  ])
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

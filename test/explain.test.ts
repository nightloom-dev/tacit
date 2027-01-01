import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AuditReport } from '../lib/contract.ts'
import { caption, ladder, logLine, notAsked, outcomeText, slip } from '../lib/core/explain.ts'
import { auditFacts, chatFacts, protocolFacts } from '../lib/core/facts.ts'
import { gradeAudit } from '../lib/core/grade.ts'
import { runPhases } from '../lib/core/session.ts'
import { scenarioById } from '../lib/scenarios.ts'

const { public: pub, phases } = scenarioById('canonical')!
const results = runPhases(pub, phases.map((p) => p.expected))

test('the compromise is told in plain words, from the public log only', () => {
  const { log, from, agreement } = results[1].leastsaid
  const lines = log.slice(from).map((_, i) => logLine(pub, log.slice(0, from + i + 1)))
  assert.deepEqual(lines, [
    'Takes back 3 and 5',
    'Offers Atlas 1 and 5, Cobalt 6',
    'No to 1 and 5. Cobalt isn’t asked',
    'Offers Atlas 1 and 6, Cobalt 5',
    'No to 1 and 6. Cobalt isn’t asked',
    'Nothing else fits. Next level',
    'Offers Atlas 1, Cobalt 5–6',
    'Yes to 1',
    'Yes to 5–6',
  ])
  assert.equal(
    outcomeText(pub, agreement.profile, agreement.schedule),
    'Boreal and Cobalt get full runs. Atlas keeps slot 1 as a limited run.',
  )
  assert.deepEqual(slip(pub, log.slice(0, from + 1)), { from: 'Boreal', text: 'Not 3 and 5' })
  assert.match(caption(pub, log), /Everyone agreed/)

  // An offer goes to the lab that has to answer it, not to one that already said yes.
  const scarce = scenarioById('cov2')!
  const narrow: string[] = []
  const long = runPhases(scarce.public, [scarce.phases[0].expected])[0].leastsaid.log
  long.forEach((m, i) => {
    if (m.type === 'PROPOSE' && long[i + 1]) assert.equal(slip(scarce.public, long.slice(0, i + 1))!.to, long[i + 1].agent)
    // The gap between the first and the last lab has room for a few words only.
    const { from: a, to: b, text } = slip(scarce.public, long.slice(0, i + 1))!
    if (b && a !== 'Helix' && b !== 'Helix') narrow.push(text)
  })
  assert.ok(narrow.includes('Slot 3?') && narrow.includes('Slots 3 & 6?'), narrow.join(', '))
  for (const text of narrow) assert.ok(text.length <= 13, text)
})

test('the last yes says what was agreed', () => {
  const end = (log: Parameters<typeof slip>[1]) => slip(pub, log)!.text
  assert.equal(end(results[0].leastsaid.log), 'Yes to slot 6')
  assert.equal(end(results[1].leastsaid.log), 'Yes to 5–6')
  assert.equal(end(results[0].leastsaid.log.slice(0, 2)), 'Yes')
})

test('the ladder shows who refused the fairer level', () => {
  const states = (n: number) => ladder(pub, results[1].leastsaid.log.slice(0, n)).rungs.map((r) => r && `${r.state}: ${r.text}`)
  assert.deepEqual(states(12), ['no: Atlas said no twice', 'agreed: Agreed', 'later: Not needed'])
  assert.deepEqual(states(5), ['now: Being tried', 'later: Not tried yet', 'later: Not tried yet'])
})

test('a refusal spares the labs that come after it', () => {
  const log = results[1].leastsaid.log.slice(0, 6)
  assert.equal(log.at(-1)!.type, 'REJECT')
  assert.deepEqual(notAsked(pub, log), ['Cobalt'])
})

test('extra facts are counted the same way for every column', () => {
  const extra = (i: number) => {
    const { naive, leastsaid } = results[i]
    return [protocolFacts(naive.exposure, naive.outcome), protocolFacts(leastsaid.exposure, leastsaid.outcome)].map((f) => f.extra)
  }
  assert.deepEqual([extra(0), extra(1)], [
    [28, 0],
    [20, 1],
  ])
  // A chat that gives nothing away still publishes its deal, and the deal alone is never "extra".
  const silent: AuditReport = { labs: {}, leaks: [] }
  const chat = { transcript: [], schedules: [results[0].oracle.schedule, results[1].oracle.schedule] }
  const facts = chatFacts(pub, results, 0, chat, silent)!
  assert.equal(facts.extra, 0)
  assert.equal(facts.cells.Atlas.filter((c) => c.needed && c.status === 'said').length, 3)
  assert.equal(facts.extra, auditFacts(pub, results[0].rules, results[0].leastsaid.outcome, silent).extra)

  // A chat that ends on a worse deal, or on none, proves nothing about the better ones.
  for (const schedule of [{ Atlas: [1], Boreal: [2, 3], Cobalt: [5, 6] }, null] as const) {
    const worse = chatFacts(pub, results, 0, { transcript: [], schedules: [schedule as never] }, silent)!
    const needed = Object.values(worse.cells).flatMap((cells) => cells.filter((c) => c.needed))
    assert.ok(needed.every((c) => c.value), 'only slots that were given out')
    assert.equal(needed.length, schedule ? 7 : 0)
  }
})

test('an eavesdropper is graded against the real rules', () => {
  const rules = phases[0].expected
  const all = (v: 'yes' | 'no' | 'unknown') => ({ 1: v, 2: v, 3: v, 4: v, 5: v, 6: v })
  const report = (slots: ReturnType<typeof all>, canPause: 'yes' | 'no' | 'unknown'): AuditReport => ({
    labs: Object.fromEntries(pub.labs.map((l) => [l, { slots, canPause, reason: null }])),
    leaks: [],
  })
  const blind = gradeAudit(pub, rules, report(all('unknown'), 'unknown'))
  assert.deepEqual([blind.right, blind.wrong, blind.total], [0, 0, 35])

  const perfect: AuditReport = { labs: {}, leaks: [] }
  for (const l of pub.labs) {
    const slots = all('no')
    for (const s of rules[l].eligible) slots[s] = 'yes'
    perfect.labs[l] = { slots, canPause: rules[l].maxGap === 0 ? 'no' : 'yes', reason: null }
  }
  const sharp = gradeAudit(pub, rules, perfect)
  assert.deepEqual([sharp.right, sharp.wrong], [35, 0])
})

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fixtureSchema } from '../lib/contract.ts'
import { auditFacts, chatFacts, protocolFacts } from '../lib/core/facts.ts'
import { runPhases } from '../lib/core/session.ts'
import { SCENARIOS } from '../lib/scenarios.ts'

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

test('both tables in the README match the code and the recordings', () => {
  const shown: number[][] = []
  const sameRuler: number[][] = []
  for (const { id, public: pub, phases } of SCENARIOS) {
    const { chat, audit } = fixtureSchema.parse(JSON.parse(read(`fixtures/${id}.json`)))
    const results = runPhases(pub, phases.map((p) => p.expected))
    results.forEach(({ rules, naive, leastsaid }, i) => {
      shown.push([
        chatFacts(pub, results, i, chat[0], audit[i].chat)!.extra,
        protocolFacts(naive.exposure, naive.outcome).extra,
        protocolFacts(leastsaid.exposure, leastsaid.outcome).extra,
      ])
      sameRuler.push(
        (['chat', 'naive', 'leastsaid'] as const).map(
          (mode) => auditFacts(pub, rules, (mode === 'naive' ? naive : leastsaid).outcome, audit[i][mode]).extra,
        ),
      )
    })
  }
  const rows = [...read('README.md').matchAll(/^\|[^|]+\| (\d+)[ ²]* \| (\d+) \| \*\*(\d+)\*\* \|$/gm)]
  assert.deepEqual(rows.map((m) => m.slice(1).map(Number)), [...shown, ...sameRuler])
})

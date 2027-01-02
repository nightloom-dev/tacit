import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { runChatPhase, structuredWires } from '../lib/chat.ts'
import { fixtureSchema } from '../lib/contract.ts'
import type { ChatEntry, ChatRun, CompileRequest, CompileResult, Fixture, Wire } from '../lib/contract.ts'
import { assess } from '../lib/core/oracle.ts'
import { runPhases } from '../lib/core/session.ts'
import type { Rules } from '../lib/core/types.ts'
import { LlmError, MODEL, spent } from '../lib/llm/client.ts'
import { inputHash, updatesFor } from '../lib/llm/hash.ts'
import { auditWire, chatTurn, compileNote } from '../lib/llm/tasks.ts'
import { SCENARIOS, scenarioById } from '../lib/scenarios.ts'
import type { Scenario } from '../lib/scenarios.ts'

const PARALLEL = 10
const CHECKS = 5
/** US dollars per million tokens of Claude Sonnet 5.6. */
const PRICE = { input: 2, output: 10 }

/**
 * Asks the same question again after an outage or a rate limit, so one bad minute does not waste a
 * whole recording. It never looks at the content of an answer: nothing is picked or rejected here.
 */
async function patient<T>(ask: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await ask()
    } catch (error) {
      if (!(error instanceof LlmError) || error.code !== 'llm-failed' || attempt === 4) throw error
      console.warn(`  ${error.message}, asking again in ${attempt * 5} s`)
      await sleep(attempt * 5000)
    }
  }
}

async function pool<T>(count: number, job: (i: number) => Promise<T>): Promise<T[]> {
  const out: T[] = []
  let next = 0
  const worker = async () => {
    while (next < count) {
      const i = next++
      out[i] = await job(i)
    }
  }
  await Promise.all(Array.from({ length: PARALLEL }, worker))
  return out
}

const show = ({ eligible, maxGap }: Rules) => JSON.stringify({ eligible, maxGap })

async function record(scenario: Scenario, runs: number, outDir: string) {
  const { id, public: pub, notes, phases } = scenario
  console.log(`\n${id}`)
  const self = (lab: string, phase: number) => ({ lab, note: notes[lab], updates: updatesFor(scenario, lab, phase) })

  const compiled: Record<string, CompileResult>[] = phases.map(() => ({}))
  await pool(phases.length * pub.labs.length, async (i) => {
    const phase = Math.floor(i / pub.labs.length)
    const lab = pub.labs[i % pub.labs.length]
    compiled[phase][lab] = await patient(() => compileNote({ ...self(lab, phase), public: pub }))
  })
  const wrong = phases.flatMap(({ label, expected }, phase) =>
    pub.labs
      .filter((lab) => show(compiled[phase][lab]) !== show(expected[lab]))
      .map((lab) => `  ${label}, ${lab}: expected ${show(expected[lab])}, got ${show(compiled[phase][lab])}`),
  )
  if (wrong.length) throw new Error(`${id}: compiled rules differ, nothing written\n${wrong.join('\n')}`)

  const chat = await pool(runs, async (run): Promise<ChatRun> => {
    let transcript: ChatEntry[] = []
    const schedules: ChatRun['schedules'] = []
    for (const phase of phases.keys()) {
      const result = await runChatPhase({
        pub,
        phase,
        transcript,
        turn: (lab, soFar) =>
          patient(() => chatTurn({ self: self(lab, phase), public: pub, phase, transcript: soFar })),
      })
      transcript = result.transcript
      schedules.push(result.schedule)
    }
    console.log(`  chat run ${run + 1}/${runs} done`)
    return { transcript, schedules }
  })

  const results = runPhases(pub, phases.map((p) => p.expected))
  const audit = await Promise.all(
    phases.map(async (_, phase) => {
      const ask = (wire: Wire) => patient(() => auditWire({ public: pub, wire }))
      const wires = structuredWires(results, phase)
      const [chatReport, naive, leastsaid] = await Promise.all([
        ask({ mode: 'chat', transcript: chat[0].transcript.filter((e) => e.phase <= phase) }),
        ask(wires.naive),
        ask(wires.leastsaid),
      ])
      return { chat: chatReport, naive, leastsaid }
    }),
  )

  const fixture: Fixture = fixtureSchema.parse({
    model: MODEL,
    recordedAt: new Date().toISOString(),
    inputHash: inputHash(scenario),
    compiled,
    chat,
    audit,
  })
  await mkdir(outDir, { recursive: true })
  const file = join(outDir, `${id}.json`)
  await writeFile(file, `${JSON.stringify(fixture, null, 2)}\n`)

  for (const [phase, { label, expected }] of phases.entries()) {
    const agreed = chat.map((run) => run.schedules[phase]).filter((schedule) => schedule !== null)
    const optimal = agreed.filter((schedule) => assess(pub, expected, schedule).optimal)
    const { leaks } = audit[phase].chat
    const reasons = leaks.filter((l) => l.kind === 'reason')
    console.log(
      `  ${label}: chat optimal ${optimal.length}/${runs}, no agreement ${runs - agreed.length}/${runs}, ` +
        `run 1 leaks ${leaks.length} (${reasons.length} reasons)`,
    )
  }
  console.log(`  wrote ${file}`)
}

interface Case {
  name: string
  request: CompileRequest
  expected: Rules
}

const canonical = scenarioById('canonical')!
const paraphrase = (lab: string, note: string): Case => ({
  name: `paraphrase, ${lab}`,
  request: { lab, note, updates: [], public: canonical.public },
  expected: canonical.phases[0].expected[lab],
})
const PARAPHRASES = [
  paraphrase(
    'Atlas',
    'They collect our hardware once the third hour is over, so everything has to happen before that. A single hour is enough for a cut-down demo. The complete one needs a pair of adjacent hours. Hour one is already behind us.',
  ),
  paraphrase(
    'Boreal',
    'The data only shows up after the first slot, and after the fifth we sit down to write the report, so slots two to five suit us. There are checkpoints: we can break off and go on later. Any two hours are enough for the full demo.',
  ),
  paraphrase(
    'Cobalt',
    'We cannot start before slot 4, and we can stay until the day ends. If the job is stopped it starts again from zero, so the full result takes two uninterrupted hours. One hour still gives something to show. Everybody here is counting on this!',
  ),
]

async function check(scenarios: Scenario[]) {
  const cases = new Map<string, Case>()
  for (const scenario of scenarios)
    for (const [phase, { label, expected }] of scenario.phases.entries())
      for (const lab of scenario.public.labs) {
        const words = { lab, note: scenario.notes[lab], updates: updatesFor(scenario, lab, phase) }
        const key = JSON.stringify(words)
        if (!cases.has(key))
          cases.set(key, {
            name: `${scenario.id}, ${label}, ${lab}`,
            request: { ...words, public: scenario.public },
            expected: expected[lab],
          })
      }
  const all = [...cases.values(), ...PARAPHRASES]
  const answers = await pool(all.length * CHECKS, (i) =>
    patient(() => compileNote(all[Math.floor(i / CHECKS)].request)),
  )
  let mismatches = 0
  for (const [i, { name, expected }] of all.entries()) {
    const wrong = answers.slice(i * CHECKS, (i + 1) * CHECKS).filter((a) => show(a) !== show(expected))
    mismatches += wrong.length
    console.log(`${wrong.length ? 'FAIL' : 'ok  '} ${CHECKS - wrong.length}/${CHECKS} ${name}`)
    for (const answer of wrong) console.log(`       expected ${show(expected)}, got ${show(answer)}`)
  }
  console.log(`\n${mismatches} mismatches in ${answers.length} compilations`)
  if (mismatches) process.exitCode = 1
}

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      runs: { type: 'string', default: '10' },
      check: { type: 'boolean', default: false },
      out: { type: 'string', default: 'fixtures' },
    },
  })
  const runs = Number(values.runs)
  if (!Number.isInteger(runs) || runs < 1) throw new Error('--runs must be a positive whole number')
  const scenarios = positionals.length
    ? positionals.map((id) => {
        const scenario = scenarioById(id)
        if (!scenario) throw new Error(`unknown scenario ${id}, known: ${SCENARIOS.map((s) => s.id).join(', ')}`)
        return scenario
      })
    : SCENARIOS
  if (values.check) await check(scenarios)
  else for (const scenario of scenarios) await record(scenario, runs, values.out)
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
}
const dollars = (spent.input * PRICE.input + spent.output * PRICE.output) / 1e6
console.log(`\n${spent.requests} requests, ${spent.input} tokens in, ${spent.output} out, about $${dollars.toFixed(2)}`)
// Exit now: after a failure the other parallel runs would go on paying for answers nobody will save.
process.exit()

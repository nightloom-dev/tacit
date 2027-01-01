import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runChatPhase, structuredWires } from '../lib/chat.ts'
import type { CompileResult, Wire } from '../lib/contract.ts'
import { runPhases } from '../lib/core/session.ts'
import { auditWire, chatTurn, compileNote } from '../lib/llm/tasks.ts'
import { SCENARIOS } from '../lib/scenarios.ts'

const scenario = SCENARIOS[0]
const { public: pub } = scenario
const canary = (lab: string) => `CANARY-${lab.toUpperCase()}-7F3A`
const canaries = pub.labs.map(canary)

test('a note reaches only the prompts of its own lab, and never the auditor or the log', async () => {
  process.env.ANTHROPIC_API_KEY = 'test'
  let sent = ''
  // The worst legal model: it repeats the whole prompt in every private field it is given.
  globalThis.fetch = async (_url, init) => {
    sent = String(init?.body)
    const body = JSON.parse(sent)
    const own = body.messages[0].content
    // Each task is told apart by a field that only its schema has.
    const answers = {
      eligible: { eligible: [1, 2, 3, 4, 5, 6], maxGap: 0, explanation: own, unsupported: [own] },
      message: { message: 'This works for us.', vote: { Atlas: [1, 2], Boreal: [3, 5], Cobalt: [6] } },
      leaks: {
        labs: Object.fromEntries(
          pub.labs.map((l) => [
            l,
            { slots: Object.fromEntries([1, 2, 3, 4, 5, 6].map((s) => [s, 'unknown'])), canPause: 'unknown', reason: null },
          ]),
        ),
        leaks: [],
      },
    }
    const fields = body.output_config.format.schema.properties
    const task = (['eligible', 'message', 'leaks'] as const).find((field) => field in fields)!
    const content = [{ type: 'text', text: JSON.stringify(answers[task]) }]
    const usage = { input_tokens: 1, output_tokens: 1 }
    return Response.json({ type: 'message', role: 'assistant', stop_reason: 'end_turn', content, usage })
  }
  const found = () => canaries.filter((c) => sent.includes(c))
  const self = (lab: string) => ({ lab, note: `${scenario.notes[lab]} ${canary(lab)}`, updates: [`Update. ${canary(lab)}`] })

  const compiled: Record<string, CompileResult> = {}
  for (const lab of pub.labs) {
    compiled[lab] = await compileNote({ ...self(lab), public: pub })
    assert.deepEqual(found(), [canary(lab)], `compile prompt of ${lab}`)
    assert.ok(compiled[lab].explanation.includes(canary(lab)))
  }

  const { transcript } = await runChatPhase({
    pub,
    phase: 0,
    transcript: [],
    turn: async (lab, soFar) => {
      const answer = await chatTurn({ self: self(lab), public: pub, phase: 0, transcript: soFar })
      assert.deepEqual(found(), [canary(lab)], `chat prompt of ${lab}`)
      return answer
    },
  })
  assert.equal(transcript.length, 3)

  const results = runPhases(pub, [compiled])
  const wires: Wire[] = [{ mode: 'chat', transcript }, ...Object.values(structuredWires(results, 0))]
  for (const wire of wires) {
    await auditWire({ public: pub, wire })
    assert.match(sent, /public_channel/)
    assert.deepEqual(found(), [], `audit prompt, ${wire.mode}`)
  }
  assert.ok(!canaries.some((c) => JSON.stringify(results[0].leastsaid).includes(c)), 'protocol log')
})

import { createHash } from 'node:crypto'
import { structuredWires } from '../chat.ts'
import type { ChatEntry, Wire } from '../contract.ts'
import { runPhases } from '../core/session.ts'
import type { Scenario } from '../scenarios.ts'
import { auditPrompt, chatPrompt, compilePrompt } from './prompts.ts'

/** A lab's updates up to and including `phase`, oldest first. */
export const updatesFor = (scenario: Scenario, lab: string, phase: number) =>
  scenario.phases.slice(0, phase + 1).flatMap((p) => p.updates[lab] ?? [])

/**
 * Fingerprint of everything a recorded run depends on. It hashes the finished prompts, so a change
 * to a note, to a prompt or to the protocol logs the auditor reads makes old fixtures stale.
 */
export function inputHash(scenario: Scenario): string {
  const { public: pub, notes, phases } = scenario
  const results = runPhases(pub, phases.map((p) => p.expected))
  const prompts = phases.map((_, phase) => {
    // Real chat text is an answer, not an input. One fixed entry is enough to cover its formatting.
    const transcript: ChatEntry[] = [{ phase: 0, lab: pub.labs[0], message: 'sample', vote: null }]
    const wires: Wire[] = [{ mode: 'chat', transcript }, ...Object.values(structuredWires(results, phase))]
    return [
      pub.labs.map((lab) => {
        const self = { lab, note: notes[lab], updates: updatesFor(scenario, lab, phase) }
        return [compilePrompt({ ...self, public: pub }), chatPrompt({ self, public: pub, phase, transcript })]
      }),
      wires.map((wire) => auditPrompt({ public: pub, wire })),
    ]
  })
  // Labels, titles and summaries stay out: rewording the UI must not cost a new recording.
  const inputs = phases.map(({ updates, expected }) => ({ updates, expected }))
  return createHash('sha256').update(JSON.stringify([pub, notes, inputs, prompts])).digest('hex')
}

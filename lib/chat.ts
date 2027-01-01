import { LIMITS } from './contract.ts'
import type { ChatEntry, ChatTurn, Wire } from './contract.ts'
import { SLOTS } from './core/rules.ts'
import type { PhaseResult } from './core/session.ts'
import type { LabId, PublicState, Schedule } from './core/types.ts'

/** Same meaning, same shape. Used slots are history, so they stay even if an agent forgot them. */
const normalise = (pub: PublicState, vote: Schedule): Schedule =>
  Object.fromEntries(
    pub.labs.map((lab) => [lab, SLOTS.filter((s) => vote[lab]?.includes(s) || pub.used[s] === lab)]),
  )

/** The schedule that the last three speakers, all different labs, voted for. */
function settled(said: ChatEntry[]): Schedule | null {
  const last = said.slice(-3)
  const votes = new Set(last.map((e) => JSON.stringify(e.vote)))
  return new Set(last.map((e) => e.lab)).size === 3 && votes.size === 1 ? last[0].vote : null
}

/**
 * Runs the chat of one phase, one turn at a time. If `turn` throws, the error passes through;
 * calling again with the entries collected by `onEntry` continues from the failed turn.
 */
export async function runChatPhase({
  pub,
  phase,
  transcript,
  turn,
  onEntry,
}: {
  pub: PublicState
  phase: number
  transcript: readonly ChatEntry[]
  turn: (lab: LabId, transcript: ChatEntry[]) => Promise<ChatTurn>
  onEntry?: (entry: ChatEntry) => void
}): Promise<{ transcript: ChatEntry[]; schedule: Schedule | null }> {
  let all = [...transcript]
  for (;;) {
    const said = all.filter((e) => e.phase === phase)
    const schedule = settled(said)
    if (schedule || said.length >= LIMITS.rounds * pub.labs.length) return { transcript: all, schedule }

    const lab = pub.labs[said.length % pub.labs.length]
    const { message, vote } = await turn(lab, all)
    const entry: ChatEntry = { phase, lab, message, vote: vote && normalise(pub, vote) }
    all = [...all, entry]
    onEntry?.(entry)
  }
}

/** What an outsider has read by the end of a phase, for the two protocols without free text. */
export const structuredWires = (results: readonly PhaseResult[], phase: number) =>
  ({
    naive: { mode: 'naive', offers: results.slice(0, phase + 1).map((r) => r.naive.offers) },
    leastsaid: { mode: 'leastsaid', log: results[phase].leastsaid.log },
  }) satisfies Record<string, Wire>

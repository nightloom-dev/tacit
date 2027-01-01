import { runChatPhase, structuredWires } from './chat.ts'
import type {
  ApiError,
  AuditReport,
  AuditRequest,
  ChatEntry,
  ChatRun,
  ChatTurn,
  CompileResult,
  Wire,
  WireMode,
} from './contract.ts'
import type { PhaseResult } from './core/session.ts'
import type { LabId, PublicState, Schedule } from './core/types.ts'
import type { Scenario } from './scenarios.ts'

export class ApiFailure extends Error {
  readonly code: ApiError['error']
  constructor(code: ApiError['error'], detail?: string) {
    super(detail ?? code)
    this.code = code
  }
}

async function post<T>(path: string, body: unknown, signal: AbortSignal): Promise<T> {
  let response: Response
  try {
    response = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    })
  } catch (e) {
    if (signal.aborted) throw e
    throw new ApiFailure('llm-failed', 'The server could not be reached')
  }
  if (response.ok) return response.json()
  const error: ApiError = await response.json().catch(() => ({ error: 'llm-failed' }))
  throw new ApiFailure(error.error, error.detail)
}

/**
 * All that one lab knows in a phase: its note and its updates so far. This is the only place here that
 * reads private text. `updatesFor` in llm/hash.ts does the same for the recorder, but it needs node:crypto.
 */
const selfOf = (s: Scenario, phase: number, lab: LabId) => ({
  lab,
  note: s.notes[lab],
  updates: s.phases.slice(0, phase + 1).flatMap((p) => p.updates[lab] || []),
})

/**
 * One isolated request per lab. A lab is compiled again only when its own notes change.
 * The first failure cancels the other requests: without all of the rules there is nothing to show.
 */
export async function compileScenario(s: Scenario, signal: AbortSignal): Promise<Record<LabId, CompileResult>[]> {
  const failed = new AbortController()
  const either = AbortSignal.any([signal, failed.signal])
  const byPhase = await Promise.all(
    s.phases.map(async (phase, i) => {
      const labs = s.public.labs.filter((l) => i === 0 || phase.updates[l])
      const results = await Promise.all(
        labs.map((lab) =>
          post<CompileResult>(
            '/api/compile',
            { ...selfOf(s, i, lab), public: s.public },
            either,
          ),
        ),
      )
      return Object.fromEntries(labs.map((l, k) => [l, results[k]]))
    }),
  ).catch((error) => {
    failed.abort()
    throw error
  })
  for (let i = 1; i < byPhase.length; i++) byPhase[i] = { ...byPhase[i - 1], ...byPhase[i] }
  return byPhase
}

/** `onPhase` fires as soon as a phase ends, so its deal is not lost when a later phase fails. */
export async function chatScenario(
  s: Scenario,
  signal: AbortSignal,
  onEntry: (entry: ChatEntry) => void,
  onPhase?: (phase: number, schedule: Schedule | null) => void,
): Promise<ChatRun> {
  let transcript: ChatEntry[] = []
  const schedules: ChatRun['schedules'] = []
  for (let phase = 0; phase < s.phases.length; phase++) {
    const result = await runChatPhase({
      pub: s.public,
      phase,
      transcript,
      onEntry,
      turn: (lab, soFar) =>
        post<ChatTurn>(
          '/api/chat-turn',
          {
            self: selfOf(s, phase, lab),
            public: s.public,
            phase,
            transcript: soFar,
          },
          signal,
        ),
    })
    transcript = result.transcript
    schedules.push(result.schedule)
    onPhase?.(phase, result.schedule)
  }
  return { transcript, schedules }
}

/** What an outsider could read on each wire by the end of a phase. */
export const wireFor = (mode: WireMode, results: PhaseResult[], phase: number, chat: ChatRun): Wire =>
  mode === 'chat'
    ? { mode, transcript: chat.transcript.filter((e) => e.phase <= phase) }
    : structuredWires(results, phase)[mode]

export const audit = (pub: PublicState, wire: Wire, signal: AbortSignal) =>
  post<AuditReport>('/api/audit', { public: pub, wire } satisfies AuditRequest, signal)

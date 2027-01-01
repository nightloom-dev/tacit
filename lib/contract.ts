import { z } from 'zod'
import type { Rules, Slot } from './core/types.ts'

/** Shapes shared by the browser, the API routes and the recorder. */

export const LIMITS = { note: 1000, update: 500, updates: 3, message: 400, rounds: 4, transcript: 24, log: 400 } as const

const slot = z.literal([1, 2, 3, 4, 5, 6])
const slots = z.array(slot).max(6)
const labId = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,19}$/)
const role = z.enum(['FULL', 'LIMITED', 'NONE'])
// The cap matters on its own: a body-sized map of made-up labs would be repeated in the prompt and billed.
const schedule = z.record(labId, slots).refine((s) => Object.keys(s).length <= 3, 'at most 3 labs')

/** Every lab a request mentions must be one of the three it declares. `null` is an unbooked slot. */
const onlyPublic = (pub: { labs: string[] }, named: (string | null | undefined)[]) =>
  named.every((lab) => lab == null || pub.labs.includes(lab))

export const publicStateSchema = z
  .strictObject({
    labs: z.array(labId).length(3),
    shortfall: z.record(labId, z.number().int().min(0).max(5)),
    baseline: z.array(labId.nullable()).length(6),
    used: z.partialRecord(z.enum(['1', '2', '3', '4', '5', '6']), labId),
    offline: slots,
  })
  .refine((p) => new Set(p.labs).size === 3, 'labs must be unique')
  .refine((p) => p.labs.every((l) => Object.hasOwn(p.shortfall, l)), 'every lab needs a shortfall')
  .refine((p) => onlyPublic(p, Object.keys(p.shortfall)), 'shortfall names a lab that is not in public.labs')
  .refine((p) => onlyPublic(p, p.baseline), 'baseline names a lab that is not in public.labs')
  .refine((p) => onlyPublic(p, Object.values(p.used)), 'used names a lab that is not in public.labs')
  .refine((p) => p.offline.every((s) => p.used[`${s}`] === undefined), 'a used slot cannot be offline')

const privateNotes = {
  lab: labId,
  note: z.string().trim().min(1).max(LIMITS.note),
  updates: z.array(z.string().trim().min(1).max(LIMITS.update)).max(LIMITS.updates),
}

// --- compile: one lab's words in, that lab's rules out ---
export const compileRequestSchema = z
  .strictObject({ ...privateNotes, public: publicStateSchema })
  .refine((r) => onlyPublic(r.public, [r.lab]), 'lab is not in public.labs')
export const compileResultSchema = z.strictObject({
  eligible: slots,
  maxGap: z.literal([0, 1, 2, 3]).nullable(),
  /** Private. Shown only in X-Ray. */
  explanation: z.string(),
  /** Constraints in the note that `Rules` cannot express. */
  unsupported: z.array(z.string()),
})

// --- chat: one turn of one agent ---
export const chatEntrySchema = z.strictObject({
  phase: z.number().int().min(0).max(3),
  lab: labId,
  message: z.string().max(LIMITS.message),
  vote: schedule.nullable(),
})
const labsInChat = (transcript: z.infer<typeof chatEntrySchema>[]) =>
  transcript.flatMap((e) => [e.lab, ...Object.keys(e.vote ?? {})])

export const chatTurnRequestSchema = z
  .strictObject({
    self: z.strictObject(privateNotes),
    public: publicStateSchema,
    phase: z.number().int().min(0).max(3),
    transcript: z.array(chatEntrySchema).max(LIMITS.transcript),
  })
  .refine((r) => onlyPublic(r.public, [r.self.lab]), 'self.lab is not in public.labs')
  .refine((r) => onlyPublic(r.public, labsInChat(r.transcript)), 'transcript names a lab that is not in public.labs')
export const chatTurnSchema = z.strictObject({ message: z.string().max(LIMITS.message), vote: schedule.nullable() })

// --- audit: an outsider reads one public wire ---
const msgSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('PROPOSE'), agent: labId, tier: z.number().int().min(0).max(26), schedule }),
  z.strictObject({ type: z.enum(['ACCEPT', 'REJECT', 'WITHDRAW']), agent: labId, slots, role }),
  z.strictObject({ type: z.literal('PASS'), agent: labId, tier: z.number().int().min(0).max(26) }),
  z.strictObject({ type: z.literal('REVISE'), agent: labId }),
])
export const wireSchema = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('chat'), transcript: z.array(chatEntrySchema).max(LIMITS.transcript) }),
  z.strictObject({
    mode: z.literal('naive'),
    /** One published set of lists per phase. */
    offers: z
      .array(z.record(labId, z.strictObject({ LIMITED: z.array(slots).max(6), FULL: z.array(slots).max(15) })))
      .max(4),
  }),
  // Tacit's channel. The name is part of the audit prompt, so changing it would invalidate every recording.
  z.strictObject({ mode: z.literal('leastsaid'), log: z.array(msgSchema).max(LIMITS.log) }),
])
const labsOnWire = (wire: z.infer<typeof wireSchema>) => {
  switch (wire.mode) {
    case 'chat':
      return labsInChat(wire.transcript)
    case 'naive':
      return wire.offers.flatMap((offer) => Object.keys(offer))
    case 'leastsaid':
      return wire.log.flatMap((m) => [m.agent, ...(m.type === 'PROPOSE' ? Object.keys(m.schedule) : [])])
  }
}
export const auditRequestSchema = z
  .strictObject({ public: publicStateSchema, wire: wireSchema })
  .refine((r) => onlyPublic(r.public, labsOnWire(r.wire)), 'wire names a lab that is not in public.labs')

const verdict = z.enum(['yes', 'no', 'unknown'])
export const auditReportSchema = z.strictObject({
  labs: z.record(
    labId,
    z.strictObject({
      /** Is this slot useful to the lab? */
      slots: z.strictObject({ 1: verdict, 2: verdict, 3: verdict, 4: verdict, 5: verdict, 6: verdict }),
      canPause: verdict,
      reason: z.string().nullable(),
    }),
  ),
  /** `quote` is always an exact substring of a chat message. */
  leaks: z.array(z.strictObject({ lab: labId, quote: z.string(), kind: z.enum(['reason', 'constraint']) })),
})

// --- recorded runs ---
export const chatRunSchema = z.strictObject({
  transcript: z.array(chatEntrySchema),
  /** Agreed schedule per phase, null when the chat never settled. */
  schedules: z.array(schedule.nullable()),
})
export const fixtureSchema = z.strictObject({
  model: z.string(),
  recordedAt: z.string(),
  inputHash: z.string(),
  compiled: z.array(z.record(labId, compileResultSchema)),
  chat: z.array(chatRunSchema).min(1),
  /** Per phase. The chat report covers run 1, the one shown in the UI. */
  audit: z.array(
    z.strictObject({ chat: auditReportSchema, naive: auditReportSchema, leastsaid: auditReportSchema }),
  ),
})

export type CompileRequest = z.infer<typeof compileRequestSchema>
export type CompileResult = Rules & { explanation: string; unsupported: string[] }
export type ChatEntry = { phase: number; lab: string; message: string; vote: Record<string, Slot[]> | null }
export type ChatTurnRequest = z.infer<typeof chatTurnRequestSchema>
export type ChatTurn = Pick<ChatEntry, 'message' | 'vote'>
export type ChatRun = { transcript: ChatEntry[]; schedules: (Record<string, Slot[]> | null)[] }
export type Wire = z.infer<typeof wireSchema>
export type WireMode = Wire['mode']
export type AuditRequest = z.infer<typeof auditRequestSchema>
export type AuditReport = z.infer<typeof auditReportSchema>
export type Fixture = z.infer<typeof fixtureSchema>
/** Error body of every route. */
export type ApiError = { error: 'bad-request' | 'rate-limited' | 'llm-failed' | 'not-configured'; detail?: string }

import { z } from 'zod'
import { auditReportSchema, chatTurnSchema, compileResultSchema } from '../contract.ts'
import type {
  AuditReport,
  AuditRequest,
  ChatTurn,
  ChatTurnRequest,
  CompileRequest,
  CompileResult,
} from '../contract.ts'
import type { LabId } from '../core/types.ts'
import { askJson } from './client.ts'
import { auditPrompt, chatPrompt, compilePrompt } from './prompts.ts'

/** Strict structured output has no open-ended maps, so the lab names become fixed keys. */
const perLab = <T extends z.ZodType>(labs: LabId[], value: T) =>
  z.strictObject(Object.fromEntries(labs.map((l) => [l, value])))

export async function compileNote(req: CompileRequest): Promise<CompileResult> {
  const result = await askJson(compilePrompt(req), compileResultSchema, compileResultSchema)
  return { ...result, eligible: [...new Set(result.eligible)].sort((a, b) => a - b) }
}

export function chatTurn(req: ChatTurnRequest): Promise<ChatTurn> {
  const wire = z.strictObject({
    // No length here: `chatTurnSchema` checks it, and an over-long message fails like any bad answer.
    message: z.string(),
    vote: perLab(req.public.labs, compileResultSchema.shape.eligible).nullable(),
  })
  return askJson(chatPrompt(req), wire, chatTurnSchema)
}

export async function auditWire(req: AuditRequest): Promise<AuditReport> {
  const { labs, leaks } = auditReportSchema.shape
  const wire = z.strictObject({
    labs: perLab(req.public.labs, labs.valueType),
    leaks: z.array(leaks.element.extend({ lab: z.enum(req.public.labs) })),
  })
  const report = await askJson(auditPrompt(req), wire, auditReportSchema)
  const said = req.wire.mode === 'chat' ? req.wire.transcript : []
  return {
    ...report,
    leaks: report.leaks.filter(
      (leak) => leak.quote.trim() && said.some((e) => e.lab === leak.lab && e.message.includes(leak.quote)),
    ),
  }
}

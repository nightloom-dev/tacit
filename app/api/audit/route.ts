import { auditRequestSchema } from '../../../lib/contract.ts'
import { route } from '../../../lib/llm/http.ts'
import { auditWire } from '../../../lib/llm/tasks.ts'

/** Two attempts of 20 seconds, plus a margin. */
export const maxDuration = 60

export const POST = route(auditRequestSchema, auditWire)

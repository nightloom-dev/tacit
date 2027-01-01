import { auditRequestSchema } from '../../../lib/contract.ts'
import { route } from '../../../lib/llm/http.ts'
import { auditWire } from '../../../lib/llm/tasks.ts'

/** Two attempts of 25 seconds and a 1 second pause, plus a margin. */
export const maxDuration = 60

export const POST = route(auditRequestSchema, auditWire)

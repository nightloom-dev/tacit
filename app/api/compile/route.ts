import { compileRequestSchema } from '../../../lib/contract.ts'
import { route } from '../../../lib/llm/http.ts'
import { compileNote } from '../../../lib/llm/tasks.ts'

/** Two attempts of 20 seconds, plus a margin. */
export const maxDuration = 60

export const POST = route(
  compileRequestSchema.refine((r) => r.public.labs.includes(r.lab), 'lab is not in public.labs'),
  compileNote,
)

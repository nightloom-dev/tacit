import { chatTurnRequestSchema } from '../../../lib/contract.ts'
import { route } from '../../../lib/llm/http.ts'
import { chatTurn } from '../../../lib/llm/tasks.ts'

/** Two attempts of 20 seconds, plus a margin. */
export const maxDuration = 60

export const POST = route(
  chatTurnRequestSchema.refine((r) => r.public.labs.includes(r.self.lab), 'self.lab is not in public.labs'),
  chatTurn,
)

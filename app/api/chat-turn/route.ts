import { chatTurnRequestSchema } from '../../../lib/contract.ts'
import { route } from '../../../lib/llm/http.ts'
import { chatTurn } from '../../../lib/llm/tasks.ts'

/** Two attempts of 25 seconds and a 1 second pause, plus a margin. */
export const maxDuration = 60

export const POST = route(chatTurnRequestSchema, chatTurn)

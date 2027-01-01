import Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import type { z } from 'zod'
import type { Message } from './prompts.ts'

export const MODEL = 'claude-sonnet-5-6'

const TIMEOUT_MS = 90_000
const ATTEMPTS = 2

/** `message` is safe to show: it never contains a note, an answer or the provider's own error text. */
export class LlmError extends Error {
  readonly code: 'llm-failed' | 'not-configured'
  constructor(code: LlmError['code'], message: string) {
    super(message)
    this.code = code
  }
}

/** Tokens billed to this process so far. The recorder prints them as a price. */
export const spent = { requests: 0, input: 0, output: 0 }

let client: Anthropic | undefined

function connect() {
  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) throw new LlmError('not-configured', 'ANTHROPIC_API_KEY must be set')
  // The retry lives in askJson. Logging is off because SDK logs include request bodies, that is, notes.
  return (client ??= new Anthropic({ apiKey, maxRetries: 0, logLevel: 'off' }))
}

/**
 * One structured answer. `wire` is what the model is told to produce, `result` is what we accept:
 * the second can be stricter than a provider's JSON schema dialect allows.
 */
export async function askJson<T>({ system, user }: Message, wire: z.ZodType, result: z.ZodType<T>): Promise<T> {
  const client = connect()
  const format = zodOutputFormat(wire)
  for (let attempt = 1; ; attempt++) {
    // A signal, unlike the SDK's own timeout, also covers a response body that stalls halfway.
    const signal = AbortSignal.timeout(TIMEOUT_MS)
    try {
      const response = await client.messages.create(
        {
          model: MODEL,
          // Thinking is always on for this model and counts towards the limit.
          max_tokens: 16_000,
          system,
          messages: [{ role: 'user', content: user }],
          output_config: { effort: 'medium', format },
        },
        { signal },
      )
      spent.requests++
      spent.input += response.usage.input_tokens
      spent.output += response.usage.output_tokens
      // Anything but a normal end (refusal, cut-off, schema failure) is a bad answer, even if it parses.
      if (response.stop_reason !== 'end_turn') throw new Error(`stopped: ${response.stop_reason}`)
      const text = response.content.findLast((block) => block.type === 'text')?.text ?? ''
      return result.parse(wire.parse(JSON.parse(text)))
    } catch (error) {
      if (attempt === ATTEMPTS) throw new LlmError('llm-failed', signal.aborted ? 'timed out' : describe(error))
    }
  }
}

function describe(error: unknown): string {
  if (error instanceof Anthropic.APIConnectionError) return 'provider unreachable'
  if (error instanceof Anthropic.APIError) return `provider answered ${error.status}`
  return 'answer did not match the schema'
}

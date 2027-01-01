import type { WireMode } from '../lib/contract.ts'
import type { Facts } from '../lib/core/facts.ts'

export type Mode = WireMode
export type FactsByMode = { chat: Facts | null; naive: Facts; leastsaid: Facts }

/** The three ways to agree, in column order. */
export const MODES: readonly (readonly [Mode, string])[] = [
  ['chat', 'Plain chat'],
  ['naive', 'Open offers'],
  ['leastsaid', 'Tacit'],
]
export const HOW: Record<Mode, string> = {
  chat: 'free text',
  naive: 'posts all valid slots',
  leastsaid: 'one offer, yes or no',
}

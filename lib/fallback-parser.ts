import { SLOTS } from './core/rules.ts'
import type { Rules } from './core/types.ts'

const RANGE = /\b([1-6])\s*(?:to|through|until|-|–|—|до|по)\s*([1-6])\b/giu
const LIST = /\b[1-6](?:\s*(?:,|&|and|or|и|или)\s*[1-6])+\b/giu
const ANY_PAUSE = /any two|(?<!(?:not|cannot|can't|longer) )pause and resume|можно с пауз|любы[ех] дв/giu
const NO_PAUSE =
  /back[- ]to[- ]back|consecutive|in a row|continuous|(?:cannot|can't|no longer) (?:pause|resume|be (?:paused|resumed|interrupted))|подряд|без пауз/giu

const lastIndex = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].at(-1)?.index ?? -1

/**
 * Prefills the manual editor when there is no LLM. A person always confirms the result.
 * ponytail: only ranges and lists count. A lone "slot 3" is usually a deadline or history, so
 * such a note gives null and an empty editor instead of a confident wrong guess.
 */
export function guessRules(text: string): Rules | null {
  const found = new Set<number>()
  for (const [, from, to] of text.matchAll(RANGE)) for (let s = +from; s <= +to; s++) found.add(s)
  for (const [list] of text.matchAll(LIST)) for (const digit of list.match(/[1-6]/g)!) found.add(+digit)
  if (found.size === 0) return null
  // Updates are appended to the note, so the later phrase wins. Silence means no pause, as in the compiler.
  return {
    eligible: SLOTS.filter((s) => found.has(s)),
    maxGap: lastIndex(text, ANY_PAUSE) > lastIndex(text, NO_PAUSE) ? null : 0,
  }
}

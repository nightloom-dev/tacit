import { derive, gainIsAnnounced } from './protocol.ts'
import { CELLS, FAMILY, answers, cellBit, setsFor } from './rules.ts'
import { scoreOf, tiers } from './tiers.ts'
import type { Agreement, LabId, Msg, PublicState, Rules, Slot } from './types.ts'

export type CellStatus = 'closed' | 'unknown' | 'inferable' | 'stated'
export interface Cell {
  slots: Slot[]
  role: 'LIMITED' | 'FULL'
  /** 'closed' = publicly impossible (offline or used by someone else), so not a secret at all. */
  status: CellStatus
  /** What the observer knows the answer to be. */
  value?: boolean
}
export interface Exposure {
  cells: Record<LabId, Cell[]>
  stated: number
  /** Includes the stated cells. */
  inferable: number
  total: number
}

/** The cells that are really private: slot sets this lab could still get. */
const openCells = (pub: PublicState, lab: LabId) =>
  (['LIMITED', 'FULL'] as const).flatMap((role) => setsFor(pub, lab, role)).reduce((mask, s) => mask | cellBit(s), 0)

/** Every way this lab could answer its open questions. */
const shapesFor = (pub: PublicState, lab: LabId) => {
  const open = openCells(pub, lab)
  return [...new Set(FAMILY.map((shape) => shape & open))]
}

const always = (shapes: readonly number[]) => shapes.reduce((a, b) => a & b, -1)
const ever = (shapes: readonly number[]) => shapes.reduce((a, b) => a | b, 0)

/** Turns the answers that are still possible into what is settled. `stated` is a mask of cells said aloud. */
function expose(pub: PublicState, possible: Record<LabId, number[]>, stated?: Record<LabId, number>): Exposure {
  const out: Exposure = { cells: {}, stated: 0, inferable: 0, total: 0 }
  for (const lab of pub.labs) {
    const open = openCells(pub, lab)
    const yes = always(possible[lab])
    const maybe = ever(possible[lab])
    out.cells[lab] = CELLS.map((slots, i): Cell => {
      const bit = 1 << i
      const role = slots.length === 1 ? 'LIMITED' : 'FULL'
      if (!(open & bit)) return { slots, role, status: 'closed' }
      out.total++
      const settled = possible[lab].length > 0 && ((yes & bit) !== 0 || (maybe & bit) === 0)
      if (!settled) return { slots, role, status: 'unknown' }
      out.inferable++
      const isStated = ((stated?.[lab] ?? 0) & bit) !== 0
      if (isStated) out.stated++
      return { slots, role, status: isStated ? 'stated' : 'inferable', value: (yes & bit) !== 0 }
    })
  }
  return out
}

/** The labs in `changed` got new private rules when the log was `from` messages long. */
export interface PhaseChange {
  from: number
  changed: readonly LabId[]
}

/**
 * The strongest eavesdropper: knows the algorithm, the rule family and the whole log.
 * It keeps every rule set that would have made the lab say exactly what it said, so it also reads
 * silence: a skipped candidate does not work for the proposer, and a lab that changed without a word
 * can still do its part of the deal.
 *
 * With `changes` it also knows which labs changed, and when. Without them it allows for a silent change
 * of every lab each time the talks reopen, but it can't notice a change that nobody mentions at all.
 */
export function observe(pub: PublicState, log: readonly Msg[], changes?: readonly PhaseChange[]): Exposure {
  const { claims } = derive(pub, log)
  const isChange = (i: number) => log[i]?.type === 'REVISE' || log[i]?.type === 'WITHDRAW'
  const possible = Object.fromEntries(pub.labs.map((l) => [l, shapesFor(pub, l)]))
  const stated = Object.fromEntries(pub.labs.map((l) => [l, 0]))

  const reopened =
    changes?.filter((c) => c.from <= log.length) ??
    log.flatMap((_, from): PhaseChange[] =>
      isChange(from) && claims[from] && derive(pub, log.slice(0, from)).agreed ? [{ from, changed: pub.labs }] : [],
    )

  const listen = (from: number, to: number) => {
    for (let i = from; i < to; i++) {
      const claim = claims[i]
      if (!claim || isChange(i)) continue
      const { agent, type } = log[i]
      const [yes, no] = claim
      possible[agent] = possible[agent].filter((s) => (s & yes) === yes && (s & no) === 0)
      stated[agent] |= type === 'REJECT' ? no : yes
    }
  }

  let at = 0
  reopened.forEach(({ from, changed }, n) => {
    listen(at, from)
    const limit = reopened[n + 1]?.from ?? log.length
    at = from
    while (at < limit && isChange(at)) at++

    const before = derive(pub, log.slice(0, from))
    if (!before.current) return
    const said = log.slice(from, at).filter((_, i) => claims[from + i])
    /** False while more changes may still be on their way, so silence means nothing yet. */
    const complete = at < log.length || derive(pub, log).agreed
    for (const lab of new Set([...changed, ...said.map((m) => m.agent)])) {
      const revised = said.some((m) => m.agent === lab && m.type === 'REVISE')
      const withdrew = said.some((m) => m.agent === lab && m.type === 'WITHDRAW')
      const part = cellBit(before.current.schedule[lab])
      const silentGain = !gainIsAnnounced(before, lab)
      const old = possible[lab]
      possible[lab] = shapesFor(pub, lab).filter(
        (s) =>
          (withdrew ? (s & part) === 0 : !complete || (s & part) === part) &&
          (revised
            ? !changes || old.some((o) => (s & ~o) !== 0) // unlisted: the gain may only undo an unseen loss
            : silentGain || (!complete && !withdrew) || old.some((o) => (s & ~o) === 0)),
      )
      if (withdrew) stated[lab] |= part
      // What was said about the old rules counts only if it still holds.
      stated[lab] &= always(possible[lab]) | ~ever(possible[lab])
    }
  })
  listen(at, log.length)
  return expose(pub, possible, stated)
}

export interface Outcome {
  agreement: Pick<Agreement, 'schedule' | 'profile'>
  /** Labs whose private rules changed right before this agreement. */
  changed: LabId[]
  /** False when the schedule may be less fair than possible, so it proves nothing about better ones. */
  optimal?: boolean
}

const implied = new Map<string, Exposure>()

/**
 * What anyone learns from the agreed schedules alone. No protocol that always finds the fairest
 * schedule can disclose less: the slots work for the labs that got them, and no fairer level works
 * for all three at once.
 */
export function impliedByOutcomes(pub: PublicState, outcomes: readonly Outcome[]): Exposure {
  const key = JSON.stringify([pub, outcomes])
  let hit = implied.get(key)
  if (!hit) {
    if (implied.size > 200) implied.clear()
    implied.set(key, (hit = exactlyImplied(pub, outcomes)))
  }
  return hit
}

/**
 * Checks every combination of three labs' answers. The case format fixes the number of labs at three.
 * The answers of the third lab are handled 32 at a time, as bits of a row, to keep this at a few milliseconds.
 */
function exactlyImplied(pub: PublicState, outcomes: readonly Outcome[]): Exposure {
  const [A, B, C] = pub.labs.map((l) => shapesFor(pub, l))
  const NOTHING = 1 << CELLS.length // stands for "no slot", which works for everyone
  const words = Math.ceil(C.length / 32)
  const rowOf = (test: (shape: number) => boolean) => {
    const row = new Int32Array(words)
    C.forEach((c, i) => test(c) && (row[i >> 5] |= 1 << (i & 31)))
    return row
  }
  /** Combinations that fit every outcome so far, one row per A and B. A lab about to change counts as "any". */
  let before: Int32Array | null = null
  const possible = pub.labs.map(() => new Set<number>())

  outcomes.forEach(({ agreement: { schedule, profile }, changed, optimal = true }, phase) => {
    const [partA, partB, partC] = pub.labs.map((l) => (profile[l] === 'NONE' ? 0 : cellBit(schedule[l])))
    const score = scoreOf(pub, profile)
    const isFairer = ({ score: s }: { score: number[] }) => {
      const i = s.findIndex((v, k) => v !== score[k])
      return i >= 0 && s[i] > score[i]
    }
    /** Part of A, then part of B: all the parts of C that complete a fairer schedule. */
    const fairer = new Map<number, Map<number, number>>()
    if (optimal)
      for (const [x, y, z] of tiers(pub).filter(isFairer).flatMap((t) => t.cells)) {
        const byB = fairer.get(x) ?? fairer.set(x, new Map()).get(x)!
        byB.set(y, (byB.get(y) ?? 0) | (z || NOTHING))
      }

    const next = outcomes[phase + 1]?.changed
    const keep = pub.labs.map((l) => !next?.includes(l))
    const was = pub.labs.map((l) => !changed.includes(l))
    const at = (a: number, b: number, known: boolean[]) => ((known[0] ? a * B.length : 0) + (known[1] ? b : 0)) * words
    const after = new Int32Array(A.length * B.length * words)
    const rows = new Map<number, Int32Array>()
    const seenC = new Int32Array(words)

    A.forEach((a, ia) => {
      if ((a & partA) !== partA) return
      const completes = new Map<number, number>()
      for (const [x, byB] of fairer)
        if ((a & x) === x) for (const [y, zs] of byB) completes.set(y, (completes.get(y) ?? 0) | zs)
      const pairs = [...completes]
      B.forEach((b, ib) => {
        if ((b & partB) !== partB) return
        let banned = 0
        for (const [y, zs] of pairs) if ((b & y) === y) banned |= zs
        if (banned & NOTHING) return
        let row = rows.get(banned)
        if (!row) rows.set(banned, (row = rowOf((c) => (c & partC) === partC && (c & banned) === 0)))

        const from = at(ia, ib, was)
        const to = at(ia, ib, keep)
        let any = 0
        for (let w = 0; w < words; w++) {
          const bits = before ? row[w] & before[from + w] : row[w]
          any |= bits
          after[to + w] |= bits
          seenC[w] |= bits
        }
        if (!any) return
        if (!keep[2]) after.fill(-1, to, to + words)
        if (!next) possible[0].add(a), possible[1].add(b)
      })
    })
    if (!next) C.forEach((c, i) => seenC[i >> 5] & (1 << (i & 31)) && possible[2].add(c))
    before = after
  })
  return expose(pub, Object.fromEntries(pub.labs.map((l, i) => [l, [...possible[i]]])))
}

/** Publishing full lists answers every open question. */
export function observeOffers(pub: PublicState, rules: Record<LabId, Rules>): Exposure {
  const possible = Object.fromEntries(pub.labs.map((l) => [l, [answers(rules[l]) & openCells(pub, l)]]))
  return expose(pub, possible, Object.fromEntries(pub.labs.map((l) => [l, -1])))
}

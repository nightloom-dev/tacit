import { derive } from './protocol.ts'
import { PAIRS, valid } from './rules.ts'
import { tiers } from './tiers.ts'
import type { LabId, Msg, Profile, PublicState, Role, Rules, Schedule, Slot } from './types.ts'

/** Everything here is built from public data only, except `ruleText`, which is for an open envelope. */

const list = (names: string[]) =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
const capital = (text: string) => text[0].toUpperCase() + text.slice(1)

/** "2–3", "3 and 5", "6" */
export const range = (slots: readonly Slot[]) =>
  slots.length === 2 && slots[1] - slots[0] === 1 ? `${slots[0]}–${slots[1]}` : list(slots.map(String))
/** "slots 2–3", "slot 6", "no slot" */
export const slotText = (slots: readonly Slot[]) =>
  slots.length ? `slot${slots.length > 1 ? 's' : ''} ${range(slots)}` : 'no slot'

const RUN: Record<Role, string> = { FULL: 'Full run, ', LIMITED: 'Limited run, ', NONE: '' }
/** "Full run, slots 1–2" */
export const resultText = (role: Role, slots: readonly Slot[]) =>
  role === 'NONE' ? 'No slot' : RUN[role] + slotText(slots)

/** What the model made of a private note: "Full run: 1–2 or 2–3". */
export function ruleText(rules: Rules): string {
  const { eligible, maxGap } = rules
  if (eligible.length === 0) return 'No slot works'
  if (maxGap === null && eligible.length > 2) return `Full run: any two of ${eligible.join(', ')}`
  const pairs = PAIRS.filter((p) => valid(rules, p, 'FULL'))
  if (pairs.length === 0) return `Limited run only: ${eligible.join(', ')}`
  return `Full run: ${pairs.map(range).join(pairs.length > 2 ? ', ' : ' or ')}`
}

/** Labs that were still waiting when a refusal cut the round short, so they revealed nothing. */
export function notAsked(pub: PublicState, log: readonly Msg[]): LabId[] {
  const last = log.at(-1)
  if (last?.type !== 'REJECT') return []
  const { peers } = tiers(pub)[derive(pub, log.slice(0, -1)).tier]
  return peers.slice(peers.indexOf(last.agent) + 1)
}

/** "Nothing else fits" only makes sense after an offer on the same level. */
const passText = (log: readonly Msg[], tier: number) =>
  log.some((m) => m.type === 'PROPOSE' && m.tier === tier) ? 'Nothing else fits' : 'Nothing fits'

export interface Slip {
  from: LabId
  /** Missing when the message is for both other labs. */
  to?: LabId
  text: string
}

/** "Slots 3 & 6?": an offer short enough for the narrow gap between the first and the last lab. */
const shortOffer = (slots: readonly Slot[]) => `${capital(slotText(slots)).replace(' and ', ' & ')}?`

/** The last message as the sender would say it. */
export function slip(pub: PublicState, log: readonly Msg[]): Slip | null {
  const m = log.at(-1)
  if (!m) return null
  const from = m.agent
  switch (m.type) {
    case 'PROPOSE': {
      const to = derive(pub, log).asked
      if (!to) return { from, text: `Then ${slotText(m.schedule[from])} for me` }
      if (from !== pub.labs[1] && to !== pub.labs[1]) return { from, to, text: shortOffer(m.schedule[to]) }
      const run = tiers(pub)[m.tier].profile[to] === 'FULL' ? 'full run' : 'limited run'
      return { from, to, text: `${capital(slotText(m.schedule[to]))}, ${run}?` }
    }
    case 'ACCEPT':
    case 'REJECT': {
      const to = tiers(pub)[derive(pub, log.slice(0, -1)).tier].proposer
      if (m.type === 'REJECT') return { from, to, text: 'No' }
      // The last frame stays on screen, so it has to make sense without the offer before it.
      const last = derive(pub, log).agreed
      return { from, to, text: last ? `Yes to ${m.slots.length === 1 ? 'slot ' : ''}${range(m.slots)}` : 'Yes' }
    }
    case 'PASS':
      return { from, text: passText(log, m.tier) }
    case 'WITHDRAW':
      return { from, text: `Not ${range(m.slots)}` }
    case 'REVISE':
      return { from, text: 'Ask me again' }
  }
}

/** One short line for the public log. Reads the last message of `log`. */
export function logLine(pub: PublicState, log: readonly Msg[]): string {
  const m = log.at(-1)!
  switch (m.type) {
    case 'PROPOSE': {
      const others = pub.labs.filter((l) => l !== m.agent && m.schedule[l].length)
      return others.length
        ? `Offers ${others.map((l) => `${l} ${range(m.schedule[l])}`).join(', ')}`
        : `Offers to take ${range(m.schedule[m.agent])}`
    }
    case 'ACCEPT':
      return `Yes to ${range(m.slots)}`
    case 'REJECT': {
      const skipped = notAsked(pub, log)
      return `No to ${range(m.slots)}${skipped.length ? `. ${list(skipped)} isn’t asked` : ''}`
    }
    case 'PASS':
      return `${passText(log, m.tier)}. Next level`
    case 'WITHDRAW':
      return `Takes back ${range(m.slots)}`
    case 'REVISE':
      return 'Something new fits. Ask again'
  }
}

/** What just happened, for someone who sees this for the first time. Reads the last message of `log`. */
export function caption(pub: PublicState, log: readonly Msg[]): string {
  const m = log.at(-1)
  if (!m) return 'Nobody has said anything yet.'
  switch (m.type) {
    case 'PROPOSE': {
      if (derive(pub, log).agreed) return `${m.agent} offers only what the others already accepted, so the talk stops.`
      if (log.length === 1) {
        const most = Math.max(...pub.labs.map((l) => pub.shortfall[l]))
        return pub.shortfall[m.agent] === most
          ? `${m.agent} is owed most, so it offers first.`
          : `${m.agent} makes the first offer.`
      }
      const before = log.at(-2)!
      if (before.type !== 'REJECT' || derive(pub, log.slice(0, -1)).tier !== derive(pub, log.slice(0, -2)).tier) {
        const full = pub.labs.filter((l) => tiers(pub)[m.tier].profile[l] === 'FULL')
        return full.length
          ? `${m.agent} tries the fairest level still open: ${full.length > 1 ? 'full runs' : 'a full run'} for ${list(full)}.`
          : `${m.agent} tries the fairest level still open: limited runs only.`
      }
      return `${m.agent} tries the next offer on the same level.`
    }
    case 'ACCEPT':
      return `${m.agent} says yes to ${slotText(m.slots)}.${derive(pub, log).agreed ? ' Everyone agreed, so the talk stops.' : ''}`
    case 'REJECT': {
      const skipped = notAsked(pub, log)
      return skipped.length
        ? `${m.agent} says no, so ${list(skipped)} ${skipped.length > 1 ? 'are' : 'is'} never asked.`
        : `${m.agent} says no. It doesn’t say why.`
    }
    case 'PASS':
      return `${m.agent} has no ${passText(log, m.tier) === 'Nothing fits' ? '' : 'other '}offer on this level, so everyone moves to the next fairest one.`
    case 'WITHDRAW':
      return `${m.agent} takes back ${slotText(m.slots)}. It doesn’t say why.`
    case 'REVISE':
      return `${m.agent} reopens the deal. It doesn’t say why.`
  }
}

/** Who got what: "Atlas and Boreal get full runs and Cobalt a limited one." */
export function outcomeText(pub: PublicState, profile: Profile, schedule: Schedule): string {
  const withRole = (role: Role) => pub.labs.filter((l) => profile[l] === role)
  const [full, limited, none] = [withRole('FULL'), withRole('LIMITED'), withRole('NONE')]
  const kept = limited.filter((l) => pub.used[schedule[l][0]] === l)
  const fresh = limited.filter((l) => !kept.includes(l))
  const out: string[] = []
  const gets = (labs: string[], one: string, many: string) => `${list(labs)} ${labs.length > 1 ? `get ${many}` : `gets ${one}`}`
  if (full.length)
    out.push(
      gets(full, 'a full run', 'full runs') +
        (fresh.length ? ` and ${list(fresh)} ${fresh.length > 1 ? 'limited ones' : 'a limited one'}` : ''),
    )
  else if (fresh.length) out.push(gets(fresh, 'a limited run', 'limited runs'))
  for (const l of kept) out.push(`${l} keeps slot ${schedule[l][0]} as a limited run`)
  if (none.length) out.push(gets(none, 'nothing this time', 'nothing this time'))
  return `${out.join('. ')}.`
}

export interface Rung {
  profile: Profile
  /** Past limited results of the labs that get a full run on this level. */
  pays: number
  state: 'agreed' | 'now' | 'no' | 'later'
  text: string
}

/** Fairness levels from best to worst, as far as `log` has got. null stands for `hidden` skipped levels. */
export function ladder(pub: PublicState, log: readonly Msg[]): { rungs: (Rung | null)[]; hidden: number } {
  const { tier, agreed } = derive(pub, log)
  const levels = tiers(pub)
  // Refusals before the latest change belong to an older search.
  const start = log.findLastIndex((m) => m.type === 'WITHDRAW' || m.type === 'REVISE') + 1
  const refusals = new Map<number, LabId[]>()
  let at = 0
  for (const m of log.slice(start)) {
    if (m.type === 'PROPOSE') at = m.tier
    if (m.type === 'REJECT') refusals.set(at, [...(refusals.get(at) ?? []), m.agent])
  }
  const failed = (i: number) => {
    const who = refusals.get(i) ?? []
    const labs = [...new Set(who)]
    if (labs.length !== 1) return labs.length ? `${list(labs)} said no` : 'No fit'
    return `${labs[0]} said no${['', '', ' twice'][who.length] ?? ` ${who.length} times`}`
  }
  const rungs = levels.slice(0, Math.max(tier + 2, 3)).map(({ profile, score }, i): Rung => {
    const state = i < tier ? 'no' : i > tier ? 'later' : agreed ? 'agreed' : 'now'
    const text = { no: failed(i), later: agreed ? 'Not needed' : 'Not tried yet', agreed: 'Agreed', now: 'Being tried' }[state]
    return { profile, pays: score[2], state, text }
  })
  const hidden = rungs.length > 5 ? rungs.length - 4 : 0
  return { rungs: hidden ? [rungs[0], null, ...rungs.slice(-3)] : rungs, hidden }
}

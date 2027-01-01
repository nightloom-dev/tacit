import { Fragment } from 'react'
import type { AuditReport, ChatRun } from '../lib/contract.ts'
import { chatFacts, protocolFacts } from '../lib/core/facts.ts'
import { gradeAudit } from '../lib/core/grade.ts'
import { assess, type Assessment } from '../lib/core/oracle.ts'
import type { PhaseResult } from '../lib/core/session.ts'
import type { PublicState, Schedule } from '../lib/core/types.ts'
import { MODES, type Mode } from './modes.ts'
import { Num } from './ui.tsx'

const show = (v: string | number) => (typeof v === 'number' ? <Num value={v} /> : v)

/** "0 → 7", or just the value with a quiet note when the change left it alone. */
function InOrder({ values }: { values: (string | number)[] }) {
  const [first, ...later] = values
  if (later.length === 0 || values.every((v) => v === '–')) return show(first)
  if (later.every((v) => v === first))
    return (
      <>
        {show(first)} <span className="small ls-soft">both times</span>
      </>
    )
  return values.map((v, i) => (
    <Fragment key={i}>
      {i > 0 && <span className="ls-soft" aria-hidden>{' → '}</span>}
      <span className="ls-sr">{i > 0 ? ', after: ' : 'before: '}</span>
      {show(v)}
    </Fragment>
  ))
}

/** The brief asks for coverage, full results and fairness before and after the change. */
export function BeforeAfter({
  pub,
  results,
  phaseLabels,
  chat,
  audits,
}: {
  pub: PublicState
  results: PhaseResult[]
  phaseLabels: string[]
  chat: ChatRun | null
  audits: Partial<Record<Mode, AuditReport>>[]
}) {
  const labs = pub.labs.length
  const owed = pub.labs.reduce((sum, l) => sum + pub.shortfall[l], 0)
  const { total } = results[0].naive.exposure
  const rows: [name: string, scale?: number][] = [
    ['Labs served', labs],
    ['Full runs', labs],
    ['Past short runs paid back', owed],
    ['As fair as the planner'],
    ['Double bookings'],
    ['Offline or used slots given away'],
    ['Private facts leaked beyond the deal', total],
    ['Facts the eavesdropper got right', total],
  ]
  /** One value per row above. */
  const measure = (mode: Mode, r: PhaseResult, i: number): (string | number)[] => {
    const schedule: Schedule | null | undefined =
      mode === 'chat' ? chat?.schedules[i] : r[mode].agreement.schedule
    const deal = schedule && assess(pub, r.rules, schedule)
    const of = (value: (a: Assessment) => string | number) =>
      deal ? value(deal) : schedule === null ? 'No deal' : '–'
    const count = (kind: Assessment['violations'][number]['kind']) =>
      of((a) => a.violations.filter((v) => v.kind === kind).length)
    const report = audits[i]?.[mode]
    const facts =
      mode === 'chat' ? chatFacts(pub, results, i, chat, report) : protocolFacts(r[mode].exposure, r[mode].outcome)
    return [
      of((a) => a.score[0]),
      of((a) => a.score[1]),
      of((a) => a.score[2]),
      of((a) => (a.optimal ? 'Yes' : 'No')),
      count('double-booking'),
      count('unavailable-slot'),
      facts ? facts.extra : '–',
      report ? gradeAudit(pub, r.rules, report).right : '–',
    ]
  }
  const columns = MODES.map(([mode]) => results.map((r, i) => measure(mode, r, i)))
  const changed = results.length > 1

  return (
    <section aria-labelledby="before-after">
      <h2 id="before-after" className="section ls-h2">
        {changed ? 'Before and after the change' : 'The result in numbers'}
      </h2>
      <table className="ls-table">
        <thead>
          <tr>
            <td className="small ls-soft">{changed && phaseLabels.join(' → ')}</td>
            {MODES.map(([mode, name]) => (
              <th key={mode} scope="col" className="label">
                {name}
                {changed && <span className="ls-when small ls-soft">Before → After</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(([name, scale], row) => (
            <tr key={name}>
              <th scope="row">
                {name}
                {scale !== undefined && <span className="small ls-soft"> of&nbsp;{scale}</span>}
              </th>
              {columns.map((phases, c) => (
                <td key={MODES[c][0]}>
                  <InOrder values={phases.map((values) => values[row])} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

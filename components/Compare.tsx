import { Fragment, type ReactNode } from 'react'
import type { AuditReport, ChatEntry, ChatRun } from '../lib/contract.ts'
import { logLine, range } from '../lib/core/explain.ts'
import type { Facts } from '../lib/core/facts.ts'
import { gradeAudit, type Mark } from '../lib/core/grade.ts'
import type { Offers } from '../lib/core/naive.ts'
import { assess } from '../lib/core/oracle.ts'
import type { PhaseResult } from '../lib/core/session.ts'
import type { LabId, PublicState, Rules, Schedule } from '../lib/core/types.ts'
import { FactGrid, FactKey } from './FactGrid.tsx'
import { MODES, isBad, type FactsByMode, type Mode } from './ScoreBars.tsx'
import { Strip, ownersOf } from './Strip.tsx'
import { Button, LabMark } from './ui.tsx'

const HOW: Record<Mode, string> = {
  chat: 'Three AI agents talk it over.',
  naive: 'No reasons given, but every lab posts all the slots that work.',
  leastsaid: 'One offer at a time. Yes or no. Stop at the first fair deal.',
}
const TALKING = 'The labs are talking'
const READING = 'The eavesdropper is reading'

function Row({ title, text, aside, last, cell }: {
  title: string
  text: string
  aside?: ReactNode
  last?: boolean
  cell: (mode: Mode) => ReactNode
}) {
  return (
    <>
      <div className="ls-row">
        <h4 className="label" style={{ margin: 0 }}>
          {title}
        </h4>
        <p className="small ls-soft" style={{ margin: '4px 0 12px' }}>
          {text}
        </p>
        {aside}
      </div>
      {MODES.map(([mode, name]) => (
        <div key={mode} className={`${mode === 'leastsaid' ? 'ls-ours' : ''} ${last ? 'ls-last' : ''}`}>
          <p className="ls-who label">{name}</p>
          {cell(mode)}
        </div>
      ))}
    </>
  )
}

const Empty = ({ text, onRun }: { text: string; onRun?: () => void }) => (
  <div className="ls-empty">
    <p>{text}</p>
    {onRun && (
      <Button icon="run" onClick={onRun}>
        Run live
      </Button>
    )}
  </div>
)

function Deal({ pub, result, schedule, note = '' }: {
  pub: PublicState
  result: PhaseResult
  schedule: Schedule
  note?: string
}) {
  return (
    <>
      <Strip pub={pub} owners={ownersOf(pub, schedule)} size="s" letters />
      <p style={{ marginTop: 'var(--space-2)' }}>{verdict(pub, result, schedule, note)}</p>
    </>
  )
}

function verdict(pub: PublicState, { rules, oracle }: PhaseResult, schedule: Schedule, note: string): string {
  const { optimal, score, violations } = assess(pub, rules, schedule)
  if (optimal) return `Fairest possible${note}`
  const broken = violations.find((v) => v.kind !== 'useless-slot')
  if (broken) return broken.text
  const [served, full, paid] = oracle.score
  if (score[0] !== served) return `Less fair: ${score[0]} of ${pub.labs.length} labs served, ${served} possible`
  if (score[1] !== full) return `Less fair: ${score[1]} full run${score[1] === 1 ? '' : 's'}, ${full} possible`
  const owed = pub.labs.reduce((sum, l) => sum + pub.shortfall[l], 0)
  return `Less fair: pays back ${score[2]} of ${owed} owed, ${paid} possible`
}

const Earlier = ({ count, children }: { count: number; children: ReactNode }) =>
  count > 0 && (
    <details className="ls-earlier">
      <summary className="small ls-soft">
        Earlier: {count} message{count > 1 && 's'}
      </summary>
      {children}
    </details>
  )

/** Marks the quoted leaks inside a message. Quotes are verified substrings, so plain splitting is enough. */
function Marked({ text, quotes }: { text: string; quotes: string[] }) {
  const ranges = quotes
    .map((q) => [text.indexOf(q), q.length] as const)
    .filter(([start, length]) => start >= 0 && length > 0)
    .sort((a, b) => a[0] - b[0])
  const out: ReactNode[] = []
  let at = 0
  for (const [start, length] of ranges) {
    const [from, end] = [Math.max(at, start), start + length]
    if (end <= at) continue
    out.push(text.slice(at, from), <mark key={from}>{text.slice(from, end)}</mark>)
    at = end
  }
  return [...out, text.slice(at)]
}

const Chat = ({ pub, entries, leaks }: { pub: PublicState; entries: ChatEntry[]; leaks: AuditReport['leaks'] }) => (
  <ol className="ls-chat">
    {entries.map((e, i) => (
      <li key={i}>
        <LabMark pub={pub} lab={e.lab} />
        <span>
          <Marked text={e.message} quotes={leaks.filter((l) => l.lab === e.lab).map((l) => l.quote)} />
        </span>
      </li>
    ))}
  </ol>
)

const Lists = ({ pub, offers }: { pub: PublicState; offers: Offers }) => (
  <ul className="ls-lists">
    {pub.labs.map((lab) => (
      <li key={lab}>
        <LabMark pub={pub} lab={lab} />
        <span>
          Limited: {offers[lab].LIMITED.map(range).join(', ') || 'none'}
          <br />
          Full: {offers[lab].FULL.map(range).join(', ') || 'none'}
        </span>
      </li>
    ))}
  </ul>
)

interface Claim {
  text: string
  status: Mark
  /** The agreed deal shows it anyway. */
  shown: boolean
}
const Claims = ({ claims }: { claims: Claim[] }) =>
  claims.map(({ text, status, shown }, i) => (
    <Fragment key={text}>
      {i > 0 && ', '}
      {status === 'right' && !shown ? <mark>{text}</mark> : text}
      {status === 'wrong' && ' (wrong)'}
    </Fragment>
  ))

/** What a separate model, given only this column's messages, believes about each lab. */
function Learned({ pub, rules, report, facts }: {
  pub: PublicState
  rules: Record<LabId, Rules>
  report: AuditReport
  facts: Facts | null
}) {
  const { labs, cells, right, wrong, total } = gradeAudit(pub, rules, report)
  const slots = (lab: LabId, works: boolean): Claim[] =>
    cells[lab].flatMap(({ slots, status, value }, i) =>
      slots.length === 1 && status !== 'closed' && value === works
        ? [{ text: String(slots[0]), status, shown: facts?.cells[lab][i].needed ?? false }]
        : [],
    )
  const pausing = pub.labs.flatMap((lab): Claim[] => {
    const guess = report.labs[lab]?.canPause ?? 'unknown'
    if (guess === 'unknown') return []
    // A full run with a gap in it gives this away by itself.
    const split = facts?.cells[lab].some((c) => c.needed && c.slots.length === 2 && c.slots[1] - c.slots[0] > 1)
    return [{ text: `${lab} ${guess === 'yes' ? 'can' : 'can’t'}`, status: labs[lab].canPause, shown: split ?? false }]
  })
  const reasons = pub.labs.filter((lab) => report.labs[lab]?.reason)
  return (
    <>
      <p style={{ marginBottom: 10 }}>
        Right about {right} of {total} facts{wrong > 0 && `, wrong about ${wrong}`}
      </p>
      <dl className="ls-says">
        <div>
          <dt className="small ls-soft">Reasons</dt>
          <dd>
            {reasons.length === 0 && 'Unknown'}
            {reasons.map((lab) => (
              <p key={lab}>
                {lab}: <mark>{report.labs[lab].reason}</mark>
              </p>
            ))}
          </dd>
        </div>
        <div>
          <dt className="small ls-soft">Usable slots</dt>
          <dd>
            {pub.labs.map((lab) => {
              const [yes, no] = [slots(lab, true), slots(lab, false)]
              return (
                <p key={lab}>
                  {lab}: <Claims claims={yes} />
                  {yes.length > 0 && no.length > 0 && ', '}
                  {no.length > 0 && 'not '}
                  <Claims claims={no} />
                  {yes.length + no.length === 0 && 'nothing certain'}
                </p>
              )
            })}
          </dd>
        </div>
        <div>
          <dt className="small ls-soft">Pausing</dt>
          <dd>{pausing.length ? <Claims claims={pausing} /> : 'Nothing certain'}</dd>
        </div>
      </dl>
    </>
  )
}

export function Compare({
  pub,
  results,
  phase,
  step,
  onStep,
  facts,
  chat,
  chatStats,
  reports,
  busy,
  missing,
  onRunLive,
}: {
  pub: PublicState
  results: PhaseResult[]
  phase: number
  /** How many messages of this phase's log are visible, counted from the start of the log. */
  step: number
  onStep: (step: number) => void
  facts: FactsByMode
  chat: ChatRun | null
  /** Recorded runs that ended in the fairest deal. */
  chatStats: { optimal: number; runs: number } | null
  reports: Partial<Record<Mode, AuditReport>>
  busy: { chat: boolean; audit: boolean }
  /** Why chat or eavesdropper data is absent. */
  missing: string
  onRunLive?: () => void
}) {
  const result = results[phase]
  const { log, from, agreement } = result.leastsaid
  const agreed: Schedule | null | undefined = chat?.schedules[phase]
  const leaks = reports.chat?.leaks ?? []
  const noChat = busy.chat ? TALKING : missing
  const noReport = (mode: Mode) => (mode === 'chat' && busy.chat ? TALKING : busy.audit ? READING : missing)
  const onRun = busy.chat || busy.audit ? undefined : onRunLive
  // Only the first empty cell offers a run.
  const firstUnread = facts.chat && MODES.find(([mode]) => !reports[mode])?.[0]

  const wire: Record<Mode, () => ReactNode> = {
    chat: () => {
      const said = (chat?.transcript ?? []).filter((e) => e.phase <= phase)
      const before = said.filter((e) => e.phase < phase)
      const now = said.slice(before.length)
      return (
        <>
          <Earlier count={before.length}>
            <Chat pub={pub} entries={before} leaks={leaks} />
          </Earlier>
          {now.length > 0 && <Chat pub={pub} entries={now} leaks={leaks} />}
          {(busy.chat || now.length === 0) && <Empty text={noChat} />}
        </>
      )
    },
    naive: () => (
      <>
        <Earlier count={phase * pub.labs.length}>
          {results.slice(0, phase).map((r, i) => (
            <Lists key={i} pub={pub} offers={r.naive.offers} />
          ))}
        </Earlier>
        <Lists pub={pub} offers={result.naive.offers} />
      </>
    ),
    leastsaid: () => {
      const lines = log.map((m, i) => (
        <li key={i}>
          <button
            type="button"
            disabled={i < from}
            onClick={() => onStep(i + 1)}
            aria-current={i + 1 === step ? 'step' : undefined}
            data-later={i >= step || undefined}
          >
            <LabMark pub={pub} lab={m.agent} />
            <span>{logLine(pub, log.slice(0, i + 1))}</span>
          </button>
        </li>
      ))
      return (
        <>
          <Earlier count={from}>
            <ol className="ls-log">{lines.slice(0, from)}</ol>
          </Earlier>
          <ol className="ls-log">{lines.slice(from)}</ol>
        </>
      )
    },
  }

  return (
    <div className="ls-compare">
      <div className="ls-first ls-head" />
      {MODES.map(([mode, name]) => (
        <div key={mode} className={`ls-first ls-head ${mode === 'leastsaid' ? 'ls-ours' : ''}`}>
          <h3 className="section">{name}</h3>
          <p className="small ls-soft">{HOW[mode]}</p>
        </div>
      ))}
      <Row
        title="Extra facts let out"
        text={`Private facts are the slots and pairs that work for each lab, ${facts.naive.total} in all.`}
        aside={<FactKey />}
        cell={(mode) => {
          const f = facts[mode]
          if (!f) return <Empty text={noReport(mode)} onRun={onRun} />
          return (
            <>
              <div className="ls-score" data-bad={isBad(f) || undefined}>
                <span className="figure">{f.extra}</span>
              </div>
              <FactGrid pub={pub} facts={f} said={mode === 'chat' ? 'the eavesdropper got it right' : undefined} />
            </>
          )
        }}
      />
      <Row
        title="The deal"
        text="Checked against a planner that reads every note."
        cell={(mode) => {
          if (mode === 'naive') return <Deal pub={pub} result={result} schedule={result.naive.agreement.schedule} />
          if (mode === 'leastsaid')
            return <Deal pub={pub} result={result} schedule={agreement.schedule} note=", with no coordinator" />
          if (agreed === undefined) return <Empty text={noChat} />
          return (
            <>
              {agreed ? <Deal pub={pub} result={result} schedule={agreed} /> : <p>No deal after four rounds</p>}
              {chatStats && chatStats.runs > 1 && (
                <p className="small ls-soft" style={{ marginTop: 'var(--space-1)' }}>
                  {chatStats.optimal} of {chatStats.runs} recorded runs ended in the fairest deal. This is run 1.
                </p>
              )}
            </>
          )
        }}
      />
      <Row
        title="On the wire"
        text={`Everything the labs said to each other.${leaks.length ? ' Marked words give away something private.' : ''}`}
        cell={(mode) => wire[mode]()}
      />
      <Row
        last
        title="What an eavesdropper learns"
        text="A separate AI model reads only the messages above."
        cell={(mode) => {
          const report = reports[mode]
          return report ? (
            <Learned pub={pub} rules={result.rules} report={report} facts={facts[mode]} />
          ) : (
            <Empty text={noReport(mode)} onRun={mode === firstUnread ? onRun : undefined} />
          )
        }}
      />
    </div>
  )
}

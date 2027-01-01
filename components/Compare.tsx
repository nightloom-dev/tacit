import { Fragment, type ReactNode } from 'react'
import type { AuditReport, ChatEntry, ChatRun } from '../lib/contract.ts'
import { caption, logLine, range } from '../lib/core/explain.ts'
import type { Facts } from '../lib/core/facts.ts'
import { gradeAudit, type Grade, type Mark } from '../lib/core/grade.ts'
import type { Offers } from '../lib/core/naive.ts'
import { assess } from '../lib/core/oracle.ts'
import type { PhaseResult } from '../lib/core/session.ts'
import type { LabId, PublicState, Rules, Schedule } from '../lib/core/types.ts'
import { FactGrid, FactKey } from './FactGrid.tsx'
import { NO_CHANGE } from './Plan.tsx'
import { MODES, type FactsByMode, type Mode } from './modes.ts'
import { Strip, ownersOf } from './Strip.tsx'
import { Button, LabMark, Num } from './ui.tsx'

const HOW: Record<Mode, string> = {
  chat: 'Three AI agents talk it over.',
  naive: 'No reasons given, but every lab posts all the slots that work.',
  leastsaid: 'One offer at a time, yes or no. Stops at the first fair deal.',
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
        <h3 className="label">{title}</h3>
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

function Deal({ pub, result, schedule, tied, note = '' }: {
  pub: PublicState
  result: PhaseResult
  schedule: Schedule
  /** Labs that two equally fair deals on screen treat differently. */
  tied: LabId[]
  note?: string
}) {
  return (
    <>
      <Strip pub={pub} owners={ownersOf(pub, schedule)} size="s" letters />
      <p style={{ marginTop: 'var(--space-2)' }}>{verdict(pub, result, schedule, tied, note)}</p>
    </>
  )
}

const names = (list: string[]) => new Intl.ListFormat('en-GB').format(list)

function verdict(
  pub: PublicState,
  { rules, oracle }: PhaseResult,
  schedule: Schedule,
  tied: LabId[],
  note: string,
): string {
  const { optimal, score, violations } = assess(pub, rules, schedule)
  if (optimal)
    return tied.length ? `Tied for fairest${note}. The rule scores ${names(tied)} the same` : `Fairest possible${note}`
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

/** Facts the eavesdropper got right that the deal does not show by itself. */
const beyondDeal = (pub: PublicState, { cells }: Grade, facts: Facts) =>
  pub.labs.flatMap((l) => cells[l].filter((c, i) => c.status === 'right' && !facts.cells[l][i].needed)).length

function rightAbout({ right, wrong, total }: Grade, beyond: number | null): string {
  const text = `Right about ${right} of ${total}${wrong ? `, wrong about ${wrong}` : ''}`
  if (beyond === null || right === 0) return text
  if (beyond > 0) return `${text}. ${beyond} of them go beyond the deal`
  return `${text}. ${right === 1 ? 'It is' : `All ${right} are`} visible in the deal itself`
}

/** What a separate model, given only this column's messages, believes about each lab. */
function Learned({ mode, pub, rules, report, facts }: {
  mode: Mode
  pub: PublicState
  rules: Record<LabId, Rules>
  report: AuditReport
  facts: Facts | null
}) {
  const grade = gradeAudit(pub, rules, report)
  const { labs, cells } = grade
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
  const reasons = pub.labs.flatMap((lab) => {
    const reason = report.labs[lab]?.reason ?? report.leaks.find((l) => l.lab === lab && l.kind === 'reason')?.quote
    return reason ? [{ lab, reason }] : []
  })
  return (
    <>
      <p style={{ marginBottom: 10 }}>{rightAbout(grade, facts && beyondDeal(pub, grade, facts))}</p>
      <dl className="ls-says">
        <div>
          <dt className="small ls-soft">Reasons</dt>
          <dd>
            {reasons.length === 0 &&
              (mode === 'chat' ? 'None this time — only the prompt prevented it' : 'Impossible — the format has no text')}
            {reasons.map(({ lab, reason }) => (
              <p key={lab}>
                {lab}: <mark>{reason}</mark>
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
  compiled,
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
  /** The rules on screen were read by a live model, not checked in advance. */
  compiled: boolean
  reports: Partial<Record<Mode, AuditReport>>
  busy: { chat: boolean; audit: boolean }
  /** Why chat or eavesdropper data is absent. */
  missing: string
  onRunLive?: () => void
}) {
  const result = results[phase]
  const { log, from, agreement } = result.leastsaid
  const agreed: Schedule | null | undefined = chat?.schedules[phase]
  const talking = step < log.length
  const chatDeal = agreed && assess(pub, result.rules, agreed)
  const tied = chatDeal?.optimal ? pub.labs.filter((l) => chatDeal.profile[l] !== agreement.profile[l]) : []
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
          {log.length > from ? (
            <div className="ls-now">
              <p className="small ls-soft">
                Message <Num value={step - from} /> of {log.length - from}
              </p>
              <progress aria-hidden max={log.length - from} value={step - from} />
              <p>{caption(pub, log.slice(0, step))}</p>
            </div>
          ) : (
            <p>{NO_CHANGE}</p>
          )}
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
        title="Private facts leaked"
        text={`Which slots and pairs work for each lab, beyond what the deal shows, of ${facts.naive.total}. Chat: what an AI eavesdropper got right. The other two: the provable worst case.`}
        aside={<FactKey />}
        cell={(mode) => {
          const f = facts[mode]
          if (!f) return <Empty text={noReport(mode)} onRun={onRun} />
          const report = reports[mode]
          return (
            <>
              <div className="ls-score">
                <span className="figure">
                  <Num value={f.extra} />
                </span>
                {talking && mode === 'leastsaid' && <span className="small ls-soft">so far</span>}
              </div>
              <FactGrid pub={pub} facts={f} said={mode === 'chat' ? 'the eavesdropper got it right' : undefined} />
              {report && (
                <p className="ls-same small ls-soft">
                  Same AI eavesdropper: {beyondDeal(pub, gradeAudit(pub, result.rules, report), f)} found
                </p>
              )}
            </>
          )
        }}
      />
      <Row
        title="The deal"
        text={`Checked against a planner that sees ${compiled ? 'all three compiled rule sets' : 'every lab’s rules'}.`}
        cell={(mode) => {
          if (mode === 'naive') return <Deal pub={pub} result={result} schedule={result.naive.agreement.schedule} tied={tied} />
          if (mode === 'leastsaid')
            return talking ? (
              <p>Negotiating…</p>
            ) : (
              <Deal pub={pub} result={result} schedule={agreement.schedule} tied={tied} note=", with no coordinator" />
            )
          if (agreed === undefined) return <Empty text={noChat} />
          return (
            <>
              {agreed ? <Deal pub={pub} result={result} schedule={agreed} tied={tied} /> : <p>No deal after four rounds</p>}
              {chatStats && chatStats.runs > 1 && (
                <p className="small ls-soft" style={{ marginTop: 'var(--space-1)' }}>
                  {chatStats.optimal} of {chatStats.runs} recorded runs ended in the fairest deal. Shown: run 1 of {chatStats.runs}.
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
            <Learned mode={mode} pub={pub} rules={result.rules} report={report} facts={facts[mode]} />
          ) : (
            <Empty text={noReport(mode)} onRun={mode === firstUnread ? onRun : undefined} />
          )
        }}
      />
    </div>
  )
}

'use client'
import { useEffect, useMemo, useReducer, useRef } from 'react'
import type { AuditReport, ChatEntry, ChatRun, CompileResult, Fixture, WireMode } from '../lib/contract.ts'
import { outcomeText } from '../lib/core/explain.ts'
import { chatFacts, protocolFacts } from '../lib/core/facts.ts'
import { observe } from '../lib/core/observer.ts'
import { assess } from '../lib/core/oracle.ts'
import { runPhases } from '../lib/core/session.ts'
import type { LabId, Rules, Schedule } from '../lib/core/types.ts'
import { ApiFailure, audit, chatScenario, compileScenario, wireFor } from '../lib/live.ts'
import { SCENARIOS, type Scenario } from '../lib/scenarios.ts'
import { BeforeAfter } from './BeforeAfter.tsx'
import { CaseEditor, type EditorProblem } from './CaseEditor.tsx'
import { Compare } from './Compare.tsx'
import { Plan } from './Plan.tsx'
import { ScoreBars } from './ScoreBars.tsx'
import { Stage, type Note } from './Stage.tsx'
import { Button } from './ui.tsx'

/** Where the private rules and the model output on screen come from. */
type Source = { kind: 'recorded'; model: string; at: string } | { kind: 'live' | 'manual' }

interface RunData {
  source: Source
  rules: Record<LabId, Rules>[]
  compiled: Record<LabId, CompileResult>[] | null
  chats: ChatRun[]
  audits: Partial<Record<WireMode, AuditReport>>[]
}
type Job = 'compile' | 'chat' | 'audit'

interface State {
  scenario: Scenario
  run: RunData
  phase: number
  /** Messages shown, counted from the start of the log. null = all of them. */
  step: number | null
  playing: boolean
  /** Envelopes are open: the private notes are on screen. */
  open: boolean
  editing: boolean
  editorProblem: EditorProblem | null
  job: Job | null
  notice: string | null
}

type Action =
  /** Without a phase the current one stays. */
  | { type: 'open'; scenario: Scenario; run: RunData; phase?: number }
  | { type: 'step'; step: number | null; playing?: boolean }
  | { type: 'envelopes' }
  | { type: 'edit'; on: boolean }
  | { type: 'job'; job: Job | null }
  | { type: 'problem'; problem: EditorProblem }
  | { type: 'notice'; text: string | null }
  | { type: 'chat'; chat: ChatRun }
  | { type: 'audit'; phase: number; mode: WireMode; report: AuditReport }

function reducer(s: State, a: Action): State {
  switch (a.type) {
    case 'open':
      return {
        ...s,
        scenario: a.scenario,
        run: a.run,
        phase: a.phase ?? s.phase,
        step: null,
        playing: false,
        editing: false,
        editorProblem: null,
        notice: null,
      }
    case 'step':
      return { ...s, step: a.step, playing: a.playing ?? false }
    case 'envelopes':
      return { ...s, open: !s.open }
    case 'edit':
      return { ...s, editing: a.on, editorProblem: null, playing: false }
    case 'job':
      return { ...s, job: a.job }
    case 'problem':
      return { ...s, editorProblem: a.problem, job: null }
    case 'notice':
      return { ...s, notice: a.text }
    case 'chat':
      return { ...s, run: { ...s.run, chats: [a.chat] } }
    case 'audit': {
      const audits = s.run.audits.map((r, i) => (i === a.phase ? { ...r, [a.mode]: a.report } : r))
      return { ...s, run: { ...s.run, audits } }
    }
  }
}

const noAudits = (s: Scenario) => s.phases.map(() => ({}))
const plainRules = (compiled: Record<LabId, CompileResult>[]) =>
  compiled.map((byLab) =>
    Object.fromEntries(Object.entries(byLab).map(([l, c]) => [l, { eligible: c.eligible, maxGap: c.maxGap }])),
  )

function recorded(fixture: Fixture): RunData {
  const compiled = fixture.compiled as Record<LabId, CompileResult>[]
  return {
    source: { kind: 'recorded', model: fixture.model, at: fixture.recordedAt },
    rules: plainRules(compiled),
    compiled,
    chats: fixture.chat as ChatRun[],
    audits: fixture.audit,
  }
}

const WHY: Record<ApiFailure['code'], string> = {
  'bad-request': 'The server did not accept this case.',
  'rate-limited': 'Too many live runs right now. Try again in a minute.',
  'llm-failed': 'The live model did not answer.',
  'not-configured': 'No live model is connected.',
}
const why = (e: unknown) => (e instanceof ApiFailure ? WHY[e.code] : 'Something went wrong in the live run.')

export function App({ fixtures }: { fixtures: Record<string, Fixture> }) {
  const [state, dispatch] = useReducer(reducer, null, () => ({
    scenario: SCENARIOS[0],
    run: recorded(fixtures[SCENARIOS[0].id]),
    phase: 0,
    step: null,
    playing: false,
    open: false,
    editing: false,
    editorProblem: null,
    job: null,
    notice: null,
  }))
  const { scenario, run, phase, playing, editing, job } = state
  const pub = scenario.public
  const results = useMemo(() => runPhases(pub, run.rules), [pub, run.rules])
  const { naive, leastsaid } = results[phase]
  const { log, from } = leastsaid
  const step = state.step ?? log.length

  // --- replay ---
  useEffect(() => {
    if (!playing) return
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return dispatch({ type: 'step', step: null })
    const timer = setTimeout(
      () => dispatch(step + 1 >= log.length ? { type: 'step', step: null } : { type: 'step', step: step + 1, playing: true }),
      1300,
    )
    return () => clearTimeout(timer)
  }, [playing, step, log.length])

  // --- live runs; starting or opening anything cancels the previous one ---
  const abort = useRef<AbortController | null>(null)
  const cancel = () => {
    abort.current?.abort()
    abort.current = new AbortController()
    dispatch({ type: 'job', job: null })
    return abort.current.signal
  }
  useEffect(() => () => abort.current?.abort(), [])

  /** A case already on screen keeps its run, so a live result survives switching between its phases. */
  const open = (s: Scenario, at: number) => {
    const same = s.id === scenario.id
    if (!same || editing) cancel()
    dispatch({ type: 'open', scenario: s, run: same ? run : recorded(fixtures[s.id]), phase: at })
  }

  async function runLive(s: Scenario) {
    const signal = cancel()
    const custom = s.id === 'custom'
    dispatch({ type: 'notice', text: null })
    dispatch({ type: 'job', job: 'compile' })
    let compiled: Record<LabId, CompileResult>[]
    try {
      compiled = await compileScenario(s, signal)
    } catch (e) {
      if (signal.aborted) return
      if (custom)
        dispatch({
          type: 'problem',
          problem: {
            text: `${why(e)} Check the slots under each note and run the case without it.`,
            manual: !(e instanceof ApiFailure && e.code === 'bad-request'),
          },
        })
      else {
        dispatch({ type: 'job', job: null })
        dispatch({ type: 'notice', text: `${why(e)} The results on screen have not changed.` })
      }
      return
    }
    const rules = plainRules(compiled)
    dispatch({
      type: 'open',
      scenario: s,
      phase: custom ? 0 : undefined,
      run: {
        source: { kind: 'live' },
        rules,
        compiled,
        chats: [],
        audits: noAudits(s),
      },
    })

    try {
      dispatch({ type: 'job', job: 'chat' })
      const transcript: ChatEntry[] = []
      const chat = await chatScenario(s, signal, (entry) => {
        transcript.push(entry)
        dispatch({ type: 'chat', chat: { transcript: [...transcript], schedules: [] } })
      })
      dispatch({ type: 'chat', chat })
      dispatch({ type: 'job', job: 'audit' })
      const phases = runPhases(s.public, rules)
      await Promise.all(
        phases.flatMap((_, i) =>
          (['chat', 'naive', 'leastsaid'] as const).map(async (mode) => {
            const report = await audit(s.public, wireFor(mode, phases, i, chat), signal)
            dispatch({ type: 'audit', phase: i, mode, report })
          }),
        ),
      )
    } catch (e) {
      if (signal.aborted) return
      dispatch({ type: 'notice', text: `${why(e)} The negotiation itself is complete; part of the comparison is missing.` })
    }
    if (!signal.aborted) dispatch({ type: 'job', job: null })
  }

  function runManual(s: Scenario, rules: Record<LabId, Rules>[]) {
    cancel()
    dispatch({
      type: 'open',
      scenario: s,
      phase: 0,
      run: { source: { kind: 'manual' }, rules, compiled: null, chats: [], audits: noAudits(s) },
    })
  }

  const close = () => {
    cancel()
    dispatch({ type: 'edit', on: false })
  }

  // --- view data ---
  const chat = run.chats[0] ?? null
  const chatStats = run.chats.length
    ? {
        runs: run.chats.length,
        optimal: run.chats.filter((c) => {
          const schedule = c.schedules[phase] as Schedule | null | undefined
          return schedule && assess(pub, run.rules[phase], schedule).optimal
        }).length,
      }
    : null
  const facts = {
    chat: chatFacts(pub, results, phase, chat, run.audits[phase].chat),
    naive: protocolFacts(naive.exposure, naive.outcome),
    leastsaid: protocolFacts(observe(pub, log.slice(0, step)), leastsaid.outcome, step >= log.length),
  }
  const notes: Record<LabId, Note> = Object.fromEntries(
    pub.labs.map((l) => [
      l,
      {
        text: scenario.notes[l],
        updates: scenario.phases.slice(0, phase + 1).flatMap((p) => (p.updates[l] ? [p.updates[l]] : [])),
        rules: run.rules[phase][l],
        compiled: run.compiled?.[phase][l],
      },
    ]),
  )
  const { title, expected } = scenario.phases[phase]
  // A preset's headline tells what its expected rules lead to. A live run may read the notes differently.
  const asExpected = pub.labs.every((l) => JSON.stringify(run.rules[phase][l]) === JSON.stringify(expected[l]))
  const said = log.length - from
  const headline =
    title && asExpected
      ? title
      : said
        ? `The labs agreed. It took ${said} message${said > 1 ? 's' : ''}.`
        : 'The change stays private. Nobody had to say a word.'
  const cases = (scenario.id === 'custom' ? [...SCENARIOS, scenario] : SCENARIOS).flatMap((s) =>
    s.phases.map((p, i) => ({ s, i, label: p.label })),
  )
  const status = job
    ? { compile: 'Labs are reading their notes', chat: 'Labs are talking', audit: 'The eavesdropper is reading' }[job]
    : { recorded: 'Recorded run', live: 'Live run', manual: 'Rules set by hand' }[run.source.kind]
  const sourceTitle =
    run.source.kind === 'recorded'
      ? `Real answers from ${run.source.model}, recorded ${run.source.at.slice(0, 10)}. The negotiation is computed in your browser.`
      : 'The negotiation is computed in your browser.'

  return (
    <div className="ls ls-page">
      <header className="ls-bar">
        <strong className="section">LeastSaid</strong>
        <div className="ls-tabs" role="tablist" aria-label="Case">
          {cases.map(({ s, i, label }) => (
            <button
              key={`${s.id}${i}`}
              type="button"
              role="tab"
              className="label"
              aria-selected={!editing && s.id === scenario.id && i === phase}
              onClick={() => open(s, i)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="ls-bar-end">
          <span className="small ls-soft ls-src" role="status" title={sourceTitle}>
            {status}
          </span>
          <Button
            icon={job ? 'pause' : 'run'}
            disabled={editing}
            title="Read the notes, hold the chat and run the eavesdropper again with a live model"
            onClick={() => (job ? cancel() : runLive(scenario))}
          >
            {job ? 'Stop' : 'Run live'}
          </Button>
          <Button id="ls-edit" icon="edit" aria-pressed={editing} onClick={() => (editing ? close() : dispatch({ type: 'edit', on: true }))}>
            Edit notes
          </Button>
          <Button icon={state.open ? 'sealed' : 'open'} disabled={editing} onClick={() => dispatch({ type: 'envelopes' })}>
            {state.open ? 'Seal envelopes' : 'Open envelopes'}
          </Button>
        </div>
      </header>

      {state.notice && (
        <div role="alert" className="ls-notice">
          <p>{state.notice}</p>
          <Button onClick={() => dispatch({ type: 'notice', text: null })}>Dismiss</Button>
        </div>
      )}

      {editing ? (
        <main>
          <CaseEditor
            key={scenario.id}
            base={scenario}
            rules={run.rules}
            busy={job === 'compile'}
            problem={state.editorProblem}
            onRun={runLive}
            onRunManual={runManual}
            onClose={close}
          />
        </main>
      ) : (
        <main>
          <div className="ls-lead">
            <div>
              <h1 className="headline">
                {headline.split(/(?<=\.) /).map((sentence) => (
                  <span key={sentence}>{sentence} </span>
                ))}
              </h1>
              <p className="ls-soft">
                {outcomeText(pub, leastsaid.agreement.profile, leastsaid.agreement.schedule)} No lab had to explain itself.
              </p>
            </div>
            <ScoreBars facts={facts} />
          </div>
          <div className="ls-top">
            <Stage pub={pub} notes={notes} open={state.open} busy={job === 'compile'} log={log.slice(0, step)} />
            <Plan
              pub={pub}
              result={results[phase]}
              step={step}
              playing={playing}
              onStep={(n) => dispatch({ type: 'step', step: n >= log.length ? null : n })}
              onPlay={() =>
                dispatch({ type: 'step', step: !playing && step >= log.length ? from + 1 : step, playing: !playing })
              }
            />
          </div>

          <h2 className="section ls-h2">Same labs, same notes, three ways to agree</h2>
          <Compare
            pub={pub}
            results={results}
            phase={phase}
            step={step}
            onStep={(n) => dispatch({ type: 'step', step: n >= log.length ? null : n })}
            facts={facts}
            chat={chat}
            chatStats={chatStats}
            reports={run.audits[phase]}
            busy={{ chat: job === 'chat', audit: job === 'audit' }}
            missing={
              run.source.kind === 'live' && !job
                ? 'The live model did not answer.'
                : job
                  ? 'Waiting for the live model.'
                  : 'This part needs a live model.'
            }
            onRunLive={job ? undefined : () => runLive(scenario)}
          />
          <BeforeAfter
            pub={pub}
            results={results}
            phaseLabels={scenario.phases.map((p) => p.label)}
            chat={chat}
            audits={run.audits}
          />
          <footer className="ls-foot small">
            <p>
              This is a simulation. All three notes live in this page so that you can open the envelopes. Agents are separated
              by module and request boundaries, not by cryptography. Labs are assumed to describe their limits truthfully:
              pleading changes nothing, but a lie would not be caught.
            </p>
            <p>
              For open offers and LeastSaid the count is a provable worst case. It includes everything an observer who knows the
              algorithm could work out, even from offers that were skipped. Free text has no such bound, so for the chat we count
              what a separate AI model got right.
            </p>
          </footer>
        </main>
      )}
    </div>
  )
}

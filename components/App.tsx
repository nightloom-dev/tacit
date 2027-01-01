'use client'
import { Fragment, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import type { AuditReport, ChatEntry, ChatRun, CompileResult, Fixture, WireMode } from '../lib/contract.ts'
import { outcomeText } from '../lib/core/explain.ts'
import { chatFacts, protocolFacts } from '../lib/core/facts.ts'
import { observe } from '../lib/core/observer.ts'
import { assess } from '../lib/core/oracle.ts'
import { runPhases } from '../lib/core/session.ts'
import type { LabId, Rules, Schedule } from '../lib/core/types.ts'
import { ApiFailure, audit, chatScenario, compileScenario, wireFor } from '../lib/live.ts'
import { SCENARIOS, scenarioById, type Scenario } from '../lib/scenarios.ts'
import { BeforeAfter } from './BeforeAfter.tsx'
import { CaseEditor, draftOf, type Draft } from './CaseEditor.tsx'
import { Compare } from './Compare.tsx'
import { Plan } from './Plan.tsx'
import { ScoreBars } from './ScoreBars.tsx'
import { Stage, type Note } from './Stage.tsx'
import { Button, Steady } from './ui.tsx'

/** Where the private rules and the model output on screen come from. */
type Source = { kind: 'recorded'; model: string; at: string } | { kind: 'live' | 'manual' }

interface RunData {
  source: Source
  rules: Record<LabId, Rules>[]
  compiled: Record<LabId, CompileResult>[] | null
  chats: ChatRun[]
  audits: Partial<Record<WireMode, AuditReport>>[]
  /** Why a live run ended before it was complete. */
  halted?: string
  /** The warnings about this run were dismissed. */
  quiet?: boolean
}
type Job = 'compile' | 'chat' | 'audit'

interface State {
  /** The case on screen. */
  id: string
  /** The judge's own case. Stays around while other cases are open. */
  custom: Scenario | null
  /** The latest run of every case, by id. */
  runs: Record<string, RunData>
  /** Unfinished edits, by the case they started from. */
  drafts: Record<string, Draft | undefined>
  phase: number
  /** Messages shown, counted from the start of the log. null = all of them. */
  step: number | null
  playing: boolean
  /** Envelopes are open: the private notes are on screen. */
  open: boolean
  editing: boolean
  /** What went wrong with the last run started from the editor. */
  problem: string | null
  /** The server said it has no model, so asking again is pointless. */
  noModel: boolean
  /** A live run always belongs to the case on screen: leaving the case stops it. */
  job: Job | null
  notice: string | null
}

type Action =
  | { type: 'show'; id: string; phase: number }
  /** New results for a case. Without a phase the current one stays. */
  | { type: 'load'; scenario: Scenario; run: RunData; phase?: number }
  | { type: 'step'; step: number | null; playing?: boolean }
  | { type: 'envelopes' }
  | { type: 'edit'; on: boolean }
  | { type: 'draft'; draft: Draft | undefined }
  | { type: 'job'; job: Job }
  | { type: 'done' }
  /** The user, or a switch to another case, ended the run. */
  | { type: 'stop' }
  /** The run failed after its rules were already on screen. */
  | { type: 'halt'; text: string }
  /** The run failed before it changed anything. */
  | { type: 'failed'; text: string; code: ApiFailure['code'] | null; fromEditor: boolean }
  | { type: 'dismiss' }
  | { type: 'chat'; chat: ChatRun }
  | { type: 'audit'; phase: number; mode: WireMode; report: AuditReport }

const scenarioOf = (s: State): Scenario => (s.id === 'custom' && s.custom) || scenarioById(s.id)!
/** Changes the run on screen. */
const patch = (s: State, part: Partial<RunData>): State => ({
  ...s,
  runs: { ...s.runs, [s.id]: { ...s.runs[s.id], ...part } },
})

function reducer(s: State, a: Action): State {
  switch (a.type) {
    case 'show':
      return { ...s, id: a.id, phase: a.phase, step: null, playing: false, editing: false, problem: null, notice: null }
    case 'load':
      return {
        ...s,
        id: a.scenario.id,
        custom: a.scenario.id === 'custom' ? a.scenario : s.custom,
        runs: { ...s.runs, [a.scenario.id]: a.run },
        // What was typed is now a case of its own.
        drafts: s.editing ? { ...s.drafts, [s.id]: undefined } : s.drafts,
        phase: a.phase ?? s.phase,
        step: null,
        playing: false,
        editing: false,
        problem: null,
        notice: null,
      }
    case 'step':
      return { ...s, step: a.step, playing: a.playing ?? false }
    case 'envelopes':
      return { ...s, open: !s.open }
    case 'edit':
      return { ...s, editing: a.on, problem: null, notice: null, playing: false }
    case 'draft':
      return { ...s, drafts: { ...s.drafts, [s.id]: a.draft } }
    case 'job':
      return { ...s, job: a.job, notice: null, problem: null }
    case 'done':
      return { ...s, job: null }
    case 'stop':
      if (!s.job) return s
      // While the notes are being read, the old results are still in place.
      if (s.job === 'compile') return { ...s, job: null, notice: 'Run stopped. Nothing has changed.' }
      return { ...patch(s, { halted: 'Run stopped.', quiet: false }), job: null }
    case 'halt':
      return { ...patch(s, { halted: a.text, quiet: false }), job: null }
    case 'failed': {
      const noModel = s.noModel || a.code === 'not-configured'
      if (!a.fromEditor) return { ...s, noModel, job: null, notice: `${a.text} The results on screen have not changed.` }
      if (a.code === 'bad-request') return { ...s, job: null, problem: a.text }
      // Setting rules by hand is offered, not forced: unticking the box brings the model back.
      const draft = { ...(s.drafts[s.id] ?? draftOf(scenarioOf(s))), byHand: true }
      const next = noModel
        ? 'Check the slots under each note and run the case without it.'
        : 'Check the slots under each note and run without it, or untick “Set the rules by hand” to try the model again.'
      return { ...s, noModel, job: null, problem: `${a.text} ${next}`, drafts: { ...s.drafts, [s.id]: draft } }
    }
    case 'dismiss':
      return { ...patch(s, { quiet: true }), notice: null }
    case 'chat':
      return patch(s, { chats: [a.chat] })
    case 'audit':
      return patch(s, {
        audits: s.runs[s.id].audits.map((r, i) => (i === a.phase ? { ...r, [a.mode]: a.report } : r)),
      })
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

/** Long negotiations replay faster, so that none takes much longer than twenty seconds. */
const LONG_LOG = 15

/**
 * The theme on screen, and a way to flip it. Follows the system until the visitor chooses.
 * ponytail: the saved theme is applied after hydration, so a visitor who overrides the system may see
 * one frame of the other theme. An inline script in <head> would fix that.
 */
function useTheme() {
  const [theme, setTheme] = useState<'light' | 'dark' | null>(null)
  useEffect(() => {
    const system = matchMedia('(prefers-color-scheme: dark)')
    const read = () => {
      const root = document.documentElement
      let saved: string | null | undefined = root.dataset.theme
      try {
        saved ??= localStorage.getItem('theme')
      } catch {} // storage is blocked in some private windows
      if (saved === 'light' || saved === 'dark') root.dataset.theme = saved
      else saved = system.matches ? 'dark' : 'light'
      setTheme(saved as 'light' | 'dark')
    }
    read()
    system.addEventListener('change', read)
    return () => system.removeEventListener('change', read)
  }, [])
  const flip = () => {
    const next = theme === 'dark' ? 'light' : 'dark'
    document.documentElement.dataset.theme = next
    setTheme(next)
    try {
      localStorage.setItem('theme', next)
    } catch {} // the choice still holds until the page is closed
  }
  return [theme, flip] as const
}

export function App({ fixtures }: { fixtures: Record<string, Fixture> }) {
  const [state, dispatch] = useReducer(
    reducer,
    null,
    (): State => ({
      id: SCENARIOS[0].id,
      custom: null,
      runs: Object.fromEntries(SCENARIOS.map((s) => [s.id, recorded(fixtures[s.id])])),
      drafts: {},
      phase: 0,
      step: null,
      playing: false,
      open: false,
      editing: false,
      problem: null,
      noModel: false,
      job: null,
      notice: null,
    }),
  )
  const [theme, flipTheme] = useTheme()
  const { phase, playing, editing, job } = state
  const scenario = scenarioOf(state)
  const run = state.runs[state.id]
  const pub = scenario.public
  const results = useMemo(() => runPhases(pub, run.rules), [pub, run.rules])
  const { naive, leastsaid } = results[phase]
  const { log, from } = leastsaid
  const step = state.step ?? log.length
  /** The log is not shown to its end, so nothing may give the end away. */
  const talking = step < log.length

  // --- replay ---
  const pace = log.length - from > LONG_LOG ? 650 : 1300
  useEffect(() => {
    if (!playing) return
    const timer = setTimeout(
      () => dispatch(step + 1 >= log.length ? { type: 'step', step: null } : { type: 'step', step: step + 1, playing: true }),
      pace,
    )
    return () => clearTimeout(timer)
  }, [playing, step, log.length, pace])

  // --- live runs; starting or opening anything cancels the previous one ---
  const abort = useRef<AbortController | null>(null)
  const cancel = () => {
    abort.current?.abort()
    abort.current = new AbortController()
    dispatch({ type: 'stop' })
    return abort.current.signal
  }
  useEffect(() => () => abort.current?.abort(), [])

  const show = (id: string, at: number) => {
    if (id !== state.id || editing) cancel()
    dispatch({ type: 'show', id, phase: at })
  }

  /** After a run from the editor the result is above the button that started it. */
  const heading = useRef<HTMLHeadingElement>(null)
  const arriving = useRef(false)
  useEffect(() => {
    if (editing || !arriving.current) return
    arriving.current = false
    heading.current?.focus({ preventScroll: true })
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
    window.scrollTo({ top: 0, behavior: calm ? 'auto' : 'smooth' })
  }, [editing])

  // The tabs scroll sideways on narrow screens: keep the open one in sight.
  const tabs = useRef<HTMLElement>(null)
  useEffect(() => {
    const tab = tabs.current?.querySelector<HTMLElement>('[aria-current]')
    if (tab) tabs.current!.scrollTo({ left: tab.offsetLeft - tabs.current!.clientWidth / 2 + tab.offsetWidth / 2 })
  }, [state.id, phase, editing])

  async function runLive(s: Scenario, fromEditor: boolean) {
    const signal = cancel()
    const tell = (a: Action) => {
      if (!signal.aborted) dispatch(a)
    }
    tell({ type: 'job', job: 'compile' })
    let compiled: Record<LabId, CompileResult>[]
    try {
      compiled = await compileScenario(s, signal)
    } catch (e) {
      return tell({ type: 'failed', text: why(e), code: e instanceof ApiFailure ? e.code : null, fromEditor })
    }
    if (signal.aborted) return
    const rules = plainRules(compiled)
    arriving.current = fromEditor
    tell({
      type: 'load',
      scenario: s,
      phase: fromEditor ? 0 : undefined,
      run: { source: { kind: 'live' }, rules, compiled, chats: [], audits: noAudits(s) },
    })

    try {
      tell({ type: 'job', job: 'chat' })
      // Kept outside the call, so whatever was said and agreed survives a later failure.
      const transcript: ChatEntry[] = []
      const schedules: ChatRun['schedules'] = []
      const update = () => tell({ type: 'chat', chat: { transcript: [...transcript], schedules: [...schedules] } })
      const chat = await chatScenario(
        s,
        signal,
        (entry) => {
          transcript.push(entry)
          update()
        },
        (_, schedule) => {
          schedules.push(schedule)
          update()
        },
      )
      tell({ type: 'chat', chat })
      tell({ type: 'job', job: 'audit' })
      const phases = runPhases(s.public, rules)
      // Every request gets to finish, so nothing arrives after the run is over.
      const audits = await Promise.allSettled(
        phases.flatMap((_, i) =>
          (['chat', 'naive', 'leastsaid'] as const).map(async (mode) => {
            const report = await audit(s.public, wireFor(mode, phases, i, chat), signal)
            tell({ type: 'audit', phase: i, mode, report })
          }),
        ),
      )
      const failed = audits.find((r) => r.status === 'rejected')
      if (failed) throw failed.reason
      tell({ type: 'done' })
    } catch (e) {
      tell({ type: 'halt', text: why(e) })
    }
  }

  function runManual(s: Scenario, rules: Record<LabId, Rules>[]) {
    cancel()
    arriving.current = true
    dispatch({
      type: 'load',
      scenario: s,
      phase: 0,
      run: { source: { kind: 'manual' }, rules, compiled: null, chats: [], audits: noAudits(s) },
    })
  }

  const edit = (on: boolean) => {
    cancel()
    dispatch({ type: 'edit', on })
    // "Close" disappears together with the editor.
    if (!on) document.getElementById('ls-edit')?.focus()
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
    leastsaid: protocolFacts(observe(pub, log.slice(0, step), leastsaid.changes), leastsaid.outcome, !talking),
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
  const current = scenario.phases[phase]
  // A preset's words tell what its expected rules lead to. A live run may read the notes differently.
  const asExpected = pub.labs.every((l) => JSON.stringify(run.rules[phase][l]) === JSON.stringify(current.expected[l]))
  const story = asExpected ? current : null
  const said = log.length - from
  const headline =
    story?.title ??
    (said
      ? `The labs agreed. It took ${said} message${said > 1 ? 's' : ''}.`
      : 'The change stays private. Nobody had to say a word.')
  const outcome = `${outcomeText(pub, leastsaid.agreement.profile, leastsaid.agreement.schedule)}${
    story?.note ? '' : ' No lab had to explain itself.'
  }`
  const { kind } = run.source
  const onLivePreset = kind === 'live' && state.id !== 'custom' && !job

  // --- what the visitor has to know about the run on screen ---
  const flagged =
    kind === 'live'
      ? pub.labs.flatMap((l) => (run.compiled?.[phase][l].unsupported ?? []).map((text) => `${l}: ${text}`))
      : []
  const messages = [
    state.notice,
    ...(run.quiet || editing
      ? []
      : [
          run.halted && `${run.halted} Tacit itself is complete, but part of the comparison is missing.`,
          flagged.length > 0 && `The AI could not turn everything into rules. ${flagged.join(' ')}`,
        ]),
  ].filter((m) => typeof m === 'string')

  const cases = state.custom ? [...SCENARIOS, state.custom] : SCENARIOS
  const status = job
    ? { compile: 'Labs are reading their notes', chat: 'Labs are talking', audit: 'The eavesdropper is reading' }[job]
    : { recorded: 'Recorded run', live: run.halted ? 'Live run, incomplete' : 'Live run', manual: 'Rules set by hand' }[kind]
  const sourceTitle =
    run.source.kind === 'recorded'
      ? `Real answers from ${run.source.model}, recorded ${run.source.at.slice(0, 10)}. The negotiation is computed in your browser.`
      : 'The negotiation is computed in your browser.'
  const themeLabel = theme === null ? 'Switch theme' : theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'

  return (
    <div className="ls ls-page">
      <header className="ls-bar">
        <strong className="section">Tacit</strong>
        <nav ref={tabs} className="ls-tabs" aria-label="Cases">
          {cases.map((s) => (
            <Fragment key={s.id}>
              {s.group && <span className="ls-group small">{s.group}</span>}
              {s.id === 'custom' && <span className="ls-group" aria-hidden>|</span>}
              {s.phases.map((p, i) => (
                <Fragment key={i}>
                  {i > 0 && (
                    <span className="ls-soft" aria-hidden>
                      ›
                    </span>
                  )}
                  <button
                    type="button"
                    className="label"
                    aria-current={(!editing && s.id === state.id && i === phase) || undefined}
                    onClick={() => show(s.id, i)}
                  >
                    {p.label}
                  </button>
                </Fragment>
              ))}
            </Fragment>
          ))}
        </nav>
        <div className="ls-bar-end">
          <span className="small ls-soft ls-src" role="status" title={sourceTitle}>
            {status}
          </span>
          <Button
            icon={job ? 'pause' : 'run'}
            disabled={editing && !job}
            title="Read the notes, hold the chat and run the eavesdropper again with a live model"
            onClick={() => (job ? cancel() : runLive(scenario, false))}
          >
            {job ? 'Stop' : 'Run live'}
          </Button>
          <Button id="ls-edit" icon="edit" aria-pressed={editing} onClick={() => edit(!editing)}>
            Edit notes
          </Button>
          <Button icon={state.open ? 'sealed' : 'open'} disabled={editing} onClick={() => dispatch({ type: 'envelopes' })}>
            {state.open ? 'Seal envelopes' : 'Open envelopes'}
          </Button>
          <Button kind="icon" icon={theme === 'dark' ? 'sun' : 'moon'} title={themeLabel} onClick={flipTheme}>
            {themeLabel}
          </Button>
        </div>
      </header>

      {(messages.length > 0 || (onLivePreset && !editing)) && (
        <div role={messages.length ? 'alert' : undefined} className="ls-notice">
          <div>{messages.length ? messages.map((m) => <p key={m}>{m}</p>) : <p>These are live results.</p>}</div>
          <div className="ls-notice-end">
            {onLivePreset && !editing && (
              <Button onClick={() => dispatch({ type: 'load', scenario, run: recorded(fixtures[scenario.id]) })}>
                Back to recorded run
              </Button>
            )}
            {messages.length > 0 && <Button onClick={() => dispatch({ type: 'dismiss' })}>Dismiss</Button>}
          </div>
        </div>
      )}

      <p className="ls-tagline small ls-soft">
        Three AI agents share one GPU (six one-hour slots). When plans break, they renegotiate with no coordinator and
        without exposing their private notes.
      </p>

      {editing ? (
        <main>
          <CaseEditor
            key={scenario.id}
            base={scenario}
            rules={run.rules}
            draft={state.drafts[scenario.id]}
            onDraft={(draft) => dispatch({ type: 'draft', draft })}
            busy={job === 'compile'}
            noModel={state.noModel}
            problem={state.problem}
            onRun={(s) => runLive(s, true)}
            onRunManual={runManual}
            onClose={() => edit(false)}
          />
        </main>
      ) : (
        <main>
          <div className="ls-lead">
            <div>
              <h1 ref={heading} tabIndex={-1} className="headline">
                {headline.split(/(?<=\.) /).map((sentence) => (
                  <span key={sentence}>{sentence} </span>
                ))}
              </h1>
              <p className="ls-soft">
                <Steady longest={outcome}>{talking ? 'Negotiating…' : outcome}</Steady>
              </p>
              {story?.quote && (
                <p className="ls-quote small">
                  <q>{story.quote.text}</q> <span className="ls-soft">{story.quote.lab}’s private note</span>
                </p>
              )}
              {story?.note && (
                <p className="small ls-soft">
                  {story.note} {kind === 'recorded' && story.recordedNote}
                </p>
              )}
            </div>
            <ScoreBars facts={facts} talking={talking} />
          </div>
          <div className="ls-top">
            <Stage pub={pub} notes={notes} open={state.open} busy={job === 'compile'} log={log.slice(0, step)} />
            <Plan
              pub={pub}
              result={results[phase]}
              before={results[phase - 1]?.leastsaid.agreement.schedule}
              why={story?.why}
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
            compiled={kind === 'live'}
            reports={run.audits[phase]}
            busy={{ chat: job === 'chat', audit: job === 'audit' }}
            missing={job ? 'Waiting for the live model.' : (run.halted ?? 'This part needs a live model.')}
            onRunLive={job ? undefined : () => runLive(scenario, false)}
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
              For open offers and Tacit the count is a provable worst case. It includes everything an observer who knows the
              algorithm could work out, even from offers that were skipped. Free text has no such bound, so for the chat we count
              what a separate AI model got right.
            </p>
          </footer>
        </main>
      )}
    </div>
  )
}

import { useState, type ReactNode } from 'react'
import { LIMITS } from '../lib/contract.ts'
import { ruleText, slotText } from '../lib/core/explain.ts'
import { SLOTS } from '../lib/core/rules.ts'
import type { LabId, PublicState, Rules, Slot } from '../lib/core/types.ts'
import { guessRules } from '../lib/fallback-parser.ts'
import type { Scenario } from '../lib/scenarios.ts'
import { Button, labKey } from './ui.tsx'

const GAPS: [string, Rules['maxGap']][] = [
  ['must be back to back', 0],
  ['may pause 1 hour', 1],
  ['may pause 2 hours', 2],
  ['may pause 3 hours', 3],
  ['any pause is fine', null],
]

/** Six toggle squares. With `used`, a picked slot is a broken one and used slots are locked. */
function SlotPicker({
  legend,
  picked,
  onPick,
  used,
  children,
}: {
  legend: string
  picked: Slot[]
  onPick: (slots: Slot[]) => void
  used?: PublicState['used']
  children: ReactNode
}) {
  return (
    <fieldset data-down={used && ''}>
      <legend className="label">{legend}</legend>
      <div className="ls-strip">
        {SLOTS.map((s) => {
          const on = picked.includes(s)
          return (
            <label key={s} className="label">
              <input
                type="checkbox"
                className="ls-sr"
                disabled={used?.[s] !== undefined}
                checked={on}
                onChange={() => onPick(on ? picked.filter((x) => x !== s) : [...picked, s].sort((a, b) => a - b))}
              />
              {s} {used && (used[s] || on) && <span className="small">{on ? 'down' : 'ran'}</span>}
            </label>
          )
        })}
      </div>
      {children}
    </fieldset>
  )
}

const RulesEditor = ({ legend, rules, onChange }: { legend: string; rules: Rules; onChange: (r: Rules) => void }) => (
  <SlotPicker legend={legend} picked={rules.eligible} onPick={(eligible) => onChange({ ...rules, eligible })}>
    <label className="ls-edit-gap">
      <span className="label">Full run</span>
      <select
        value={String(rules.maxGap)}
        onChange={(e) => onChange({ ...rules, maxGap: GAPS.find(([, g]) => String(g) === e.target.value)![1] })}
      >
        {GAPS.map(([text, gap]) => (
          <option key={text} value={String(gap)}>
            {text}
          </option>
        ))}
      </select>
    </label>
    <p className="small">
      {rules.eligible.length ? ruleText(rules) : 'No slot works for this lab. Check its note.'}
    </p>
  </SlotPicker>
)

export interface EditorProblem {
  text: string
  /** The model cannot be used right now, so rules have to be set by hand. */
  manual: boolean
}

/** The judge's sandbox: any notes, any outage, an optional change after the first deal. */
export function CaseEditor({
  base,
  rules: startRules,
  busy,
  problem,
  onRun,
  onRunManual,
  onClose,
}: {
  base: Scenario
  rules: Record<LabId, Rules>[]
  busy: boolean
  problem: EditorProblem | null
  onRun: (s: Scenario) => void
  onRunManual: (s: Scenario, rules: Record<LabId, Rules>[]) => void
  onClose: () => void
}) {
  const { labs, used } = base.public
  const [notes, setNotes] = useState(base.notes)
  const [changes, setChanges] = useState<Record<LabId, string>>(base.phases[1]?.updates ?? {})
  const [shortfall, setShortfall] = useState(base.public.shortfall)
  const [offline, setOffline] = useState<Slot[]>(base.public.offline)
  const [byHand, setByHand] = useState(false)
  const [edited, setEdited] = useState<Record<string, Rules>>({})
  const manual = byHand || problem?.manual

  const change = (l: LabId) => changes[l]?.trim() ?? ''
  const unchanged = (l: LabId, phase: number) =>
    notes[l] === base.notes[l] && (phase === 0 || change(l) === (base.phases[1]?.updates[l] ?? ''))
  /** Hand-set rules win; known rules are kept for untouched notes; otherwise a rough guess to start from. */
  const ruleOf = (l: LabId, phase: number): Rules => {
    const own = edited[`${l}${phase}`]
    if (own) return own
    if (phase === 1 && !change(l)) return ruleOf(l, 0)
    const known = startRules[phase]?.[l]
    if (unchanged(l, phase) && known) return known
    const guess = guessRules(phase === 0 ? notes[l] : `${notes[l]}\n${change(l)}`)
    return guess ?? (phase === 1 ? ruleOf(l, 0) : { eligible: [], maxGap: 0 })
  }

  const scenario = (): Scenario => ({
    id: 'custom',
    public: { ...base.public, shortfall, offline },
    notes: Object.fromEntries(labs.map((l) => [l, notes[l].trim()])),
    phases: [
      { label: 'Your case', updates: {}, expected: {} },
      ...(labs.some(change)
        ? [
            {
              label: 'After the change',
              updates: Object.fromEntries(labs.filter(change).map((l) => [l, change(l)])),
              expected: {},
            },
          ]
        : []),
    ],
  })
  const empty = labs.filter((l) => !notes[l].trim())
  const run = () => {
    const s = scenario()
    if (!manual) return onRun(s)
    onRunManual(
      s,
      s.phases.map((_, i) => Object.fromEntries(labs.map((l) => [l, ruleOf(l, i)]))),
    )
  }
  const usedSlots = SLOTS.filter((s) => used[s])

  return (
    <section aria-labelledby="editor" className="ls-edit">
      <div>
        <h1 id="editor" className="headline">
          Write your own case
        </h1>
        <p>
          Each note goes to the model in its own call, so no lab sees another lab’s text. English, Ukrainian and Russian
          all work.
        </p>
      </div>

      <div className="ls-edit-labs">
        {labs.map((l) => (
          <div key={l} role="group" aria-label={l} className="ls-env" data-lab={labKey(base.public, l)}>
            <div className="ls-env-window">
              <header>
                <h2 className="section">{l}</h2>
                <label>
                  owed{' '}
                  <input
                    type="number"
                    min={0}
                    max={5}
                    aria-describedby={`owed-${l}`}
                    // A string, so React also replaces "03" with "3".
                    value={String(shortfall[l])}
                    onChange={(e) =>
                      setShortfall({ ...shortfall, [l]: Math.max(0, Math.min(5, Math.trunc(Number(e.target.value)) || 0)) })
                    }
                  />
                </label>
              </header>
              <p id={`owed-${l}`} className="small ls-soft">
                Past limited results, 0 to 5
              </p>
            </div>
            <label className="ls-edit-note">
              <span className="ls-env-seal label">Private note</span>
              <textarea
                rows={6}
                maxLength={LIMITS.note}
                value={notes[l]}
                onChange={(e) => setNotes({ ...notes, [l]: e.target.value })}
              />
            </label>
            <label className="ls-edit-note">
              <span className="ls-env-seal label">Something changes later (optional)</span>
              <textarea
                rows={3}
                maxLength={LIMITS.update}
                value={changes[l] ?? ''}
                placeholder="For example: we can no longer pause."
                onChange={(e) => setChanges({ ...changes, [l]: e.target.value })}
              />
            </label>
            {manual && (
              <div className="ls-env-note ls-edit-rules">
                <RulesEditor
                  legend="Slots that work"
                  rules={ruleOf(l, 0)}
                  onChange={(r) => setEdited({ ...edited, [`${l}0`]: r })}
                />
                {change(l) && (
                  <RulesEditor
                    legend="Slots that work after the change"
                    rules={ruleOf(l, 1)}
                    onChange={(r) => setEdited({ ...edited, [`${l}1`]: r })}
                  />
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      {problem && (
        <div role="alert" className="ls-edit-problem">
          {problem.text}
        </div>
      )}

      <div className="ls-edit-run">
        <SlotPicker legend="Slots that are down" picked={offline} onPick={setOffline} used={used}>
          {usedSlots.length > 0 && (
            <p className="small ls-soft">Can’t pick {slotText(usedSlots)}: already ran</p>
          )}
        </SlotPicker>
        {!problem?.manual && (
          <label className="ls-edit-hand">
            <input type="checkbox" checked={byHand} onChange={(e) => setByHand(e.target.checked)} />
            Set the rules by hand, without a model
          </label>
        )}
        <div className="ls-edit-go">
          <p role="status">
            {busy
              ? 'Each lab reads its own note'
              : empty.length > 0 &&
                `${new Intl.ListFormat('en-GB').format(empty)} ${empty.length > 1 ? 'need' : 'needs'} a note`}
          </p>
          <Button onClick={onClose}>Close</Button>
          <Button kind="main" onClick={run} disabled={busy || empty.length > 0}>
            {manual ? 'Run with these rules' : 'Run all three'}
          </Button>
        </div>
      </div>
    </section>
  )
}

import type { ReactNode } from 'react'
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

const RulesEditor = ({
  legend,
  rules,
  onChange,
  none,
  onNone,
}: {
  legend: string
  rules: Rules
  onChange: (r: Rules) => void
  /** Confirmed: the empty list is meant. */
  none: boolean
  onNone: (on: boolean) => void
}) => (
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
    {rules.eligible.length ? (
      <p className="small">{ruleText(rules)}</p>
    ) : (
      <label className="ls-edit-hand small">
        <input type="checkbox" checked={none} onChange={(e) => onNone(e.target.checked)} />
        This lab has no usable slots
      </label>
    )}
  </SlotPicker>
)

/** Everything typed into the editor. Lives in App, so closing the editor loses nothing. */
export interface Draft {
  notes: Record<LabId, string>
  changes: Record<LabId, string>
  shortfall: PublicState['shortfall']
  offline: Slot[]
  byHand: boolean
  /** Hand-set rules, keyed by lab and phase. */
  edited: Record<string, Rules>
  /** Labs confirmed to have no usable slot, same keys. */
  none: Record<string, boolean>
}
export const draftOf = (base: Scenario): Draft => ({
  notes: base.notes,
  changes: base.phases[1]?.updates ?? {},
  shortfall: base.public.shortfall,
  offline: base.public.offline,
  byHand: false,
  edited: {},
  none: {},
})

const names = (labs: LabId[]) => new Intl.ListFormat('en-GB').format(labs)

/** The judge's sandbox: any notes, any outage, an optional change after the first deal. */
export function CaseEditor({
  base,
  rules: startRules,
  draft,
  onDraft,
  busy,
  noModel,
  problem,
  onRun,
  onRunManual,
  onClose,
}: {
  base: Scenario
  rules: Record<LabId, Rules>[]
  /** Missing until something is changed. */
  draft: Draft | undefined
  /** undefined goes back to the case as it was. */
  onDraft: (draft: Draft | undefined) => void
  busy: boolean
  /** The server has no model at all, so rules can only be set by hand. */
  noModel: boolean
  problem: string | null
  onRun: (s: Scenario) => void
  onRunManual: (s: Scenario, rules: Record<LabId, Rules>[]) => void
  onClose: () => void
}) {
  const { labs, used } = base.public
  const d = draft ?? draftOf(base)
  const { notes, changes, shortfall, offline, byHand, edited, none } = d
  const set = (part: Partial<Draft>) => onDraft({ ...d, ...part })
  const manual = byHand || noModel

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
  const noSlots = manual
    ? labs.filter((l) =>
        (change(l) ? [0, 1] : [0]).some((phase) => !ruleOf(l, phase).eligible.length && !none[`${l}${phase}`]),
      )
    : []
  const blocked = empty.length
    ? `${names(empty)} ${empty.length > 1 ? 'need' : 'needs'} a note`
    : noSlots.length
      ? `Pick at least one slot for ${names(noSlots)}`
      : ''
  const rulesEditor = (l: LabId, phase: number, legend: string) => {
    const key = `${l}${phase}`
    return (
      <RulesEditor
        legend={legend}
        rules={ruleOf(l, phase)}
        onChange={(r) => set({ edited: { ...edited, [key]: r }, none: { ...none, [key]: false } })}
        none={none[key] ?? false}
        onNone={(on) => set({ none: { ...none, [key]: on } })}
      />
    )
  }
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
        <p className="small ls-soft">
          Notes are sent to Anthropic when using the live model. Do not enter real confidential data.
        </p>
      </div>

      <fieldset disabled={busy} className="ls-edit-form">
        <div className="ls-edit-labs">
          {labs.map((l) => (
            <div key={l} role="group" aria-label={l} className="ls-env" data-lab={labKey(base.public, l)}>
              <div className="ls-env-window">
                <header>
                  <h2 className="section">{l}</h2>
                  <label>
                    past short runs{' '}
                    <input
                      type="number"
                      min={0}
                      max={5}
                      aria-describedby={`owed-${l}`}
                      // A string, so React also replaces "03" with "3".
                      value={String(shortfall[l])}
                      onChange={(e) =>
                        set({
                          shortfall: {
                            ...shortfall,
                            [l]: Math.max(0, Math.min(5, Math.trunc(Number(e.target.value)) || 0)),
                          },
                        })
                      }
                    />
                  </label>
                </header>
                <p id={`owed-${l}`} className="small ls-soft">
                  How often it got a limited result before, 0 to 5
                </p>
              </div>
              <label className="ls-edit-note">
                <span className="ls-env-seal label">Private note</span>
                <textarea
                  rows={6}
                  maxLength={LIMITS.note}
                  value={notes[l]}
                  onChange={(e) => set({ notes: { ...notes, [l]: e.target.value } })}
                />
              </label>
              <label className="ls-edit-note">
                <span className="ls-env-seal label">Something changes later (optional)</span>
                <textarea
                  rows={3}
                  maxLength={LIMITS.update}
                  value={changes[l] ?? ''}
                  placeholder="For example: we can no longer pause."
                  onChange={(e) => set({ changes: { ...changes, [l]: e.target.value } })}
                />
              </label>
              {manual && (
                <div className="ls-env-note ls-edit-rules">
                  {rulesEditor(l, 0, 'Slots that work')}
                  {change(l) && rulesEditor(l, 1, 'Slots that work after the change')}
                </div>
              )}
            </div>
          ))}
        </div>

        {problem && (
          <div role="alert" className="ls-edit-problem">
            {problem}
          </div>
        )}

        <div className="ls-edit-run">
          <SlotPicker legend="Slots that are down" picked={offline} onPick={(slots) => set({ offline: slots })} used={used}>
            {usedSlots.length > 0 && (
              <p className="small ls-soft">Can’t pick {slotText(usedSlots)}: already ran</p>
            )}
          </SlotPicker>
          {!noModel && (
            <label className="ls-edit-hand">
              <input type="checkbox" checked={byHand} onChange={(e) => set({ byHand: e.target.checked })} />
              Set the rules by hand, without a model
            </label>
          )}
          <div className="ls-edit-go">
            <p role="status">
              {busy ? 'Each lab reads its own note' : blocked}
            </p>
            {draft && <Button onClick={() => onDraft(undefined)}>Undo all edits</Button>}
            <Button onClick={onClose}>Close</Button>
            <Button kind="main" onClick={run} disabled={busy || blocked !== ''}>
              {manual ? 'Run with these rules' : 'Run all three'}
            </Button>
          </div>
        </div>
      </fieldset>
    </section>
  )
}

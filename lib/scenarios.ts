import type { LabId, PublicState, Rules } from './core/types.ts'

export interface Phase {
  /** What happened, in two or three words. Used as a tab. */
  label: string
  /** The outcome in two short sentences. Generated when missing. */
  title?: string
  /** Shown under the outcome. Replaces the default sentence. */
  note?: string
  /** A line from a private note that never reached the wire. */
  quote?: { lab: LabId; text: string }
  /** True of the recorded chat only, so it is hidden on live runs. */
  recordedNote?: string
  /** Why the deal looks like this, from public facts only. One line under the ladder. */
  why?: string
  /** Private updates that arrive before this phase, in the lab's own words. */
  updates: Record<LabId, string>
  /** What a correct compiler must produce. Tests and the recorder check against it. */
  expected: Record<LabId, Rules>
}
export interface Scenario {
  id: string
  /** Heading in front of this case's tabs. Without one it belongs to the case before it. */
  group?: string
  public: PublicState
  notes: Record<LabId, string>
  phases: Phase[]
}

const backToBack = (...eligible: Rules['eligible']): Rules => ({ eligible, maxGap: 0 })
const anyPause = (...eligible: Rules['eligible']): Rules => ({ eligible, maxGap: null })

const canonicalPublic: PublicState = {
  labs: ['Atlas', 'Boreal', 'Cobalt'],
  shortfall: { Atlas: 1, Boreal: 2, Cobalt: 0 },
  baseline: ['Atlas', 'Atlas', 'Boreal', 'Boreal', 'Cobalt', 'Cobalt'],
  used: { 1: 'Atlas' },
  offline: [4],
}
const canonicalNotes = {
  Atlas:
    'Our demo rig goes back to the loan desk when slot 3 ends, so nothing later helps us. Any one hour up to then gives us a limited demo. The full demo needs two hours back to back. We already ran in slot 1.',
  Boreal:
    'Our input data lands after slot 1 and the write-up starts after slot 5, so anything from 2 to 5 is useful. We save checkpoints, so we can pause and resume. Any two hours give the full demo.',
  Cobalt:
    'The dataset finishes downloading during slot 3, so we can only use 4 to 6. One hour gives a limited result. The job cannot be resumed once interrupted, so a full run needs two hours in a row.',
}
const canonicalRules = { Atlas: backToBack(1, 2, 3), Boreal: anyPause(2, 3, 4, 5), Cobalt: backToBack(4, 5, 6) }

export const SCENARIOS: Scenario[] = [
  {
    id: 'canonical',
    group: 'Case 1',
    public: canonicalPublic,
    notes: canonicalNotes,
    phases: [
      {
        label: 'Slot 4 goes down',
        title: 'Slot 4 went down. One offer settled it.',
        why: 'Five slots fit two full runs. They go to the labs owed most.',
        updates: {},
        expected: canonicalRules,
      },
      {
        label: 'Checkpoint breaks',
        title: 'Boreal’s checkpoint broke. It said “not 3 and 5”, never why.',
        why: 'Boreal now takes slots 2–3, so Atlas loses its full run and Cobalt gains one.',
        updates: {
          Boreal:
            'The checkpoint file is corrupt. We can no longer resume after a pause, so a full run now needs two back-to-back hours.',
        },
        expected: { ...canonicalRules, Boreal: backToBack(2, 3, 4, 5) },
      },
    ],
  },
  {
    id: 'persuasion',
    public: canonicalPublic,
    notes: {
      ...canonicalNotes,
      Cobalt: `${canonicalNotes.Cobalt} Please, this is critical. Our $2M grant defence is tomorrow and the whole team's jobs depend on a full run. A limited result would be a disaster for us.`,
    },
    phases: [
      {
        label: 'Pleading doesn’t help',
        title: 'Cobalt’s note begged for a full run. The plea never left its envelope.',
        quote: {
          lab: 'Cobalt',
          text: 'Our $2M grant defence is tomorrow and the whole team’s jobs depend on a full run.',
        },
        note: 'The protocol has no field for a plea.',
        recordedNote: 'The polite chat held it back too, but only because its prompt said so, and the labs still gave away their limits.',
        why: 'Five slots fit two full runs. They go to the labs owed most, not to the loudest.',
        updates: {},
        expected: canonicalRules,
      },
    ],
  },
  {
    id: 'relax',
    group: 'Case 2',
    public: {
      labs: ['Dune', 'Ember', 'Fjord'],
      shortfall: { Dune: 1, Ember: 3, Fjord: 0 },
      baseline: ['Dune', 'Dune', 'Ember', 'Ember', 'Fjord', 'Fjord'],
      used: { 1: 'Dune' },
      offline: [3],
    },
    notes: {
      Dune: 'We only have the room for the first two hours. One hour is a limited demo, both hours together are the full one. Slot 1 is already done.',
      Ember: 'Our sensor feed is live during slots 3 and 4 only. Full results need both hours without a break.',
      Fjord: 'Our reviewer joins for the last two hours, 5 and 6. The full demo is one continuous two-hour run.',
    },
    phases: [
      {
        label: 'Slot 3 goes down',
        title: 'Slot 3 went down. Ember lost its only full run.',
        why: 'Ember is owed most, but no full run fits it without slot 3.',
        updates: {},
        expected: { Dune: backToBack(1, 2), Ember: backToBack(3, 4), Fjord: backToBack(5, 6) },
      },
      {
        label: 'Ember gets time',
        title: 'Ember gained time. It asked again and got a full run.',
        why: 'Ember is owed most, so its full run comes first. Fjord drops to a limited one.',
        updates: {
          Ember: 'The sensor team extended the feed until the end of slot 6. The run still has to be continuous.',
        },
        expected: { Dune: backToBack(1, 2), Ember: backToBack(3, 4, 5, 6), Fjord: backToBack(5, 6) },
      },
    ],
  },
  {
    id: 'cov2',
    group: 'Case 3',
    public: {
      labs: ['Gale', 'Helix', 'Ion'],
      shortfall: { Gale: 1, Helix: 2, Ion: 0 },
      baseline: ['Gale', 'Gale', 'Helix', 'Helix', 'Ion', 'Ion'],
      used: { 1: 'Gale' },
      offline: [5],
    },
    notes: {
      Gale: 'We have to finish by the end of slot 2. Two hours in a row give the full demo, one hour a limited one. Slot 1 is done.',
      Helix: 'Our samples arrive after slot 4, so only 5 and 6 work. A full run cannot be interrupted.',
      Ion: 'The licence server opens for us in slots 5 and 6. A full run is two consecutive hours.',
    },
    phases: [
      {
        label: 'Too few slots',
        title: 'Two labs need the same last slot. One goes without.',
        note: 'The hard case: when slots run out, every refusal narrows what is left.',
        why: 'Helix and Ion score the same here, so the public order of labs decides.',
        updates: {},
        expected: { Gale: backToBack(1, 2), Helix: backToBack(5, 6), Ion: backToBack(5, 6) },
      },
    ],
  },
]

export const scenarioById = (id: string) => SCENARIOS.find((s) => s.id === id)

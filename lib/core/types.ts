export type LabId = string
export type Slot = 1 | 2 | 3 | 4 | 5 | 6
export type Role = 'FULL' | 'LIMITED' | 'NONE'
export type Profile = Record<LabId, Role>
/** Slots per lab, ascending. */
export type Schedule = Record<LabId, Slot[]>

/** Everything all three agents know. */
export interface PublicState {
  labs: LabId[]
  /** Past limited results per lab. */
  shortfall: Record<LabId, number>
  /** Original bookings, index 0 is slot 1. */
  baseline: (LabId | null)[]
  used: Partial<Record<Slot, LabId>>
  offline: Slot[]
}

/** Private to one lab. Never leaves its Agent. */
export interface Rules {
  eligible: Slot[]
  /** Longest pause a full run survives, in slots. 0 = back to back, null = any pause. */
  maxGap: 0 | 1 | 2 | 3 | null
}

/** The whole public vocabulary. There is deliberately no free-text field. */
export type Msg =
  | { type: 'PROPOSE'; agent: LabId; tier: number; schedule: Schedule }
  | { type: 'ACCEPT' | 'REJECT' | 'WITHDRAW'; agent: LabId; slots: Slot[]; role: Role }
  | { type: 'PASS'; agent: LabId; tier: number }
  | { type: 'REVISE'; agent: LabId }

/** [coverage, full results, past shortfalls of the labs getting a full result] */
export type Score = [coverage: number, full: number, shortfall: number]

export interface Agreement {
  tier: number
  schedule: Schedule
  profile: Profile
  score: Score
}

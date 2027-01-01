# The Tacit Protocol

Tacit lets three agents negotiate a 6-slot GPU schedule with no coordinator and no free-text explanations. Every piece of protocol logic lives in [lib/core/protocol.ts](../lib/core/protocol.ts) and [lib/core/tiers.ts](../lib/core/tiers.ts).

---

## 1. Public vs private state

Everything needed to order the search is already public:

- the three lab names and their past shortfall counts (how many limited demos each lab had before today),
- the 6-slot calendar: original bookings, offline slots (like slot 4), and already-used slots (like Atlas's slot 1, which can never be rewritten),
- the fairness order: serve as many labs as possible, then give as many full runs (2 slots) as possible, then maximize the sum of past shortfalls among labs getting full runs.

Everything else stays private inside each `Agent` instance (`#rules`, a private JS class field): which slots work for that lab, and whether it can pause and resume between non-adjacent hours (`maxGap`: `0`, `1`, `2`, `3`, or `null` for any gap).

---

## 2. The six messages

The wire has no `reason` or `comment` field. Only six typed messages exist:

| Message | Who sends it | What it means |
|---|---|---|
| `PROPOSE(tier, schedule)` | Current tier's proposer | "My part of this schedule works for me. Does yours?" |
| `ACCEPT(slots, role)` | Next peer in line | "My slice works for that role." |
| `REJECT(slots, role)` | Next peer in line | "My slice does not work." (No explanation.) |
| `PASS(tier)` | Current tier's proposer | "No unblocked schedule left at this tier works for me." |
| `WITHDRAW(slots, role)` | Any lab after a deal | "My old slice no longer works for me." |
| `REVISE` | Any lab after a deal | "Something new now works for me; revisit better tiers." |

---

## 3. Why there is no coordinator

Every agent runs the same pure function `derive(pub, log)` on the public message log. Because the fairness tiers, candidate schedules, proposer choice, and peer check order are all derived deterministically from `pub` and `log`, all three agents arrive at the exact same state on their own:

1. **Candidate order uses only public info.** Within a tier, schedules are ordered to disturb the original public bookings as little as possible. That is why in Act 1 Boreal proposes `Atlas [1,2], Boreal [3,5], Cobalt [6]` on its very first move: it leaves Atlas untouched and shifts only Boreal's lost slot 4 to 5.
2. **Short-circuit peer checks.** Peers answer one at a time, highest shortfall first. When Atlas rejects `[1,5]` and `[1,6]` in Act 2, the proposal dies immediately. Cobalt is never asked a single question on that tier.
3. **The bus is dumb.** `runBus` only asks each agent `step(pub, log)` and appends the one non-null message. It never reads `#rules` and holds no negotiation logic.

### Example: Act 1 and Act 2 on the wire

- **Act 1 (slot 4 offline):** 3 messages total.
  1. `Boreal: PROPOSE(tier 0, Atlas [1,2], Boreal [3,5], Cobalt [6])`
  2. `Atlas: ACCEPT([1,2], FULL)`
  3. `Cobalt: ACCEPT([6], LIMITED)`
  Done. Cobalt never reveals its window or whether it can pause; Boreal never mentions `[2,3]` or `[2,5]`.
- **Act 2 (Boreal's checkpoint corrupts):** 9 new messages.
  1. `Boreal: WITHDRAW([3,5], FULL)` (never mentions checkpoints)
  2. `Boreal: PROPOSE(tier 0, Atlas [1,5], Boreal [2,3], Cobalt [6])`
  3. `Atlas: REJECT([1,5], FULL)` *(Cobalt skipped)*
  4. `Boreal: PROPOSE(tier 0, Atlas [1,6], Boreal [2,3], Cobalt [5])`
  5. `Atlas: REJECT([1,6], FULL)` *(Cobalt skipped)*
  6. `Boreal: PASS(tier 0)`
  7. `Boreal: PROPOSE(tier 1, Atlas [1], Boreal [2,3], Cobalt [5,6])`
  8. `Atlas: ACCEPT([1], LIMITED)` *(slot 1 already ran)*
  9. `Cobalt: ACCEPT([5,6], FULL)`

Boreal had the failure, yet Boreal keeps a full run, Cobalt moves up to a full run, and Atlas drops to its already-completed slot 1.

---

## 4. Guarantees and edge cases

- **Completeness (same optimum as an omniscient planner):** A slice only enters `nogoods` after its owner rejects or withdraws it. If a valid schedule existed at `tier`, its proposer slice would be valid for the proposer and none of the peer slices would be in `nogoods`, so the proposer would have to propose it before sending `PASS`. Therefore `PASS` proves the tier has no valid solution, and the first accepted schedule is guaranteed to match the omniscient planner.
- **Termination:** Every `REJECT` sets a new bit in `nogoods` that was not set before, strictly shrinking the finite candidate list. Cycles are impossible.
- **Simultaneous changes (`WITHDRAW` + `REVISE`):** When two or three labs change at the same time between epochs, their announcements can land in any order. `derive` tracks two epoch flags, `revised` (worth checking better tiers again) and `dead` (the old agreement broke, so search down to the bottom if needed). If `B` withdraws and `C` revises in the same break, `PASS` can never accidentally restore `B`'s broken deal.
- **Invalid and self-contradictory messages:** `derive` checks turn order, tier, candidate validity, and whether at least one rule set in the 320-rule family still fits everything that lab has said since its last change. Bad or contradictory messages are marked `null` in `claims` and ignored by all agents.
- **Independent verification:** `test/fuzz*.test.ts` runs **2,400 random sessions x 5 states (12,000 states)**, including simultaneous multi-lab changes, against an independent brute-force oracle in [test/core.test.ts](../test/core.test.ts) that shares no code with `tiers` or `valid`. Zero mismatches, zero double bookings, zero rewritten `used` slots.

---

## 5. How we count "extra private facts"

This lives in [lib/core/observer.ts](../lib/core/observer.ts) and [lib/core/facts.ts](../lib/core/facts.ts).

1. **The 35 open questions:** Across 3 labs and 6 slots there are 21 slot/pair cells per lab (63 total). Cells using an offline slot or another lab's already-used slot are publicly impossible (`closed`), not secrets. In the canonical calendar, 35 open yes/no questions remain.
2. **Worst-case observer (`observe`):** The observer knows the protocol, the 320-rule family (64 slot subsets x 5 pause settings), and the full log. It tracks every rule shape still consistent with what each lab said *and* what it did not say (skipping an earlier candidate reveals that candidate did not work for the proposer; staying silent across a phase change means the old slice still works).
3. **Exact lower bound (`impliedByOutcomes`):** Any protocol that always outputs an optimal schedule automatically reveals two things: (a) the assigned slices work for their labs, and (b) no combination of valid rules could have satisfied a strictly fairer tier. `impliedByOutcomes` enumerates all compatible rule triples (bit-packed 32 at a time, running in ~10 ms cached) to find every fact the final deal itself forces into the open.
4. **Extra facts = what the observer learned minus what the deal itself forced out.** That is why Act 1 scores **0** extra facts (all 7 known facts are visible right in the final schedule), Act 2 scores **1**, and the tight `Too few slots` case scores **9** (compared to 16 for Open offers).

# Design Decisions & Honest Limits

The HackOrbit rules ask teams to explain how they got to their approach, not just show the final output. Here are the calls we made, the dead ends we dropped, and the things our own tests broke before we fixed them.

---

## 1. Ideas we dropped on purpose

### Dropping the 4th "coordinator" agent
Our earliest sketch had a central facilitator asking the three labs yes/no questions one by one. That works mathematically, and it is easy to code, but it misses the point of a multi-agent negotiation: there is suddenly a fourth party driving the whole room.

Once we noticed that the fairness rule, past shortfalls, and calendar are already public, the coordinator disappeared. Every agent runs the same pure `derive(pub, log)` on the shared log and reaches the same view of whose turn it is.

### Why "just hide the reasons" was not enough
The brief mentions rejecting schedules without quoting confidential reasons. The obvious implementation is to strip prose and exchange lists of every valid slot and pair. We built that as **Open offers** and immediately saw the catch: hiding the text hides the *story*, yet reveals **100% of every lab's usable slots and pause rules** (28 extra facts in Act 1, 20 in Act 2). Searching one offer at a time from the top of the fairness ladder was the real step up.

### Refusing to rig the chat baseline
When we first recorded **Plain chat** on *Cobalt's note pleads*, we half expected Cobalt to talk the others into giving it a full run, or Boreal to blurt out *"our checkpoint is corrupt"*. Neither happened. Because we gave the chat agents a fair, sensible prompt (follow the public rule, keep reasons private), they agreed on the fairest schedule in **40 out of 40** recorded runs and leaked zero reasons.

We could have weakened the chat prompt to get dramatic red failure badges. We chose not to. Leaving the baseline honest led to a cleaner, harder-to-dismiss result: **even a well-behaved chat that follows the rule and hides every reason still spills 16 extra facts about its windows and pausing.** Where we saw our own copy overclaiming (*"Cobalt pleaded for a full run"* when the plea never left its envelope), we rewrote the headlines to match what the logs actually show.

### Fixing our own disclosure ruler (`7 -> 1`, `24 -> 9`)
Our first version of `impliedByOutcomes` only marked a lab's assigned slots as "implied by the deal". When we audited the math, we realized that undersold how much an optimal deal already tells an outsider: if the fairness rule is public, seeing `Atlas [1], Boreal [2,3], Cobalt [5,6]` in Act 2 *already proves* that `Atlas [1,5]` could not be a full run (otherwise a fairer tier would have won).

Switching to an exact enumeration of compatible rule triples dropped Tacit's true extra disclosure in Act 2 from **7 down to 1**, and in `Too few slots` from **24 down to 9**, while keeping every calculation under ~11 ms.

---

## 2. Real bugs our stress tests and audits caught

- **Simultaneous `WITHDRAW` + `REVISE`:** Early `derive` assumed only one lab changed at a time. When we fuzzed two labs announcing changes in the same break (`B` withdraws while `C` revises), `REVISE` capped the search at the old tier and `PASS` restored the schedule `B` had just withdrawn (broken in ~11% of simultaneous cases). Adding explicit `revised` and `dead` epoch flags dropped that to **0 errors**.
- **Stale facts in `observe` after silent changes:** If a lab's rules changed without needing a message, the observer kept old facts around as if they still held, and `REVISE` cleared `facts` without clearing `stated`. Extending the fuzzer to check `observe` after *every* phase change exposed and closed both bugs.
- **Negations in the offline fallback parser:** Early regexes read *"Slots 1-3 do not work for us; only 5 and 6"* as `[1,2,3,5,6]`. We rewrote `lib/fallback-parser.ts` to bail out (`null`) whenever slot negations or ambiguous updates show up, so a human confirms the slots instead of trusting a wrong guess.
- **Timeout mismatch and phantom spend on `Stop`:** Route `maxDuration` was 60 s while `askJson` allowed 2 x 90 s and ignored `req.signal`. Aligning to `2 x 25 s` and threading `req.signal` via `AsyncLocalStorage` made **Stop** abort the provider call in milliseconds.
- **README drift:** We added [test/readme.test.ts](../test/readme.test.ts) so `npm test` itself fails if the numbers in `README.md` ever diverge from the engine or the recorded fixtures.

---

## 3. Honest limits

- **Browser simulation, not cryptography:** All three notes live in one browser tab so a judge can click *Open envelopes* and verify everything. Separation is enforced by module and API boundaries, and live runs send notes to Anthropic's API.
- **Honest-but-curious labs:** Pleading has zero effect because there is no text field, and mid-log self-contradictions are rejected by `derive`. Still, a lab that lies consistently from its very first turn cannot be caught without an external verifier.
- **Guarantees sit downstream of the compiler:** If the LLM misreads a handwritten note, Tacit will find the fairest schedule for the misread rules. That is why *Open envelopes* shows both the raw note and the model's explanation, and why unsupported constraints trigger a visible banner.
- **Worst-case counts depend on the rule family:** The observer assumes each lab's private rules belong to our 320-set family (slot subset + max pause). A richer or narrower family would shift what can be deduced from silence.
- **Ordered broadcast for real deployments:** Simultaneous changes work in any arrival order, provided every agent sees the same final order before proposing again. A production multi-host setup would need an ordered log/broadcast channel.
- **Exact ties:** When two schedules share the exact same `(coverage, full runs, shortfall sum)`, Tacit breaks the tie by the public order of labs, because the problem statement defines no fourth rule.

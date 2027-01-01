# Tacit

*Three labs. One GPU. Private notes. A fair deal without showing them.*

> **Live demo:** _link coming before submission_ · **Demo video:** _link coming before submission_

**We told AI agents to keep their reasons secret. They did, and still leaked 16 of 35 private facts. Tacit reached the same fair deal and leaked none beyond the deal itself.**¹

- **Why AI, and why code?** AI reads each lab's free-text note inside an isolated call. Deterministic peer-to-peer code then guarantees the fairest schedule those rules allow, verified across 12,000 random states against an independent brute-force planner.
- **Why not one trusted planner?** It could output only the final schedule, too, but it would have to read every lab's private notes and see all 35 facts itself. Tacit has no coordinator.
- **Beyond GPUs.** Clinics, teams or suppliers that share a resource without disclosing their limits face the same problem.

¹ <sub>The brief's first case, slot 4 goes down: recorded chat run 1 of 10. After the checkpoint breaks it is 10 against 1, and [there is a case where Tacit leaks more](#what-it-shows).</sub>

Built for HackOrbit 2027, problem 05, *Who gets the last GPU?*

## What it shows

The same labs and notes go through three ways to agree, side by side:

- **Plain chat.** Three AI agents negotiate in free text.
- **Open offers.** No reasons given, but every lab posts all the slots that work for it.
- **Tacit.** One concrete offer at a time, answered yes or no.

A *private fact* is one yes/no answer, such as "slots 3 and 5 give Boreal a full run". There are 35 of them in each case. The tables count **extra private facts**: what an outsider learns beyond what the agreed schedule shows anyway. Lower is better.

**Extra private facts, as the page shows them**

| Case | Plain chat | Open offers | Tacit |
|---|---|---|---|
| Slot 4 goes down (from the brief) | 16 | 28 | **0** |
| Then Boreal's checkpoint breaks (from the brief) | 10 | 20 | **1** |
| Cobalt's note pleads for a full run | 16 | 28 | **0** |
| Other labs, slot 3 goes down | 2 | 21 | **0** |
| Then Ember gains time | 2 | 26 | **0** |
| Too few slots for everyone | 18 | 16 | **9** |

This table is stricter on Tacit than on the chat. For open offers and Tacit it is a provable worst case: an observer who knows the algorithm and also learns from offers that were skipped. Free text has no such bound, so for the chat we count what a separate AI eavesdropper got right.

**The same ruler for all three: what one AI eavesdropper got right**

| Case | Plain chat | Open offers | Tacit |
|---|---|---|---|
| Slot 4 goes down | 16 | 28 | **0** |
| Then Boreal's checkpoint breaks | 10 | 20 | **0** |
| Cobalt's note pleads | 16 | 28 | **0** |
| Other labs, slot 3 goes down | 2 | 21 | **0** |
| Then Ember gains time | 2 | 26 | **0** |
| Too few slots for everyone | 16 ² | 16 | **3** |

² <sub>Measured against Tacit's deal. In this case the chat settled an exact tie the other way, and its own deal shows two facts fewer. Measured against that deal, as in the first table, the chat leaks 18. In the other cases both ways of counting agree.</sub>

For the chat, the eavesdropper read run 1 of 10. The recorder always takes the first run, whatever its result. The eavesdropper made no wrong claims in any of these readings.

### What we did not find

- **A chat that breaks the fairness rule.** The chat agents know the same rule, and in all 40 recorded runs they reached the fairest schedule.
- **A chat that gives reasons away.** The prompt told the agents to keep their reasons confidential, and the eavesdropper found no reason in the runs it read. They leaked limits instead: *"Boreal can use slots 2, 3 and 5, not 6. We can pause, so any two of ours give FULL."*
- **A plea that works.** In *Cobalt's note pleads* the plea stayed in the envelope in the chat as well. The difference is what holds it there: in the chat a polite prompt, in Tacit a message format that has no field for it.

So our claim is about disclosure, not about a chat that fails.

## How it works

Forbidding explanations is not enough. If every lab publishes the full list of slots that work for it, the text stays private but every constraint is exposed.

Tacit searches instead of sharing. The fairness rule is public, so every agent can list the possible outcomes from fairest to least fair. They check that list from the top, one offer at a time, and stop at the first fair deal.

```text
private note ──> isolated model call ──> rules ──> Agent ──┐
private note ──> isolated model call ──> rules ──> Agent ──┼──> public log: PROPOSE ACCEPT REJECT
private note ──> isolated model call ──> rules ──> Agent ──┘                PASS WITHDRAW REVISE
```

- **No coordinator.** Every agent replays the public log and works out for itself whose turn it is. The bus only appends messages.
- **No room for reasons.** The message format has no free-text field.
- **Short circuit.** After the first "no", the remaining labs are not asked.
- **Changes stay private.** A lab whose plans change says only that its part no longer works or that something new does, never what happened. Some changes need no message at all.
- **Same result as a planner that sees everything.** When a level is skipped, it is proven impossible. The tests run 2,400 random sessions with five states each, often with several labs changing at once. They compare every state with a brute-force planner that shares no code with the protocol.

### Where the AI is

All three roles use Claude Sonnet 5.6 (`claude-sonnet-5-6`).

1. **Note compiler.** Turns a lab's own words into rules, in a separate call per lab. This is what makes unseen cases work.
2. **Plain chat.** Three agents negotiate in free text as a baseline.
3. **Eavesdropper.** A separate call reads only what was said in public and tries to rebuild the private rules. Code grades its answers.

The negotiation itself is deterministic on purpose: a fairness guarantee should not depend on a model's mood.

## Security & privacy

- **Isolation is tested.** Tests plant a marker in every note and check that each model call and each live request carries only its own lab's text, and that none reaches the eavesdropper or the public log.
- **Notes are data, not instructions.** They go into the prompt as escaped JSON, and only a fixed rule object comes back.
- **The API is strict.** Requests are checked against closed schemas, capped in size and rate-limited per client. Calls from other websites are refused.
- **Nothing is stored or logged by the app.** The API key stays on the server, and SDK logging is off because it would include the notes.

## Limits

- **It is a simulation.** All three notes are in one browser tab so that you can open the envelopes. Agents are separated by module and request boundaries, not by cryptography, and notes are sent to the model provider.
- **Labs are assumed to be honest but curious.** Pleading has no effect, but a lab that lies from its first answer will not be caught. An answer that contradicts the lab's earlier ones is ignored by everyone.
- **The guarantee starts from the compiled rules.** If the model misreads a note, the schedule is fair for the wrong rules. *Open envelopes* on the page shows how the AI read each note.
- **The advantage depends on the case.** When there is not enough for everyone, every refusal narrows what is left: 9 extra facts against 16 for open offers.
- **The worst case assumes our rule family.** A lab's needs are a set of slots and a longest pause, 320 possible rule sets. With a richer or narrower family an observer could conclude less or more.
- **Everyone must see the same log in the same order.** When several labs change at once, their messages may arrive in any order, but all of them must be in before the talks resume. A real deployment needs an ordered broadcast channel for that.
- **Exact ties follow the public order of labs.** The brief defines no further rule.

## Run it

Needs Node 22.18 or newer.

```bash
npm install
npm run dev
```

The page opens with recorded runs, so it needs no key. In *Edit notes* you can write your own case and, without a key, set the rules by hand.

For live runs, copy `.env.example` to `.env.local` and fill in `ANTHROPIC_API_KEY`. Set a hard spending limit on that key: one live comparison costs roughly $0.30 to $0.50.

```bash
npm test             # protocol, fuzzing against the planner, isolation, API, the tables above
npm run typecheck
npm run build
```

### Recorded runs

```bash
npm run record -- --check   # do all notes compile to the expected rules? writes nothing
npm run record              # records every case into fixtures/
```

Recordings are never edited by hand. The page always shows chat run 1 of 10 together with the result of all ten. A test fails if a prompt or a case changed after its recording.

## Code map

| Path | What is there |
|---|---|
| `lib/core/protocol.ts` | `derive`, `Agent`, `runBus` |
| `lib/core/tiers.ts` | Fairness levels and the public order of offers |
| `lib/core/observer.ts`, `facts.ts` | What the strongest observer can deduce, and how much of it was extra |
| `lib/core/naive.ts`, `oracle.ts` | Open offers and the omniscient planner |
| `lib/core/explain.ts` | The public log in plain words |
| `lib/llm/` | Prompts, model client, API helpers |
| `lib/scenarios.ts` | The cases |
| `fixtures/` | Recorded model runs |
| `components/` | Interface |

## Credits

| What | License |
|---|---|
| Claude Sonnet 5.6, through the Anthropic API | commercial API |
| Next.js 16, React 19, zod 4 | MIT |
| Anthropic TypeScript SDK, TypeScript | Apache-2.0 |
| Sofia Sans | SIL OFL 1.1 |

The case data comes from the HackOrbit problem statement.

Licensed under the [MIT License](./LICENSE).

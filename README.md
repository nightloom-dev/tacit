# LeastSaid

Three AI agents share one GPU, each knows only its own lab's notes, and they still find the fairest schedule. No coordinator, no reasons given, and as little said as possible.

Built for HackOrbit 2027, problem 05, *Who gets the last GPU?*

## The idea

Forbidding agents to explain themselves is not enough. If every lab publishes the full list of slots that work for it, the text stays private but every constraint is exposed.

LeastSaid searches instead of sharing. The lab's fairness rule is public, so all agents can list the possible outcomes from fairest to least fair. They check that list from the top, one concrete offer at a time. Each agent answers only yes or no about its own slots, and the search stops at the first offer everyone accepts.

```text
private note ──> isolated model call ──> rules ──> Agent ──┐
private note ──> isolated model call ──> rules ──> Agent ──┼──> public log: PROPOSE ACCEPT REJECT
private note ──> isolated model call ──> rules ──> Agent ──┘                PASS WITHDRAW REVISE
```

- **No coordinator.** Every agent replays the public log and works out for itself whose turn it is. The bus only appends messages.
- **No room for reasons.** The message format has no free-text field.
- **Short circuit.** After the first "no", the remaining labs are not asked.
- **Same result as a planner that sees everything.** When an offer level is skipped, it is proven impossible. The tests compare every result with an omniscient planner on thousands of random cases, including chains of private changes.

## What it shows

The same labs and notes go through three ways to agree, side by side. The number is *extra facts let out*: what an outsider knows beyond the agreed schedule itself.

| Case | Plain chat | Open offers | LeastSaid |
|---|---|---|---|
| Slot 4 goes down (from the brief) | 16 | 28 | **0** |
| Then Boreal's checkpoint breaks (from the brief) | 16 | 26 | **7** |
| Cobalt pleads for a full run | 16 | 28 | **0** |
| Other labs, slot 3 goes down | 9 | 28 | **7** |
| Then one lab gains time | 2 | 26 | **0** |
| Too few slots for everyone | 31 | 31 | **24** |

A fact is one yes/no answer, such as "slots 3 and 5 give Boreal a full run". There are 35 of them in each case.

The columns are measured differently, and the difference favours the chat. For open offers and LeastSaid the count is a provable worst case: it assumes an observer who knows the algorithm and also learns from offers that were skipped. Free text has no such bound, so for the chat we count what a separate AI model got right after reading one recorded run.

What we did **not** find: a chat that breaks the fairness rule. The chat agents know the same rule and are told to keep their notes confidential, and in all 40 recorded runs they reached the fairest schedule, even when Cobalt pleaded. They just told an eavesdropper far more on the way, and nothing but the model's good behaviour guaranteed the result.

## Where the AI is

All three roles use Claude Sonnet 5.6.

1. **Note compiler.** Turns a lab's own words into rules, in a separate call per lab. This is what makes unseen cases work.
2. **Plain chat.** Three agents negotiate in free text as a baseline.
3. **Eavesdropper.** A separate call reads only what was said in public and tries to rebuild the private rules. Code grades its answers.

The negotiation itself is deterministic on purpose: a fairness guarantee should not depend on a model's mood.

## Limits

- It is a simulation. All three notes are in one browser tab so that you can open the envelopes. Agents are separated by module and request boundaries, not by cryptography, and notes are sent to the model provider.
- Labs are assumed to be honest but curious. Pleading has no effect, but a lab that lies about its slots will not be caught.
- The advantage depends on the case. When there is not enough for everyone, the search reveals almost as much as open offers: 24 against 31.
- When two outcomes tie on all three fairness criteria, the order of the labs decides. The brief defines no further rule.

## Run it

Needs Node 22.18 or newer.

```bash
npm install
npm run dev
```

The page opens with recorded runs, so it needs no key. In *Edit notes* you can write your own case and, without a key, set the rules by hand.

For live runs, copy `.env.example` to `.env.local` and fill in `ANTHROPIC_API_KEY`. Set a hard spending limit on that key: one live comparison costs roughly $0.30 to $0.50.

```bash
npm test             # protocol, fuzzing against the planner, isolation, API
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

Next.js, React and zod (MIT), the Anthropic TypeScript SDK and TypeScript (Apache-2.0), Sofia Sans (SIL OFL 1.1). The case data comes from the HackOrbit problem statement.

Licensed under the [MIT License](./LICENSE).

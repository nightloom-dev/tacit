# Tacit

*Three labs. One GPU. Private notes. A fair deal without showing them.*

> **Live demo:** https://tacit-gpu.vercel.app · **Demo video:** https://youtu.be/30sj_zFEdFE

![The GPU drawn as a graphics card with six slots, during the checkpoint failure: Atlas says no to Boreal’s offer, so Cobalt is never asked](docs/img/hero-act2.png)

We told three AI agents to keep their reasons confidential while sharing a single GPU. They listened, kept every reason secret, and still gave away **16 of 35** private facts about their schedules. **Tacit** reached the exact same fair deal while giving away **0** extra facts beyond the schedule itself.¹

- **AI reads the notes; code guards the fairness.** Each lab describes its schedule in plain words (English, Russian, or Ukrainian). An isolated model call turns one lab's note into rules. From there, a small peer-to-peer protocol finds the fairest schedule, checked across **12,000 random states** against an independent brute-force planner.
- **No coordinator in the middle.** A central scheduler could also publish only the final timetable, sure, but it would have to read everyone's private notes and see all 35 facts itself. In Tacit, nobody holds all three notes.
- **Not just for GPUs.** Any group of clinics, suppliers, or research teams splitting a tight resource without exposing their internal constraints runs into the same problem.

¹ <sub>From the brief's opening incident (slot 4 offline), chat run 1 of 10. Once Boreal's checkpoint breaks it is 10 vs 1, and in the last scenario [slots get tight enough that every refusal leaks something](#what-it-shows).</sub>

Built for HackOrbit 2027, Problem 05 (*Who gets the last GPU?*).

---

## What it shows

Every scenario runs the exact same labs and notes through three approaches side by side:

1. **Plain chat:** three AI agents talk it out in free text.
2. **Open offers:** no reasons allowed, so each lab posts every slot and pair that works for it.
3. **Tacit:** one concrete offer at a time, answered yes or no, stopping at the first fair deal.

A *private fact* is a single yes/no question like *"do slots 3 and 5 give Boreal a full run?"* Each case has 35 of them. The tables below count **extra private facts**: what an outsider learns *beyond* what the final schedule reveals on its own. Lower is better.

**Extra private facts (as shown on the page)**

| Case | Plain chat | Open offers | Tacit |
|---|---|---|---|
| Slot 4 goes down (from the brief) | 16 | 28 | **0** |
| Then Boreal's checkpoint breaks (from the brief) | 10 | 20 | **1** |
| Cobalt's note pleads for a full run | 16 | 28 | **0** |
| Other labs, slot 3 goes down | 2 | 21 | **0** |
| Then Ember gains time | 2 | 26 | **0** |
| Too few slots for everyone | 18 | 16 | **9** |

This first table is actually tougher on Tacit than on the chat. For Open offers and Tacit, our code computes a provable worst case: an eavesdropper who knows the whole algorithm and even reads silence (every offer a proposer chose to skip). Free text has no closed-form bound, so for the chat we count what a separate AI eavesdropper got right.

To check all three on **the exact same ruler**, we also ran that same AI eavesdropper on all three public logs:

**Same ruler for all three: what one AI eavesdropper got right**

| Case | Plain chat | Open offers | Tacit |
|---|---|---|---|
| Slot 4 goes down | 16 | 28 | **0** |
| Then Boreal's checkpoint breaks | 10 | 20 | **0** |
| Cobalt's note pleads | 16 | 28 | **0** |
| Other labs, slot 3 goes down | 2 | 21 | **0** |
| Then Ember gains time | 2 | 26 | **0** |
| Too few slots for everyone | 16 ² | 16 | **3** |

² <sub>Measured against Tacit's schedule. In this tie, the chat picked the other equally fair split, whose deal reveals two fewer facts on its own (so measured against the chat's own deal, as in Table 1, it leaks 18). Everywhere else both ways agree.</sub>

The eavesdropper read chat run 1 of 10 (always the first run, never cherry-picked) and made zero wrong claims across all 18 reports.

![Three-column comparison showing leaked facts, the slot grid, the agreed deal, and highlighted chat leaks](docs/img/compare-grid.png)

### What we did not find

We tried not to rig the baseline, so a few things stayed honest even when a broken chat would have made a louder demo:

- **The chat followed the fairness rule.** Across all 40 recorded runs, the three chat agents reached a fairest-possible schedule every time.
- **The chat kept reasons quiet.** Because the prompt told agents not to explain themselves, the eavesdropper found zero leaked reasons. Instead, they gave away their constraints in plain sight: *"Boreal can use slots 2, 3 and 5, not 6. We can pause, so any two of ours give FULL."*
- **Cobalt's plea stayed inside its envelope in chat too.** The difference is *what* keeps it there: in chat it is a polite system prompt; in Tacit the wire format has no text field at all.

So the claim here is simple and verifiable: telling agents not to explain themselves is not enough to keep their constraints private.

---

## How it works

```text
private note ──> isolated model call ──> rules ──> Agent ──┐
private note ──> isolated model call ──> rules ──> Agent ──┼──> public log: PROPOSE ACCEPT REJECT
private note ──> isolated model call ──> rules ──> Agent ──┘                PASS WITHDRAW REVISE
```

Because the lab's fairness rule and past shortfalls are public, all three agents independently build the same ordered list of fairness tiers, from best to worst. At each tier, one deterministic proposer puts forward a single concrete schedule that works for itself. The other two check only their own slice, one at a time. The moment someone says no, the remaining lab is not even asked. When a tier runs out of options, `PASS` proves that tier cannot work, and everyone steps down together.

Click **Open envelopes** on the page (in light or dark mode) to inspect the raw notes and how the model read each one:

![Dark theme with opened envelopes showing each lab's private note and the AI compiler's reading](docs/img/dark-envelopes.png)

### Deeper docs

- [docs/PROTOCOL.md](docs/PROTOCOL.md): the 6-message wire, `derive(pub, log)`, simultaneous changes, and how we compute exact worst-case exposure.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): agent isolation, the three AI roles, API hardening, offline fallback, and code map.
- [docs/DECISIONS.md](docs/DECISIONS.md): what we tried, what we threw out, the bugs our stress tests caught, and honest limits.

---

## Run it

Requires Node 22.18 or newer.

```bash
npm install
npm run dev
```

The page boots on pre-recorded, hash-checked runs, so it works straight away with no API key. In **Edit notes** you can write your own scenario and, without a key, confirm or tweak the rules by hand.

To run live model calls, copy `.env.example` to `.env.local` and set `ANTHROPIC_API_KEY` (put a hard cap on the key: one full live comparison runs about $0.30 to $0.50).

```bash
npm test             # 48 tests: protocol, 12,000-state fuzzing, isolation, API, and the tables above
npm run typecheck
npm run build
```

To re-check note compilation or re-record fixtures from scratch:

```bash
npm run record -- --check   # checks compilation against expected rules; writes nothing
npm run record              # regenerates fixtures/
```

---

## Credits & license

| Dependency / resource | License |
|---|---|
| Claude Sonnet 5.6 (`claude-sonnet-5-6`) via Anthropic API | Commercial API |
| Next.js 16, React 19, Zod 4 | MIT |
| Anthropic TypeScript SDK, TypeScript | Apache-2.0 |
| Mona Sans | SIL OFL 1.1 |
| Pictures of the card, fans, cables and envelopes | Our own renders, MIT |

Scenario premise and base numbers come from the HackOrbit 2027 Problem 05 brief. Licensed under the [MIT License](./LICENSE).

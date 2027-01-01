# Architecture, AI Isolation & Safety

Tacit is a single Next.js 16 (TypeScript) app. The negotiation engine, worst-case observer, and tests are plain TypeScript modules with no LLM imports. AI sits only at the boundary where human text needs to be read or compared.

---

## 1. Three AI roles (all Claude Sonnet 5.6)

| Role | Route / file | Input | Output |
|---|---|---|---|
| **Note compiler** | `POST /api/compile` ([lib/llm/tasks.ts](../lib/llm/tasks.ts)) | One lab's note + its own updates + public calendar | Strict JSON `{ eligible, maxGap, explanation, unsupported }` |
| **Plain chat baseline** | `POST /api/chat-turn` | One lab's note + public calendar + chat transcript so far | `{ message, vote }` (max 4 rounds) |
| **Independent eavesdropper** | `POST /api/audit` | Public calendar + **one** public wire (`chat`, `naive`, or `leastsaid`) | Per-lab guessed slots, pausing, reasons, and exact verbatim quotes |

The actual Tacit negotiation never calls a model. Once each lab's note has been turned into `{ eligible, maxGap }`, the deterministic P2P protocol takes over so fairness cannot drift with temperature or wording.

### How isolation is enforced and tested

- Inside the engine, each lab is an `Agent` whose rules live in a private `#rules` field ([lib/core/protocol.ts](../lib/core/protocol.ts)).
- In live runs ([lib/live.ts](../lib/live.ts)), each lab is compiled in its own `POST /api/compile` request carrying only its own note and updates.
- Every prompt wraps untrusted user notes as escaped JSON data, and every response is parsed twice: once against the provider JSON schema and again against strict Zod schemas in [lib/contract.ts](../lib/contract.ts).
- [test/isolation.test.ts](../test/isolation.test.ts) plants unique canary strings in all three notes and asserts that no lab's canary ever enters another lab's compile call, another lab's chat turn, the eavesdropper prompt, the live browser request body, or the protocol log.
- Eavesdropper leak quotes are verified in code to be exact substrings of a real chat message, and all guessed slot/pause answers are graded programmatically ([lib/core/grade.ts](../lib/core/grade.ts)).

---

## 2. Surviving after hackathon credits expire

Hackathon API keys often expire right after the deadline, when judges actually open the Live URL. Tacit is built around three fallback layers:

1. **Static recorded runs (`fixtures/*.json`):** The landing page is statically built (`force-static` in [app/page.tsx](../app/page.tsx)) and ships real recorded runs for all four scenarios (10 chat runs per scenario, plus compiled rules and eavesdropper reports). Each fixture stores a SHA-256 `inputHash` ([lib/llm/hash.ts](../lib/llm/hash.ts)) covering the public state, notes, updates, expected rules, prompts, and structured wires. `npm test` fails if any prompt or case drifts out of sync with the recordings.
2. **Live model mode:** Clicking **Run live** or writing your own case in **Edit notes** calls the server routes using `ANTHROPIC_API_KEY`. If a run fails or is stopped mid-way, the UI keeps any already-completed phase and offers a one-click **Back to recorded run** button so a bad request never blanks out the page.
3. **Offline manual editor + fallback parser ([lib/fallback-parser.ts](../lib/fallback-parser.ts)):** When no API key is configured (or the provider returns 502/429), the editor lets a judge set or adjust rules directly. `guessRules` handles common slot ranges, lists, and pause phrases in English, Russian, and Ukrainian, and intentionally returns `null` on negations or ambiguous phrasing rather than making a confident wrong guess.

---

## 3. API hardening

Because `/api/*` sits behind a public Live URL with a real API key on the server, every route goes through one wrapper ([lib/llm/http.ts](../lib/llm/http.ts)) and client ([lib/llm/client.ts](../lib/llm/client.ts)):

- **Origin and content checks:** Refuses `Sec-Fetch-Site: cross-site` (`403`) and non-`application/json` requests (`415`) so another site cannot quietly burn our API budget via a visitor's browser.
- **Closed schemas & caps:** Request bodies are capped at 128 KB (counted on real streamed bytes, not `Content-Length`). `schedule` maps allow at most 3 keys, and every lab name in `self.lab`, `baseline`, `used`, `transcript`, `offers`, and `log` must belong to `public.labs`.
- **Rate limiting:** 90 requests per 10-minute window per IP (about two full live comparisons). As noted in the code, serverless instances do not share memory, so the real spending cap is also set directly on the provider key.
- **Aligned timeouts & real cancellation:** Each route has `maxDuration = 60` s, and `askJson` allows at most 2 attempts of 25 s (plus a 1 s pause on `429`), fitting comfortably under 60 s. `req.signal` flows down into the Anthropic SDK via `AsyncLocalStorage` and `AbortSignal.any`, so hitting **Stop** aborts the in-flight provider call right away with no retry. Non-retryable `4xx` errors (`400`, `401`, `403`) fail immediately.
- **No leaked internals:** SDK logging is turned off (it would log private notes), `503` returns a generic message without naming environment variables, and [next.config.ts](../next.config.ts) disables `X-Powered-By` and sets `nosniff`, `Referrer-Policy`, `X-Frame-Options: DENY`, and `frame-ancestors 'none'`.

---

## 4. Code map

| Path | Responsibility |
|---|---|
| `lib/core/protocol.ts` | `derive`, `Agent` (`#rules`), `runBus`, message validation |
| `lib/core/tiers.ts` | Fairness ordering and minimum-disruption candidate order |
| `lib/core/observer.ts`, `facts.ts` | Worst-case observer, exact `impliedByOutcomes`, extra-fact counts |
| `lib/core/oracle.ts`, `naive.ts`, `grade.ts` | Omniscient planner, Open offers baseline, eavesdropper grader |
| `lib/core/session.ts`, `explain.ts` | Multi-phase runner and plain-English log captions |
| `lib/llm/` | Prompts, Anthropic client, HTTP route wrapper, fixture `inputHash` |
| `lib/fallback-parser.ts`, `lib/live.ts` | Offline EN/RU/UK parser and browser live-run orchestration |
| `lib/contract.ts`, `lib/scenarios.ts` | Shared Zod schemas and built-in cases |
| `app/api/` | `/api/compile`, `/api/chat-turn`, `/api/audit` |
| `components/` | The page: GPU drawn as a graphics card, message slider, lab trays, 3-column compare, note editor |
| `public/board/` | Our own renders of the card and its parts |
| `fixtures/` | Hash-checked recorded runs (`canonical`, `persuasion`, `relax`, `cov2`) |
| `test/` | 48 unit, fuzz, isolation, API, and README-sync tests |

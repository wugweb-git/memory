# Twin audit: src/lib/twin, src/lib/simulation, src/lib/brain (10-DR3)

Audited 2026-12-07 on branch `claude/persona-twin-825d19`, cut from `main` 401c84a.
**Nothing is deleted by this audit.** The owner rules on each file. Verdicts below are
recommendations.

Method: each file read in full; grep over `src`, `test`, `scripts`, `api` for any import
or call (none outside the nine files); `git log
--follow` for the history of each file; each input checked against `prisma/postgres/schema.prisma`
and the code that writes it.

## Summary

| File | Lines | Used by | Verdict |
| --- | --- | --- | --- |
| `twin/forecast.ts` | 27 → rewritten | **now wired** (`/api/persona/forecast`, `/persona`) | **Keep and wire** (done in this branch, DR2) |
| `twin/drift.ts` | 29 | nothing | **Delete** (duplicate of `persona/drift.ts`, which is wired) |
| `twin/simulation.ts` | 38 | nothing | **Delete** (invented weights; inputs not produced) |
| `twin/scenarios.ts` | 14 | nothing | **Delete** (canned sentences; no real computation) |
| `simulation/continuity.ts` | 4 | nothing | **Delete** (inputs "open loops" and "active threads" do not exist) |
| `brain/continuity.ts` | 3 | nothing | **Delete** (needs a `resolved` flag; none in schema) |
| `brain/reinforcement.ts` | 3 | nothing | **Delete** (needs `accessCount` and `outcomeScore`; none in schema) |
| `brain/resurfacing.ts` | 6 | nothing | **Delete** (needs `lastSeenAt` and `importance`; none in schema) |
| `brain/temporal.ts` | 4 | nothing | **Delete** (no caller; the L2.5 graph has its own edge logic) |

Recommendation: keep `forecast.ts` (now wired), delete the other eight in one reviewed change.
Deleting them changes no behaviour, because nothing imports them.

## File by file

### `src/lib/twin/forecast.ts`: keep, wired

- **Does:** projects each trait `current + velocity × horizon`, clamped to 0..1.
- **Inputs before this branch:** `velocity` per trait, which nothing stored; `horizon`, unitless, default 3.
  Missing `current` defaulted to 0.5, which invented a value.
- **Inputs now:** a per-day slope from the new `trait_history` table (`src/lib/persona/trajectory.ts`),
  a horizon in days (default 30), and no invented value (a trait with no current reading gets no forecast).
- **Verdict:** keep and wire. Shown on `/persona` only behind the minimum-evidence gate.
  Its old confidence output (1 minus mean absolute velocity) was removed: it was not the shared standard.

### `src/lib/twin/drift.ts`: delete

- **Does:** mean absolute delta between two trait maps; a key changed when delta > 0.08; severe above 0.25.
- **Inputs:** two trait maps. Available.
- **Problem:** duplicates `src/lib/persona/drift.ts` (`analyzePersonaDrift`), which is wired to
  `/api/persona/drift` and `/persona`. A missing key defaults to 0.5, which fabricates drift.
- **Verdict:** delete. The wired version does the job.

### `src/lib/twin/simulation.ts`: delete

- **Does:** a weighted score (0.35 execution, 0.25 analytical, 0.15 terse, 0.15 abstraction, 0.10 confidence)
  and a behaviour label (`decisive_executor`, `analytical_operator`, `systematic_planner`, `exploratory_thinker`).
- **Inputs it expects:** camelCase keys. The system stores snake_case `behavioral_traits` (`execution_focus`
  etc.). It also expects a `confidence` trait, which does not exist; confidence is a per-row column.
- **Problem:** the weights are invented and were never calibrated. Nothing produces the inputs under the names it reads.
- **Verdict:** delete. If a behaviour label is wanted later, DR1 (decision style) is the place for it, built from labelled decisions.

### `src/lib/twin/scenarios.ts`: delete

- **Does:** returns one canned sentence per mode (architect, founder, operator). `context` is ignored.
- **Inputs:** `traits.confidence`, not produced, so it always falls to 0.5 and the output confidence is always 0.375.
- **Verdict:** delete. It computes nothing.

### `src/lib/simulation/continuity.ts`: delete

- **Does:** `max(0, 1 − openLoops / (3 × activeThreads))`.
- **Inputs:** "open loops" and "active threads". No table or signal produces either.
- **Verdict:** delete.

### `src/lib/brain/continuity.ts`: delete

- **Does:** returns ids of items whose `resolved` flag is false.
- **Inputs:** items with a `resolved` flag. None in the schema.
- **Verdict:** delete.

### `src/lib/brain/reinforcement.ts`: delete

- **Does:** `min(1, accessCount × 0.05 + outcomeScore × 0.6)`.
- **Inputs:** `accessCount`, `outcomeScore`. Neither is in the schema.
- **Verdict:** delete.

### `src/lib/brain/resurfacing.ts`: delete

- **Does:** sorts items by `lastSeenAt`, then by `importance` (the second sort wins), top 20.
- **Inputs:** `lastSeenAt`, `importance`. Neither is in the schema. The two-sort pattern also
  does not do what it looks like: the second sort is stable on the first, so only importance is kept.
- **Verdict:** delete.

### `src/lib/brain/temporal.ts`: delete

- **Does:** `0.5 × recency(365 days) + 0.5 × similarity`.
- **Inputs:** available in principle (`daysApart`, similarity), but nothing calls it.
  The L2.5 semantic graph has its own edge logic.
- **Verdict:** delete. If L2.5 needs a recency term later, add it there.

## Git history

`twin/*` was last changed on 2026-05-21 (commit 67785a6, a bulk "ok" commit). `simulation/continuity.ts`
and `brain/*` were added on 2026-05-14 (commit 20f81e8). None has ever had a caller in the history searched
(`git log -S` for each name). The sentence "All 4 files (simulation, scenarios, forecast, drift) are stubs"
in `docs/` (removed in e468f33) matches this audit.

## Decision needed from the owner

For each row in the summary table: keep (no change) or delete (remove in one reviewed change).
This branch does not delete anything.

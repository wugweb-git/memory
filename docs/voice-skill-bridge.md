# Voice skill bridge: work to be done

Branch `feat/voice-skill-bridge`. Owner's go: 2026-12-07 ("yes" to aligning the confidence standard, to changes in this repo, and to publishing the voice measures).

## Why

Identity Prism takes the owner's writing in, decides what is his, measures it and evolves the persona. The `wugweb-voice` skill is the portable form of the writing part of that persona: what an agent in Claude, Codex or Cursor loads when this app is not there. Wugweb and the owner are one voice (owner, 2026-11-16 and 2026-12-07).

Identity Prism is the source. The skill is the export. This branch connects the two.

The skill lives in the site repo: `wugweb-git/wugweb_site`, folder `.claude/skills/wugweb-voice/`. Its import command already reads a snapshot in the shape given below (`scripts/persona.mjs import`).

## Rules for this branch

- Additive. No existing confidence figure, trait, gate or evolution rule changes behaviour unless a task below says so and the owner has seen it in the pull request.
- No database migration unless a task cannot be done from fields that already exist. If one is needed, stop and say so in the pull request before writing it.
- Every new route is admin-gated like the other persona routes.
- No secret, token or key is added, printed or logged.
- The owner's raw text never leaves this app through the export: counts, measures and rule text only.
- Decision style and any summary of the owner as a person are not exported. The skill holds style only.
- Nothing is merged or deployed from this branch without the owner's word.

## Tasks

### A. From Identity Prism to the skill

| # | Task | Done when |
|---|---|---|
| A1 | `GET /api/persona/skill-export`: one JSON snapshot in the shape below | The skill's `persona.mjs import` reads it with no change |
| A2 | Count examples per kind of piece (the twelve modes below), using only text that passed the human and contamination checks | The export carries a count per mode, and a unit test covers the mapping |
| A3 | Include the owner's accept, reject and ignore marks as totals | The export carries the three totals and the date of the last one |
| A4 | Include the evolution timeline (date, reason, confidence change) | The export carries the last 50 entries |
| A5 | Run the export at the end of each scheduled evolution and keep the last snapshot, so growth per ingestion can be read back | A snapshot exists per evolution run; nothing is written when there is no new evidence |

### B. From the skill to Identity Prism

| # | Task | Done when |
|---|---|---|
| B1 | The six confirmed rules become the enforcer's fixed rules: British English; sentence case for headings, labels and buttons; no em or en dashes, ranges written out; never invent a number, quote or fact; no filler words; one voice | They are in one module, and both the persona prompt block and the style hints include them. The hardcoded fallback tone is kept only as a fallback |
| B2 | The twelve kinds of piece are a typed list here | One module exports them with the same keys as the skill |
| B3 | The word lists: British spelling pairs, filler-word candidates, proper nouns kept as written | One module holds them; candidates are flagged, never auto-removed |
| B4 | A check on generated output: dashes, US spellings, heading case, confirmed banned words | A pure function returns pass or fail with reasons, with unit tests. It reports; it does not block, until the owner says so |
| B5 | The candidates the owner has not ruled on (C-01 to C-14 in the skill) are listed for him to accept or reject | Out of scope for this branch unless the owner asks: it needs UI |

### C. One confidence standard

| # | Task | Done when |
|---|---|---|
| C1 | A pure module for the shared standard: per kind of piece; low under three counted examples, medium at three or more, high only after a blind test | Unit tests cover the thresholds |
| C2 | The export reports confidence per mode by that standard, beside the existing overall figure | Both appear, clearly named |
| C3 | The Persona page shows confidence per kind of piece | Out of scope for this branch unless the owner asks: it is a UI change |
| C4 | The existing overall confidence figure is left as it is | No behaviour change; a note in the pull request says where it is still shown |

### D. Housekeeping found while reading

| # | Finding | Proposed |
|---|---|---|
| D1 | Two AI-phrase lists that differ: `src/lib/persona/fingerprint.ts` and `src/lib/provenance/detection.ts` | Report only. Merging them changes what passes the gate, so it is the owner's call |
| D2 | The enforcer sends decision style into every writing prompt | Report only. May be intended |

## Status (2026-12-07)

Built on this branch in three commits (C, A, B). No migration, no schema change, no new dependency. New code lives in `src/lib/persona/voice/`.

Since then main took part of this work in `faf1768` ("boundary first, split the bridge"): the fixed rules, the modes, the word lists, the output check and the confidence standard (B1 to B4 modules, C1), and it now runs the output check on each generated draft as a report only (`voice/reportOnly.ts`, switch `VOICE_CHECK_REPORT=off`). This branch was merged with main on 2026-12-07 and still adds: the export route and builder (A1 to A4, C2), the mode mapping (A2), and the fixed rules wired into the persona prompt and the chat style hints (B1 wiring).

| # | State | What was built and where |
|---|---|---|
| A1 | Done | `GET /api/persona/skill-export` in `src/app/api/persona/skill-export/route.ts`; builder in `voice/skillExport.ts`; listed in `src/lib/api/endpoints.ts` and `docs/API_ENDPOINTS.md`. Admin-gated, GET only, read-only |
| A2 | Done, but every count is 0 today (see finding F1) | `voice/modeMapping.ts`: `modeForPlatform` maps `OutputLog.platform`; `countModeExamples` counts. Tests in `test/hardening/voice-skill-export.test.ts` |
| A3 | Done | `feedback` totals from `FeedbackMemory.feedbackType`, with `lastAt`. Notes are never read |
| A4 | Done | Last 50 `PersonaEvolutionLog` entries: date and reason only. The change in the overall confidence is not handed over (owner, 2026-12-07). Old and new values are never read |
| A5 | Not done | Out of scope here. Keeping a snapshot per run needs somewhere to store it |
| B1 | Done | Module `voice/fixedRules.ts` on main; the wiring is on this branch. Appended as their own block by `renderPersonaPrompt` in `src/lib/output/persona.ts` and by `loadStyleHints` in `src/lib/persona/styleHintsLoader.ts`. Switch: env `VOICE_FIXED_RULES=off` |
| B2 | Done, on main | `voice/modes.ts` |
| B3 | Done, on main | `voice/words.ts`, 18 candidate words. Candidates are questions only |
| B4 | Done, on main | `voice/outputCheck.ts`, `checkVoiceOutput`. Reports only. Main calls it on each generated draft through `voice/reportOnly.ts` and stores the summary in `personaSnapshot.voiceCheck`; it never blocks or rewrites |
| B5 | Not done | Out of scope |
| C1 | Done, on main | `voice/confidenceStandard.ts`; tests in `test/hardening/voice-confidence-standard.test.ts` |
| C2 | Done, then narrowed | Export carries `modes[].level` and a `confidence.perMode` block. `style.confidenceScore` and `confidence.overallPersonaScore` were removed: the boundary the owner approved on 2026-12-07 says the overall figure is not handed over |
| C3 | Not done | Out of scope |
| C4 | Unchanged | The overall figure is still written by `src/lib/persona/evolution.ts` and still shown or returned by `src/app/persona/page.tsx`, `/api/persona/profile`, `/api/persona/style`, `/api/admin/persona-health`, and used as the gate in `src/lib/persona/styleHints.ts` |
| D1, D2 | Report only | Nothing changed |

### The mode mapping

Field: `OutputLog.platform`. `linkedin` is `linkedin-post`; `portfolio` is `case-study`; `behance` and `dribbble` are `captions`. Every other value (`blog`, `medium`, `memo`, `x`, `facebook`, `substack`, `other`, `cms`, `email-digest`, `export-api`, anything else) is `unmapped`: reported apart, counted toward no mode. Four of the eleven generator platforms map. The share of stored rows that fall in `unmapped` cannot be told without the database.

Nine modes have no stored field that could reach them: `card`, `deck`, `carousel`, `interface`, `chat`, `email`, `formal`, `spoken`, `translated` stay at 0 whatever is stored.

### Findings

| # | Finding | Effect |
|---|---|---|
| F1 | The app's only per-piece verified-human mark is `OutputFingerprint.verifiedHuman`, and it is written only for drafts the output generator produced (`src/lib/output/generator.ts`). The shared standard says a generated draft is never an example. The owner's own text (profile bio and sections) is checked as one joined block inside the rebuild and leaves no per-piece record | The export counts a piece only when it is verified human and not model-written, so every mode reports 0 examples and low today. Generated drafts that passed the check are shown under `modeEvidence.excluded.modelGeneratedByMode`, never as examples. Real counts need a per-piece record of the owner's own writing with its kind: a new write path, and probably a migration |
| F2 | Memory packets carry `trace.declared_author` (`self`, `external`, `unknown`) but no contamination verdict per packet, so they are not counted | Same as F1 |
| F3 | No blind test result is stored anywhere | No mode can report high from this app |
| F4 | The export no longer carries `style.confidenceScore` at all (boundary, 2026-12-07); `/api/persona/style` still returns 0.5 when no profile exists | The overall figure stays inside the persona system |
| F5 | The export includes every behavioural trait as numbers, including the two about deciding (`execution_focus`, `analytical_depth`). The skill's import already drops them | Dropped at the source (owner, 2026-12-07) |
| F6 | With B1 on, the public chat (`/api/chat`) gets the fixed rules block even when no persona loads, because the rules do not depend on the persona | Intended; switch off with `VOICE_FIXED_RULES=off` |
| F7 | The generator prompt still sends decision style (D2) and the two AI-phrase lists still differ (D1) | Unchanged |
| F8 | `voice/words.ts` is a copy of the skill's `references/words.md` as read on 2026-12-07 | When the skill's lists change, this file must be changed to match |

### Owner rulings (2026-12-07)

The owner answered "ok" to each open question from the review of this branch.

| Question | Ruling | Effect on this branch |
|---|---|---|
| Should the public chat carry the fixed rules, V-06 included, even when no persona loads (F6)? | Yes | Unchanged. Switch off with `VOICE_FIXED_RULES=off` |
| Should the voice words a model wrote about him (`synthesis.voice`) be exported? | Yes, labelled as candidates | The export adds `source: "model"`, `standing: "candidate"` and a note beside the words. The skill must treat them as a candidate for his review, never as a sample or a rule |
| Is it acceptable that every mode reads 0 until there is a per-piece record of his own writing (F1)? | Yes | Unchanged. `modeEvidence.note` says why the counts are 0 |
| Should the two traits about deciding be dropped at the source (F5)? | Yes | `execution_focus` and `analytical_depth` are no longer read or exported |

Also fixed from the review: V-04 now uses the skill's wording ("A claim needs a screen, a sourced number or a named fact"), and the loader test checks behaviour instead of matching source text.

### Owner rulings (2026-12-07), second set

Given by the owner through a choice dialog after the review of the merged bridge against the approved boundary.

| Question | Ruling | Effect |
|---|---|---|
| Old stored snapshots still hold the overall persona confidence. What happens to them? | Clear the figure in old rows | `scripts/clear-snapshot-overall-confidence.ts`, run by the owner. Dry run by default; `--write` removes `style.confidenceScore`, `confidence.overallPersonaScore` and each timeline `confidenceDelta` from the stored JSON and nothing else. The pure function is `voice/snapshotScrub.ts` |
| Should the app drop a persona line when a confirmed voice rule covers the same point? | Yes, the confirmed rule wins in code | `voice/precedence.ts` maps a point to its rule: active voice V-10, sentence length V-08, plain words V-09, jargon V-12, filler V-05, motivational language V-16. While the fixed rules block is on, the persona block, the empty-persona fallback, the generator's own rule list (`output/draft-rules.ts`) and the chat hints leave out their line on a covered point. With `VOICE_FIXED_RULES=off` nothing is covered and every prompt is as it was |
| The model-written voice words (`synthesis.voice`) go into drafts as "Write like someone who is...". Keep them? | Hold them until I rule, then his ruling on each word the same day (skill ruling R-017): direct, architectural, philosophical, concise and modular are true of how he writes; declarative is not accepted; he raised "engaging" as a question and left it open; the list "can be more" | One list, `OWNER_ACCEPTED_VOICE_WORDS` in `voice/precedence.ts`. Draft prompts and chat hints carry only the persona's voice words that are on it, compared without regard to case; any other word is left out, and the line is omitted when none remain. All the words stay on the persona page and in the export as candidates. The list grows only on his word |

Not changed by this set: the generator lines "Adopt the user's voice PERFECTLY" and "DIRECT, high-signal tone", and the persona line "Lead with the action. Use imperative verbs.", because no confirmed rule covers the same point word for word. V-15 (tone) and V-07 (answer first) sit close to them; whether they cover them is the owner's call.

## The snapshot shape

```json
{
  "capturedAt": "YYYY-MM-DD",
  "source": "Identity Prism skill export",
  "style": {
    "writingStyle": { "avgSentenceLength": 0, "paragraphCount": 0, "punctuationDensity": 0, "sentenceCount": 0, "usesBullets": true },
    "communicationStyle": { "directness": 0, "formality": 0, "passiveLikelihood": 0, "urgency": 0, "synthesis": { "voice": "comma separated voice words", "source": "model", "standing": "candidate", "note": "..." } }
  },
  "traits": [ { "traitName": "directness", "traitValue": 0, "confidence": 0, "evidenceCount": 0 } ],
  "timeline": [ { "createdAt": "ISO date", "reason": "persona_rebuild" } ],
  "modes": [ { "key": "linkedin-post", "examples": 0, "level": "low" } ],
  "feedback": { "accepted": 0, "rejected": 0, "ignored": 0, "lastAt": "ISO date" }
}
```

`modes` and `feedback` are new; the skill's import will be extended to read them. `bioSummary`, `strengths` and `decisionStyle` are left out on purpose.

## The twelve kinds of piece

`case-study`, `card`, `deck`, `linkedin-post`, `carousel`, `captions`, `interface`, `chat`, `email`, `formal`, `spoken`, `translated`.

## Checks before the pull request is marked ready

- `npx tsc --noEmit`
- `npm run lint`
- `npm test`
- No file under `src/generated` changed by hand.

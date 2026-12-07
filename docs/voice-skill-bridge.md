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

## The snapshot shape

```json
{
  "capturedAt": "YYYY-MM-DD",
  "source": "Identity Prism skill export",
  "style": {
    "confidenceScore": 0.0,
    "writingStyle": { "avgSentenceLength": 0, "paragraphCount": 0, "punctuationDensity": 0, "sentenceCount": 0, "usesBullets": true },
    "communicationStyle": { "directness": 0, "formality": 0, "passiveLikelihood": 0, "urgency": 0, "synthesis": { "voice": "comma separated voice words" } }
  },
  "traits": [ { "traitName": "directness", "traitValue": 0, "confidence": 0, "evidenceCount": 0 } ],
  "timeline": [ { "createdAt": "ISO date", "reason": "persona_rebuild", "confidenceDelta": 0 } ],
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

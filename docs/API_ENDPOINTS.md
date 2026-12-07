# API Endpoints Map

Base path: `/api`. All routes use App Router unless noted.

**Source of truth (code):** `src/lib/api/endpoints.ts` — validated by `test/user-flows/api-map.test.ts` against every `src/app/api/**/route.ts` file.

**UI client:** `src/lib/api/client.ts` — typed fetch helpers for dashboard flows.

## Auth

| Method | Path | Purpose |
|--------|------|---------|
| POST | `/auth/signup` | Register user (JWT cookie + `access_token`) |
| POST | `/auth/login` | Login (JWT cookie + `access_token`) |
| GET | `/auth/me` | Current session user |
| POST | `/auth/logout` | Clear session cookie |

## Health (public)

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/health/system` | Dashboard metrics + live integrations |

## Admin (requires `admin` role)

| Method | Path | Purpose |
|--------|------|---------|
| POST | `/admin/seed` | Seed profile sections + integration sources |
| POST | `/admin/memory/backfill-intake` | Repair intake packets: dry run by default, `?apply=1` writes, 100 rows per call |
| POST | `/admin/diagnose` | L1 memory validation suite |
| GET | `/admin/sandbox-test` | Sandbox status (disabled placeholder) |
| POST | `/admin/semantic-diagnose` | Semantic/graph audit suite |
| GET | `/admin/persona-health` | Persona DB metrics |
| GET | `/admin/model-health` | Model routing metrics |
| GET | `/admin/output-health` | Output pipeline metrics |
| GET | `/admin/publishing-health` | Publishing queue metrics |
| GET | `/admin/provenance-health` | Provenance metrics |
| GET | `/admin/recommendation-health` | Recommendation metrics |
| GET | `/admin/system-health` | System integrity + sync metrics |

## Analytics & automation

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/analytics/content` | Content analytics |
| GET | `/automation/rules` | Automation rules |

## Blob (L0)

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/blob` | List items (`?type=&source=&state=&limit=&offset=`) |
| POST | `/blob` | Ingest blob item |
| DELETE | `/blob` | Cleanup expired |
| GET | `/blob/[id]` | Single item |
| DELETE | `/blob/[id]` | Delete item |
| GET | `/blob/stats` | Storage stats |
| POST | `/blob/promote` | Promote to memory |
| POST | `/blob/reject` | Reject item (admin). `{ id, reason? }` keeps it as `rejected` (auto-purged after 30 days). `{ id, purge: true }` hard-deletes the item, raw payload, events, memory packets promoted from it, their embeddings/provenance/signals, and the stored file; only an audit entry (`blob:purge`, id and time) is kept. Purge response: `{ id, state: "purged", purged: true, purged_at, removed }` |
| POST | `/blob/review` | Mark reviewed |
| POST | `/blob/promotable` | Mark promotable |
| POST | `/blob/bulk` | Bulk actions |
| POST | `/blob/cleanup` | Expired cleanup |

## Chat & upload

| Method | Path | Purpose |
|--------|------|---------|
| POST | `/chat` | RAG streaming chat (AI SDK v6) |
| POST | `/upload` | File upload → memory ingest |

## AI history import

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/import/ai-chats` | Limits for the importer (admin only) |
| POST | `/import/ai-chats` | `mode: dry-run` returns counts and writes nothing; `mode: commit` + `confirm: true` writes packets (admin only, chunked, idempotent). See `docs/ai-import.md` |

## Cognitive

| Method | Path | Purpose |
|--------|------|---------|
| POST | `/cognitive/decide` | L3 decision engine. AI provider failures return `{ error, message, code, retryable }`: 429 `AI_QUOTA_EXHAUSTED` ("The daily free AI limit is reached. Try again after it resets."), 429 `AI_RATE_LIMITED`, 503 `AI_UNAVAILABLE`, 502 `AI_FAILED`. Same for `/cognitive/{evaluate,gaps,prioritize}` and `/memory/retrieve` |
| POST | `/cognitive/evaluate` | Opportunity evaluation |
| POST | `/cognitive/feedback` | Decision feedback |
| POST | `/cognitive/gaps` | Profile gap analysis |
| GET | `/cognitive/history` | Decision history |
| POST | `/cognitive/prioritize` | Rank recommendations |
| GET | `/cognitive/traces` | Recent decision traces |

## Sources (owner only)

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/sources` | Every source with live status (set up, last sync, last error) |
| POST | `/sources/[id]/sync` | Sync one source now |
| PUT | `/sources/[id]/config` | Set up GitHub, YouTube or blog from the app (`{ value }`, empty clears; non-secret values only) |
| POST | `/sources/feeds` | Add an RSS or Atom feed as a source (`{ label?, url }`, up to 10) |
| DELETE | `/sources/feeds/[id]` | Remove a feed added in the app |

## Memory

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/memory/audit` | Memory audit |
| GET | `/memory/get` | Packet + signals + semantic (`?id=`) |
| GET | `/memory/list` | List packets |
| GET | `/memory/monitor` | Monitor dashboard payload (`stats.needs_attention` is the single "needs attention" count; `hold_count` = embed backlog) |
| POST | `/memory/packet/action` | Delete/archive packet |
| GET | `/memory/packets` | Vault UI packets |
| POST | `/memory/replay` | Re-ingest packet |
| POST | `/memory/retrieve` | RAG retrieval |
| GET | `/memory/signals` | Activity feed for UI |
| GET | `/memory/stats` | Packet/embedding stats (`total_packets`, `embedding_stats`, plus shared `memory_stats`) |
| GET | `/stats/memory` | Canonical memory packet counts (admin): total, embedded, pending, processing, failed, not_embeddable, backlog, not_searchable, needs_attention, excluded. Definitions in `src/lib/stats/memory-stats.ts`; `/memory/stats`, `/memory/monitor`, `/health/system` and recommendations use the same source |

## Output

| Method | Path | Purpose |
|--------|------|---------|
| POST | `/output/generate` | Generate artifact |
| GET | `/output/history` | Published outputs |
| POST | `/output/publish` | Publish output |
| POST | `/output/schedule` | Schedule publishing |

## Credentials (admin only)

Secrets are AES-256-GCM encrypted (`MEMORY_ENCRYPTION_KEY`) in `scheduler_state`. A stored value wins over the env var of the same name. Responses never include values, only `source` (`app` or `env`) and the last 4 characters.

| Method | Path | Purpose |
|--------|------|---------|
| GET/PUT/DELETE | `/integrations/credentials` | Notion token, Google OAuth client id/secret (also used by Gmail), Spotify client id/secret/refresh token. PUT `{ key, value }`, DELETE `?key=` |
| GET/PUT/DELETE | `/publishing/accounts` | Publishing tokens (LinkedIn, X, Facebook, Instagram, Medium). Same shape |

## Persona

| Method | Path | Purpose |
|--------|------|---------|
| GET/PATCH | `/persona/adaptive-ui` | Adaptive UI profile |
| GET | `/persona/drift` | Evolution timeline |
| POST | `/persona/feedback` | Persona feedback |
| GET | `/persona/profile` | Persona profile |
| POST | `/persona/rebuild` | Rebuild persona |
| GET | `/persona/skill-export` | Snapshot for the wugweb-voice skill (counts, measures and rule text only) |
| GET | `/persona/style` | Style vectors |
| GET | `/persona/traits` | Behavioral traits |

## Processing

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/processing/entities` | Entities |
| GET/POST | `/processing/intelligence` | Patterns |
| GET/POST | `/processing/semantic` | Semantic objects |
| GET/POST | `/processing/signals` | L2 signals |
| GET | `/processing/topics` | Topics |

## Profile, semantic, workflows

| Method | Path | Purpose |
|--------|------|---------|
| GET/POST | `/profile/[username]` | Public profile CRUD |
| GET | `/semantic/search` | Text search over semantic corpus (`?q=`) |
| GET | `/semantic/graph` | Entity relationship graph |
| GET | `/semantic/timeline` | Semantic event timeline |
| GET | `/workflows/logs` | Workflow logs |
| POST | `/workflows/run` | Run workflow |

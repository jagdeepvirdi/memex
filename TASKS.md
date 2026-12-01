---
last_updated: 2026-12-01
---

# Memex — Task Backlog

## ▶ Start here (updated 2026-11-27)
**Latest (2026-11-27):** Everything is committed. Since 2026-11-25 the phone outbox (P1-P3: Save for later, share target, exact-text duplicate check), the cloudSafe widening and the bare-`Links` cleanup are all on `main`. `applyBareLinksMoves4.sql` filed 45 bare `Links` items (backup first); 19 remain. Also on 2026-11-27: the phone layout was reworked and pushed (header, table and Media/Places as cards, compact home, tile menu, capture bottom sheet, item page, Settings tabs, Pending/Enriched/Trash/graph; checked at 390 px in a desktop browser with sample data, NOT on a real phone), and `GEMINI.md`, `CONTRIBUTING.md` and `CHANGELOG.md` were brought up to date. Later the same day: the remaining bare `Links` items and classifier leftovers were filed (`applyBareLinksMoves5.sql`, backup first) and a bookmarks / Pocket / Raindrop importer was built (Add > Bookmarks; NOT yet committed or pushed at the time of writing). Nothing else in the code is open. See "Done 2026-11-25" below and the matching paragraphs in `CLAUDE.md`. Last known test counts: client 1017 (2026-11-27), both `tsc` clean; server 1983 after the importer (19 opt-in real-DB tests skipped).
**State on 2026-11-20:** `main` was at `9dabb00` (Phase 10 roadmap + closeout report); **v1.2.0** is the current release (tags v1.0.0, v1.1.0, v1.2.0). Phases 7-9 are done (claim trace, accessibility, Markdown/Obsidian import, retrieval benchmark in CI). The landing page is live at https://memex.jagdeepsinghvirdi.com (Vercel project `memex-site`, Root Directory `site`). The local Postgres is at migration **026**. **Ollama may be running (the Windows tray app auto-starts it at login); the user said it crashes the laptop, so consider turning off its auto-start.** Before any push: check the diff for personal data (public repo). Current plans: `docs/ROADMAP.md` (Phase 10), `docs/PRODUCT_ASSESSMENT.md`, `docs/CLOSEOUT_REPORT.md`.
**Next up (2026-12-01):** **Phase 11 - Second-brain gaps** (below): S0 and S1 (Ask evaluation) are done and committed; S2 (gaps loop) is built, with two open edges: the per-model relevance floor (S2.1a, needs the live run) and a 390 px look at the new screens (S2.4). S2 is committed. S3 (profile) is committed (S3.5 needs the live run). S4 (change history) is built and NOT yet committed; open edges: a browser look at the History panel and the Profile tab. S5.1-S5.3 (design, generator, verifier) are done; S5.4 is committed, S5.5 is committed. S5.6 is committed (a tag button and a browser look are still open). S5.7 is committed. S5.8 and S6 are done and not yet committed: Phase 11 is complete except the open edges listed in S1.8, S2.1a, S2.4, S3.2, S3.5, S4.4, S5.6 (a live run and browser looks). Otherwise nothing is queued for Claude except what the user picks. **Waiting on the user:** (1) OpenAI live check is SKIPPED by choice (no credits; covered by mocks; Groq live check passed 2026-11-18); (2) try the first-run screen with a real key; (3) a run of the MCP server with a real assistant (Claude Desktop / Cursor). **Claude-side candidates:** L9 layout redesign, L8 ideas only on request, the known gaps listed under "Done 2026-11-25". Rules: never start Ollama (it crashes the laptop); start only Postgres (`docker compose up -d postgres`) and stop it after; migrations are the user's step OUTSIDE Docker; cloud AI only with the user's say-so for anything from their library; fixtures stay synthetic; commit/push only when asked.

### 🧑 Stuff I (the user) have to do — added 2026-11-25
**Verification only I can do**
- [ ] **Run the MCP server with a real assistant:** Settings > Capture > AI assistants (MCP) > create a key, paste the config into Claude Desktop or Cursor, try `search_memex` and `save_note_to_memex`. Only tested over stdio against a stub API so far.
- [ ] **Try the first-run screen with a real key** (`/welcome` step 0: key, consent, test, embedding switch). The success path is covered by unit tests and an API-level run only.
- [ ] **Look at the self-hosted fonts in a real browser** (done in code 2026-11-24, never viewed): Playfair Display, DM Sans, JetBrains Mono.
- [ ] **User: try it on the real Android phone** (README "Step by step: an Android phone with Tailscale"): install Tailscale on both, enable MagicDNS + HTTPS in the admin page, `tailscale serve --bg 3002`, install the app, switch Tailscale off to save a link, switch it on and watch it send. While there, look over the 2026-11-27 phone layout (every page was only checked in a desktop browser at 390 px; the graph needs touch).
- [ ] **User: change the password in the note that was tagged `private` on 2026-11-25** (kept out of the repo on purpose).

**Machine / housekeeping**
- [ ] **Turn off Ollama auto-start** (Windows tray app starts it at login and it crashes the laptop).
- [ ] **Decide what to do with `CODEX_PROMPT.md`** (untracked; not committed or pushed). `TASKS.md` and `TASKS_ARCHIVE.md` are committed. Check for personal data before any push (the repo is public).

**Library cleanup (needs my judgement)**
- [ ] Duplicates (~850 pairs at or above 0.92): decided 2026-11-27 to do this LAST, when everything else is finished: look for duplicates and remove them (review-only list first, no auto-merge).

**Decisions to make (nothing is built until I say so)**
- [ ] Priority/intent backfill for existing items (explicit opt-in; all 725 are NULL intent). Decided 2026-11-27: not now, the user will do it later.
- [ ] Optional `'repo'` entity type; optional Gemini direct-URL video understanding.
- [ ] Standing rule: do NOT run `reprocess-bulk 'all'` until Phase 1 is verified.

**Skipped by choice (reopen only if wanted)**
- [~] OpenAI live check (no credits): `cd server && npx tsx src/scripts/verifyChatProvider.ts openai gpt-5.4-mini gpt-4.1-mini`, then `npx tsx src/scripts/verifyEmbeddingProvider.ts openai`.
- [~] Optional calibration reference: `npx tsx src/scripts/calibrateEmbedding.ts --model ollama:nomic-embed-text --save-reference`.

### Decisions made 2026-11-17
- **Private items under cloud embeddings: skip entirely** (no local-only set). First cloud embedding provider: **Gemini**. Live Gemini call with synthetic text: approved and done. Phase A shipped as its own commit.
- **Licence: MIT** (alternatives discussed: Apache 2.0 for a patent grant, AGPL-3.0 to stop closed hosted clones; revisit only if hosted forks worry the user).
- **Default Gemini model is `gemini-3.8-flash`** (`gemini-2.5-flash` did not work for this account).
- **Groq is wanted as a provider** (see L2b). Custom OpenAI-compatible base URL and the other extras are NOT being built now: see "Add if requested" in L8.
- **OpenAI key:** the user will add it later (live OpenAI checks wait for it).
- **Pre-push rule:** the user pushes; before that I check for personal data.

### Everything not completed (consolidated 2026-11-17)
**Questions waiting on the user:** (a) Optional: run `npx tsx src/scripts/calibrateEmbedding.ts --model ollama:nomic-embed-text --save-reference` if you want a reference saved (a Gemini switch already saved one). (b) Permission for aggregate-only counts on the real DB when needed (counts, never titles).
**Launch plan (sections below):** L1-L7 are built and pushed. Open: L2 live OpenAI check (skipped by choice: no credits; Groq passed), README screenshots, L8 post-launch ideas (only on request), L9 layout/typography redesign and self-hosting the app's fonts. Tag/release (v1.2.0 is current), deploy and DNS are done.
**L1 leftovers:** fixed 2026-11-18 (header overlap, hover-only category buttons, settings nav scroll hint); checked in a real browser at 390px; header actions on every page now get their own row on a phone.
**Older work still open:** (1) review the 88 mined places in Pending (tag `from-note`), fix `visitStatus`, delete extras; place mining is not in the app UI yet. (2) ~178 bare-`Links` items need a decision on new categories for shops/listings. (3) the library has many near-duplicates: the read-only calibration run (2026-11-17) found ~0.32% of the 262,450 item pairs (about 850 pairs) at or above the 0.92 duplicate threshold; a review/merge-duplicates feature could use `duplicateService` + the profile (idea, not planned). (4) classifier leftovers: 3 YouTube courses flipped `link` to `media`; "Udemy Course"/"Oracle Learn" still in `Links`; a couple of ML tutorials in `Tech > AI > Explainers`. (5) Phase 1/2/3 items further down: "Tests for each of the above", priority/intent backfill (opt-in), optional `'repo'` entity type, Gemini direct-URL video understanding, and the standing rule not to run `reprocess-bulk 'all'` until Phase 1 is verified.
1. ~~Run after-pass #2~~ **DONE 2026-11-16.** 279 items via gemini → claude: 137 unchanged, 141 re-bucketed (~25 are noise). `Tech > AI > Explainers` 51→10, `Tech > AI > Tools` 27→3, `Finance > Notes` 11→0, `Tech` 2→109; the 33 programming courses now land in `Tech`. It also sent 11 shop/product links to top-level `Personal` (the `shopping` → `Personal` fuzzy mapping), fixed by a new `refineCategories` guard (links leave `Personal` unless Contacts or a profile). Output and compare files are in `sessions/baselines/` (`classify-after-pass2-2026-11-16.json`, `compare-after-pass2-2026-11-16.txt`; gitignored). Not re-run end-to-end after the guard; it was checked on the 14 saved `Personal` entries (11 → `Links`, 3 contacts stay).
   Known leftovers: 3 YouTube courses flipped `link` → `media`; "Udemy Course" / "Oracle Learn" still in `Links`; a couple of ML tutorials sit in `Tech > AI > Explainers`.
2. ~~Commit~~ **DONE.** Place mining was already committed (990d323); classifier guardrails + `classifier.refine.test.ts` (generic fixtures, no personal titles) + TASKS.md committed 2026-11-16.
3. ~~Review the 88 new places / remaining Phase 1 items / bare-`Links` / which-AI-answered / `looksSensitiveContent` / embeddings / stale Gemini default~~ moved into "Everything not completed" above.

---

## 🧠 Phase 11 — Second-brain gaps (from the 100x course) — planned 2026-12-01
Source: the course's two reference repos, `Siddhant-Goswami/my-brain` (a personal template) and `Siddhant-Goswami/100x-brain` (the course's own brain). Both are the "LLM wiki" pattern: `raw/` sources never edited, `wiki/` pages the LLM writes with a source on every line, `index.md` read first, `log.md` of changes with a person approving, `gaps.md` of unanswered questions, `eval/` with known-answer questions scored before and after, and `me.md` / `now.md` written only by the user.
**Where Memex already matches or goes further (nothing to do):** capture (Keep, URLs, YouTube, files, bookmarks, Markdown, phone outbox), hybrid vector + full-text retrieval instead of an index file, cited Ask answers, an MCP server with a scoped key, local-first storage with backup/restore, a privacy guard (`cloudSafe`) and an encrypted vault. The retrieval benchmark (`retrievalFixture.ts`, Phase 9) already measures *ranking* on synthetic notes.
**The five gaps this phase closes:** (1) no check that Ask answers correctly or says "not known"; (2) unanswered questions are not kept; (3) nothing says who the user is or what they are working on now; (4) nothing writes synthesized topic pages from the items; (5) AI changes to items are not recorded or reversible.
**Status: PLAN ONLY. Nothing is built.** Order: S0 decisions, then S1 (so every later change is measured), S2, S3, S4, S5, S6. Start an item only when the user says go.

### Ground rules for every item in this phase
- The repo is public: fixtures and eval questions are synthetic; the user's own questions live in a git-ignored folder; logs print numbers, never titles, questions or answers from the real library.
- Never start Ollama. Evals and tests use a stub model by default; a live run is opt-in, uses synthetic text only, and needs the user's go-ahead each time it would send text to a provider.
- Cloud AI sees nothing from the library without the user's say-so (`cloudSafe` still applies to everything new).
- Migrations are written but applied by the user (`npm run migrate`), outside Docker. New tables also go into `schema.sql` and the migration-count test.
- Each item ships with tests, a CLAUDE.md paragraph and a CHANGELOG line. Commit and push only when asked.

### S0 — Decisions (all six answered 2026-12-01: "go with the recommendations")
- [x] **D1 — How to mark Ask answers (blocks S1):** rule-based marks only (recommended: deterministic, free, runs in CI) vs. also an LLM judge (costs tokens, drifts) <!-- done: 2026-12-01, decided: the recommendation -->
- [x] **D2 — Profile text and cloud AI (blocks S3):** recommended: a separate switch, off by default; when off, a cloud call simply leaves the profile out <!-- done: 2026-12-01, decided: the recommendation -->
- [x] **D3 — Topic pages (blocks S5):** recommended: only when you press a button, never automatic <!-- done: 2026-12-01, decided: the recommendation -->
- [x] **D4 — History retention (blocks S4):** recommended: the last 20 revisions per item <!-- done: 2026-12-01, decided: the recommendation -->
- [x] **D5 — Real-library eval (blocks S1.6):** recommended: local stub or an Ollama-free path only; a cloud model on the real library only per run, with your go-ahead <!-- done: 2026-12-01, decided: the recommendation -->
- [x] **D6 — Do topic pages count as sources for Ask? (blocks S5.7):** recommended: yes but labelled "summary" and ranked below the original items, to avoid answers built on answers <!-- done: 2026-12-01, decided: the recommendation -->

### S1 — Ask evaluation (gap 1; do first so the rest is measured)
- [x] **S1.1 Question set, written before any change to Ask:** `server/eval/ask/questions.json`, 25 synthetic questions over the retrieval fixture: 15 single fact, 4 needing two notes, 6 whose answer is NOT in the notes (must say "not known"). Each has `id`, `question`, `kind`, `mustContain` (strings/regex), `expectedSourceIds` (`server/eval/ask/questions.json`, 25 questions; a test checks every required fact is really in its expected notes) <!-- done: 2026-12-01 -->
- [x] **S1.2 Marking rules (pure functions, unit-tested):** fact = every `mustContain` present; citation = at least one `[n]` points to an expected source; abstain = answer says it is not known AND cites nothing; one 0/1 per question plus the reason it failed (`askEvalMarking.ts`, 25 unit tests. One tightening: a multi-source question must cite EVERY expected note, a fact question one) <!-- done: 2026-12-01 -->
- [x] **S1.3 Three modes, like the course:** `alone` (no notes given), `search` (is the expected source in the top results: reuse recall@k / MRR), `ask` (the full pipeline). One table (`askEval.ts`: `alone`, `search` with context-recall@10, `ask`) <!-- done: 2026-12-01 -->
- [x] **S1.4 Runner `server/src/scripts/evalAsk.ts`:** default = deterministic stub model (answers from the top source text) so it tests retrieval, prompt building and marking with no AI; `--live <provider>` is opt-in, synthetic only, prints a token estimate and asks first. Appends a dated row to `docs/eval/ask-scores.md` (`npm run eval:ask`; `--sql`, `--write`, `--live <provider>` asks first and prints a call/token estimate; `askKnowledge` and `retrieveItems` take optional replacements, nothing else in Ask changed) <!-- done: 2026-12-01 -->
- [x] **S1.5 CI:** the stub mode runs as a test with a floor (fails if the score drops), same style as the retrieval benchmark (`askEval.test.ts` in every run, `askEval.realdb.test.ts` in the CI step next to the retrieval benchmark; floors one question below baseline) <!-- done: 2026-12-01 -->
- [x] **S1.6 Personal eval (local only):** `eval/personal/questions.json` (git-ignored, with a template file in the repo), `evalAsk.ts --personal`; prints scores only; refuses a cloud provider unless D5 allows it. Add the folder to `.gitignore` and to the pre-push personal-data check (`--personal`: stub + keyword search by default, scores and ids only, never `--write`, `--semantic` / `--live` ask for SEND when a cloud service is involved; template in `server/eval/personal/`, real file git-ignored) <!-- done: 2026-12-01 -->
- [x] **S1.7 Baseline recorded** in `docs/eval/ask-scores.md` before S2 or S3 touch Ask. Acceptance: the table exists with a first row; breaking the ranking SQL or the "not known" rule on purpose makes the stub run fail (checked once by hand and noted) (baseline 2026-12-01 in `docs/eval/ask-scores.md`: stub ask 23/25, 15/15 facts, 4/4 multi-source, 4/6 not-known; the 2 misses are the decoys, the stub's ceiling. Checked by hand on a scratch database: sorting the SQL the wrong way and a model that never says "not known" both fail. Server 2025 tests, `tsc` clean) <!-- done: 2026-12-01 -->
- [ ] **S1.8 Optional, needs your go-ahead each time:** a first live run (`npm run eval:ask -- --sql --live gemini`, invented notes only, a few cents at most) to see how a real model does on the decoys and "not known"; record the row with `--write`

### S2 — Gaps loop (gap 2)
- [~] **S2.1 Know when the answer is "not known":** today Ask only says "couldn't find" when retrieval returns nothing, and hybrid search nearly always returns 10 items, so abstaining depends on the model. (a) a relevance floor per embedding model (same pattern as `embeddingProfiles.ts`, measured on the S1 "not known" questions, not guessed); (b) Ask answers as JSON `{answer, known}` with a phrase check as fallback; add `known` to `AskResponse` (**partly, on purpose:** (b) `AskResponse.known` is set by the phrase check (`saysNotKnown`) on the model's answer, or false when nothing was retrieved; I did NOT switch Ask to JSON output, because it would change every answer on weaker local models for no measured gain. (a) the per-model relevance floor is NOT done: it must be measured with a real embedding model on the S1 not-known questions, so it waits for the S1.8 live run. The `low_relevance` reason is in the schema for it)
- [x] **S2.2 Migration 027 `ask_gaps`:** `id`, `question`, `reason` (`no_sources | low_relevance | model_unknown | user_flagged`), `status` (`open | maybe_answered | answered | dismissed`), `times_asked`, `first_asked_at`, `last_asked_at`, `answered_by_item_id` (nullable FK). The same normalised question increments `times_asked`. Question text stays local, is never sent to an AI, and travels with backup/restore. Update `schema.sql` and the migration-count test (`027_ask_gaps.sql`, `schema.sql` now says 27 migrations; extra column `question_key` (UNIQUE) so spellings of one question are one row; checked on a scratch database with the real SQL) <!-- done: 2026-12-01 -->
- [x] **S2.3 Server:** record a gap inside `POST /api/ask` (failure-soft: never breaks the answer); `GET /api/gaps`, `PUT /api/gaps/:id` (dismiss / answered), `DELETE /api/gaps/:id`; zod validation; behind the normal login; NOT added to `MCP_ROUTES` (`routes/gaps.ts` at `/api/gaps`, `gapService.ts`; Ask is `POST /api/search/ask` and records `no_sources` / `model_unknown`, failure-soft, returns `gapId`; not in `MCP_ROUTES`, a test proves it) <!-- done: 2026-12-01 -->
- [~] **S2.4 Client:** Ask shows a "Not in your library yet" state with **Add a note** (opens capture with the question pre-filled) and **Dismiss**; a Gaps list on the Ask page and a small Dashboard widget (open count, oldest); phone layout checked at 390 px (`GapsPanel` on the Ask page and as a Dashboard widget, "Not in your library yet" with Add a note / Dismiss; buttons are 44 px tall and wrap. **Not yet looked at in a browser at 390 px**)
- [x] **S2.5 Close the loop:** after a new item is embedded, re-run retrieval for up to 20 open gaps in the background (local only, failure-soft) and mark a likely answer `maybe_answered` for the user to confirm; never auto-dismiss (`checkGapsForItem`, called after a note is embedded: up to 20 open gaps, matched by word overlap only, so NO question text is embedded or sent anywhere; the note is stored as the candidate and the user confirms "Yes, answered" or "Not yet"; nothing is dismissed automatically. A word-overlap match is cruder than a re-run of retrieval; chosen to keep it local with a cloud embedding model) <!-- done: 2026-12-01 -->
- [x] **S2.6 Tests and docs:** route tests, the abstain rule against the S1 set, client tests; CLAUDE.md. Acceptance: the six S1 "not known" questions are recorded as gaps; adding a matching synthetic note flips one to `maybe_answered` (`gaps.test.ts`, `gapService.test.ts`, `gapLoop.test.ts`, `gapService.realdb.test.ts` (in the CI step), client `GapsPanel.test.tsx` + Ask tests; CLAUDE.md. **Acceptance, adjusted:** with the stub model 4 of the 6 not-known questions are flagged (the 2 decoys are its ceiling; a real model is the S1.8 run), and a matching note flips exactly one gap to maybe-answered) <!-- done: 2026-12-01 -->

### S3 — About me and this week (gap 3)
- [x] **S3.1 Storage:** settings `profile_about`, `profile_now`, `profile_now_updated_at`, `profile_share_with_cloud` (default false); 4000 characters each; written only through `PUT /api/profile` by the user (a test proves no AI route can write them) (`profileService.ts`, `routes/profile.ts` at `/api/profile`; `PUT /api/settings` refuses any `profile_` key, and a test scans the source so no other file names these settings) <!-- done: 2026-12-01 -->
- [~] **S3.2 UI:** Settings > Profile with the two text areas, "last updated", and a gentle nudge when "this week" is older than 14 days; short guidance on what to write (goals, projects, what you want to be reminded of) (Settings > Profile: `ProfileTab.tsx`, counters, "last updated", nudge after 14 days, guidance text. **Not yet looked at in a browser**)
- [x] **S3.3 Use:** a short "About the user" block (capped at 1500 characters) added to the Ask system prompt, Insights and Digest, only when something is written (`aiChat` option `profile: true`, set by Ask, Insights and Digest; block capped at 1500 characters, empty when nothing is written) <!-- done: 2026-12-01 -->
- [x] **S3.4 Privacy (per D2):** the profile counts as personal text. It reaches a cloud model only when `profile_share_with_cloud` is on, Strict Local is off and `looksSensitiveContent` finds nothing; otherwise the cloud call leaves it out (it never forces the call local). Settings explains this in one sentence (decided in `aiChat`: a call that leaves the machine gets the block only with sharing on and nothing sensitive in the text; a call pinned local, or a cloud failure that falls back to Ollama, gets it; tests in `ai.test.ts` and `profileService.test.ts`) <!-- done: 2026-12-01 -->
- [ ] **S3.5 Measure:** add 5 profile-dependent questions to the S1 set and record scores with and without a synthetic profile. Acceptance: no regression on the other 25 (**NOT done, on purpose:** the stub model cannot read the system prompt, so profile questions would score nothing meaningful; it needs the S1.8 live run. What holds today: the evaluation bypasses `aiChat`, so the 25 existing questions cannot change)
- [x] **S3.6 Not exposed through MCP** (decided here; revisit only on request) (`/api/profile` is not in `MCP_ROUTES`; a test says so) <!-- done: 2026-12-01 -->

### S4 — Change history and approval (gap 5)
- [x] **S4.1 Migration 028 `item_revisions`:** `id`, `item_id` (FK, cascade), `created_at`, `actor` (`user | ai:<provider:model> | import:<kind> | system`), `changed_fields`, `before` (jsonb). Never written for encrypted/`password` items. Pruned to the last 20 per item (D4). Update `schema.sql` and the migration-count test (`028_item_revisions.sql`; `before` holds only the fields that changed; `schema.sql` says 28 migrations; ordering uses `clock_timestamp()` so several changes inside one transaction stay in order) <!-- done: 2026-12-01 -->
- [x] **S4.2 Write path:** one helper `recordRevision(client, ...)` called inside the same transaction by every writer. First list them all with a search (item update, `applyClassificationResult`, re-classify, category moves, bulk priority, review-all, derived/recipe/explain jobs, imports); each gets the helper or a written reason why not (`trackRevision` in `itemRevisions.ts`, inside each writer's own transaction, failure-soft through a savepoint. **Tracked:** `PUT /api/items/:id` (user), apply-extraction (ai), `applyClassificationResult` (re-classify, background classify, YouTube backfill; ai), the applied extraction in `enrichBatch` (ai), the Explain job (ai), restore (user). **Not tracked, with reasons:** review-all and bulk priority (flags, not content), share tokens, GitHub stats, recipe-extraction status, embeddings and `extraction_model`-only writes (bookkeeping), the `[Split]` rewrite of an unclassified import and the very first classification of an import (`skipIfUnclassified`: nothing to go back to), soft delete (Trash restores it), encrypted/password items (never). The Keep/markdown/bookmark importers only insert, so they have nothing to record) <!-- done: 2026-12-01 -->
- [x] **S4.3 Routes:** `GET /api/items/:id/history`, `POST /api/items/:id/history/:revId/restore` (restore is itself a new revision; refuses vault/encrypted items) (`GET /api/items/:id/history`, `POST /api/items/:id/history/:revId/restore`; the restore is a new `user` revision and re-embeds the item; 409 for encrypted items; not in `MCP_ROUTES`) <!-- done: 2026-12-01 -->
- [~] **S4.4 Client:** History panel on the Item page (who, when, what changed, Restore) and a "changed by AI since you last reviewed" badge tied to the `reviewed` flag (`ItemHistory.tsx` on the Item page: who, when, what, Restore, plus "Last changed by AI" when the newest change is the AI's. **Simplification:** the badge compares with the last change, not with a "reviewed at" time, because Memex does not store one. **Not yet looked at in a browser**)
- [ ] **S4.5 Change feed (optional):** `GET /api/changes?actor=ai&since=...` and a "Recent AI changes" list for review in Pending (**skipped, it was optional**; the per-item panel is the review surface for now)
- [x] **S4.6 Tests:** unit tests per writer, plus an opt-in real-DB test (savepoints, with an independent connection confirming nothing leaked). Acceptance: re-classify an item, see the revision, restore it, and the original text/categories are back (`itemRevisions.test.ts`, `items.history.test.ts`, `itemRevisions.realdb.test.ts` (in the CI step), client `ItemHistory.test.tsx`. **Acceptance met on a scratch database:** re-classify, see the AI revision, restore, and title/type/text/categories/tags/details are back; the restore itself can be undone; keeps 20; encrypted items are never recorded; deleting the item removes its history) <!-- done: 2026-12-01 -->

### S5 — Topic pages (gap 4; after S1, S2 and S4)
- [x] **S5.1 Design note first (no code):** a topic page is a derived `note` with `structured.topicPage = {scope: {kind: category|tag|entity, id}, sourceIds, generatedAt, model, stale}`, `derived_from` links to its sources, every line ending in `[n]`, unreviewed until approved. Write it into CLAUDE.md as "planned" and get a yes (**written in CLAUDE.md "Topic pages (Phase 11, S5)"; the user said yes to all three decisions on 2026-12-01 (approve-before-Ask, local limits 12 x 800, never automatic). Two corrections to this line: `derived_from` is a single parent, so sources go in `structured.topicPage.sources`; and only approved, non-stale pages become Ask sources**) <!-- done: 2026-12-01 -->
- [x] **S5.2 Generator `services/topicPage.ts`:** picks up to 25 sources for the scope; any source that fails `cloudSafe` keeps the whole call local (or is left out if the user chose a cloud provider); JSON output `sections -> lines -> {text, cites}`; "say not known, add nothing from outside" (`services/topicPage.ts`: `selectCandidates` (category, tag or entity; never pages, trashed, encrypted or password items), `planTopicPage` (local 12 x 800, cloud 25 x 1500; a cloud run leaves out non-cloud-safe notes and counts them; a local run keeps them, pins the call local and marks the page `localOnly`), `estimateTopicPage`, `generateTopicPage` (stages reading / writing / checking, cancel signal, JSON mode, provider errors thrown). **Does not save anything yet: saving and the job are S5.4.** Real SQL checked on a scratch database) <!-- done: 2026-12-01 -->
- [x] **S5.3 Verifier (pure, tested, like `verifyPlaces`):** drop any line with no valid citation or whose cited source shares no key terms with it; return the dropped count; tests include an invented line and a wrong citation (`services/topicPageVerify.ts`, pure: drops a line with no citation, a citation that does not exist, or a cited source that shares fewer than 2 content words / 40% of the line's words; collapses repeats; fewer than 3 surviving lines is "not enough"; `renderTopicPage` writes Markdown with `[n]` and the sources actually cited. Tests include an invented line and a wrong citation) <!-- done: 2026-12-01 -->
- [x] **S5.4 Job:** an `ingest_jobs` row of kind `topic-page` through `actionJobs`; one AI job at a time, cancellable, stage text; `POST /api/topics/generate {scope}` returns 202 `{jobId}` (`topicPageSave.ts`, `topicPageJob.ts`, `routes/topics.ts`: `POST /api/topics/estimate` (read-only, calls no model) and `POST /api/topics/generate {scope, provider?}` -> 202 `{jobId}`, 409 while another AI job runs; job kind `topic-page` joined `AI_JOB_KINDS` (so it is cancellable and counted in "one AI job at a time"); stages reading / writing / checking / saving; "not enough" or "no sources" completes with `found:false` + `reason` and saves nothing. The page is a `note` titled `Topic: <name>`, tags `topic-page` (+ `local-only` when a source needs it), `reviewed = false`; one item per `scopeKey`, so generating again rewrites it in place through `trackRevision` (old text in history), resets it to unreviewed, keeps the user's own tags and updates `local-only`. Checked on a scratch database) <!-- done: 2026-12-01 -->
- [x] **S5.5 Regeneration and staleness:** regenerating keeps the old text in history (S4); the page is flagged stale when its source set or a source's `updated_at` changes (`topicPageStatus.ts` + `GET /api/topics/status/:id`: computed when the page is read, no background job. Stale = a note behind the page was edited (`changed`) or left the topic (`removed`: deleted, moved, encrypted), or a note in the topic is new or edited after `generatedAt` and not behind the page (`added`); the page itself is never a candidate, and after a cloud run a new private note does not count. Regenerate already keeps the old text in history (S5.4/S4); the stale banner itself is S5.6) <!-- done: 2026-12-01 -->
- [~] **S5.6 Client:** "Build topic page" on Category, tag and entity views; the page shows clickable citations, a stale banner with Regenerate, and Approve (sets `reviewed`) (`components/topics/BuildTopicPage.tsx` on the Category page and next to each connected entity that has 2+ other items: shows what would be read (and, for cloud, what is sent and what stays home) BEFORE anything starts, then a progress bar with stage wording and Cancel via `useActionJob` (new kind `topic-page`), then opens the page; "not enough" and "no notes" are explained. `TopicPagePanel.tsx` replaces the plain text on a topic page's Item page: lines with clickable `[n]` citations, the sources list, an "AI-written, not yet approved, Ask does not use it" bar with Approve, a stale banner (edited / removed / new) with Regenerate, and how many unsupported lines were removed. **Open: there is no tag page in the app, so no button for a tag scope yet (the server and component support it); nothing here has been looked at in a browser**)
- [x] **S5.7 Ask and topic pages (per D6):** index them so Ask can use them, labelled "summary" and ranked below originals (`ragService.usableSources`: after retrieval, an ordinary item always stays; a topic page stays only when approved (`reviewed`) AND not stale (`topicPageStatus`; a failed check means no); originals first, at most 2 summaries after them; the prompt labels them "Summary (AI-written, not a note)" and the system prompt gets `SUMMARY_RULE` only when one is present; the Ask page marks summary sources. Insights, Digest and Rediscovery skip pages (a test scans their SQL); a page is never a source of another page (S5.2). **Marking:** a fact answer that cites only a summary already fails, because it cites no expected note; tested. Server 2131 tests, client 1046. The retrieval benchmark needed no change: its fixture has no pages. The 25 S1 questions are untouched: no page exists in the fixture, so Ask behaves as before) <!-- done: 2026-12-01 -->
- [x] **S5.8 Measure:** add a "with topic pages" mode for the multi-source questions to S1. Acceptance: citations on a generated page all resolve to real sources; a deliberately wrong line is dropped by the verifier (`askEvalPages.ts`, new eval mode `pages` (memory only; on by default for the synthetic run, `npm run eval:ask -- --modes pages`): one page per multi-source question, written by a stand-in writer (first sentence of each note, cited) with two deliberately bad lines each, through the REAL verifier; the approved pages join the in-memory library and the 4 multi-source questions are asked again. **Acceptance met:** all citations on generated pages resolve (0 problems), all 8 bad lines dropped. **Result, honestly: with pages 3/4 multi-source against 4/4 without** (m04 cites only the summary: the stub ignores the "prefer the notes" rule that the real system prompt carries); a page that is not approved is invisible, tested. A real model is the open question) <!-- done: 2026-12-01 -->

### S6 — Close out
- [x] **S6.1 README:** "Memex and the second-brain pattern": raw sources = items, wiki = topic pages, index = hybrid retrieval, gaps, eval, history; one honest table of what Memex does differently (a database, not plain files) (README "Memex and the second-brain pattern": a seven-row table of the pattern against Memex with what differs, plus what Memex deliberately does not do; the Ask section now mentions summaries and the gaps list) <!-- done: 2026-12-01 -->
- [x] **S6.2 Docs:** CLAUDE.md paragraphs per feature, CHANGELOG Unreleased, a pointer from `docs/ROADMAP.md` (CLAUDE.md has a section per feature (S1-S5), CHANGELOG Unreleased has one entry per feature, and `docs/ROADMAP.md` points at Phase 11 at the top) <!-- done: 2026-12-01 -->
- [x] **S6.3 Final measurement:** re-run S1 and record before/after in `docs/eval/ask-scores.md`; if a feature did not improve the numbers, say so there (final rows in `docs/eval/ask-scores.md`, real SQL on a scratch database and in memory, plus a per-feature table: **no Phase 11 feature improved the Ask score on the stub, S2 and S4 do not touch it, S3 cannot be seen by the stub, and topic pages are 3/4 against 4/4**; all of that is written there, with the live run named as what would show more) <!-- done: 2026-12-01 -->
- [x] **S6.4 Pre-push check** for personal data (eval folder, gaps text, profile text) before anything is pushed (scanned every added line of the 10 unpushed commits plus the working tree: no email address, no key or token, no local path; `server/eval/personal/questions.json` is git-ignored and only the template is tracked; the eval notes, gap and profile test texts are invented. The only name hits are the user's own public GitHub handle and landing-page domain inside TASKS_ARCHIVE text that moved there from TASKS.md, where it was already tracked. **Nothing is pushed**) <!-- done: 2026-12-01 -->

### Not doing here (on purpose)
- Replacing the database with Markdown files, or an LLM that rewrites items without approval.
- A flat `log.md` (S4 covers it inside the database).
- Exposing gaps or the profile through MCP.
- Any cloud call from the real library without the user's say-so.

---

## 🚀 Public Launch — planned 2026-11-16
Goal: Memex as a standalone, downloadable personal product (local AI or cloud AI), with a landing page at memex.jagdeepsinghvirdi.com.
Repo is PUBLIC: generic fixtures and demo data only, no personal note titles, review files or screenshots of real data.
**Status:** the colour redesign (tokens, light/dark) and the landing page are done (L7, L9). Only the layout/typography redesign is still optional.

### L2 — OpenAI (ChatGPT API) provider
- [~] **Live check with a real OpenAI key** (Settings > API keys > Test OpenAI). Everything is verified against mocks only; no key was available. Try both a reasoning model (`gpt-5.4-mini`) and a non-reasoning one. <!-- skipped by the user's choice 2026-11-18: no credits will be bought -->
      *(2026-11-18: key saved in Settings and OpenAI accepted it; all calls refused with `429 no credits remaining`, so the check is blocked on billing, not on code. Run: `cd server && npx tsx src/scripts/verifyChatProvider.ts openai gpt-5.4-mini gpt-4.1-mini` (a reasoning and a non-reasoning model; synthetic text only), then `npx tsx src/scripts/verifyEmbeddingProvider.ts openai`.)*
- [~] Custom base URL for OpenAI-compatible endpoints: **not building now**; Groq gets its own provider instead (L2b). OpenRouter / LM Studio / others: "Add if requested" in L8.

### L8 — Post-launch ideas
- [ ] More importers still open: Apple Notes (the user said "c" on 2026-11-27, so it is wanted; not started, no clean export format)
- [x] **Notion import** (`services/notionImport.ts`, `POST /api/ingest/notion`, the Notion variant of `MarkdownImportPanel` as the Notion tab of the capture dialog): reads a "Markdown & CSV" export ZIP (also ZIPs inside the ZIP, or one `.md` page) into the same `ParsedNote` the Markdown import uses, so planning, saving, the 500-note limit and the classification job are shared. Strips Notion's 32-hex ids from names, turns links between pages into plain text, drops local pictures, and in a database (a folder with a matching `.csv`) reads Tags / Created from the property lines; tags `from-notion` + the parent page/database + the row's own Tags; tables (`.csv`), pictures and hidden folders are skipped. No AI and no network in the import itself. Tests: reader, route, panel variant (synthetic pages and made-up ids only) <!-- done: 2026-12-01 -->
- [x] **Kindle highlights import** (`services/kindleImport.ts`, `POST /api/ingest/kindle`, `KindleImportPanel` as the Kindle tab of the capture dialog): parses `My Clippings.txt` (English; BOM and Windows line ends; highlights, notes, bookmarks ignored; an edited highlight keeps the longest version), one `book` item per book (tag `from-kindle`, Media > Books, structured `kindle.clips` + `highlights`), dry run first, no AI and no network. Re-importing only ADDS highlights not saved yet to the existing book, appended to its text (the user's own text is kept) as a tracked `import:kindle` change. 300 books and 1000 highlights per book per import. Tests: parser, plan/save, route, panel, and `kindleImport.realdb.test.ts` (opt-in, in the CI step; checked on a scratch database) <!-- done: 2026-12-01 -->

**Add if requested** (decided 2026-11-17: shown as roadmap, built only when someone asks): custom base URL for OpenAI-compatible endpoints (OpenRouter, LM Studio, others); the other importers and ideas above unless a user needs them; a local-only embedding set for private items (they are skipped instead).

## 🔧 Setup & Dependencies

### MarkItDown — File Ingestion (PDF, Word, PPT, Excel, Images)
**License:** MIT — microsoft/markitdown — no restrictions.

**What it does:** Converts documents to Markdown so Ollama can classify them.
Adds a "File" tab to Quick Add (drag-and-drop PDF, Word, PowerPoint, Excel, CSV, images, HTML, EPUB).

**One-time installation (requires Python 3.10+):**
```bash
pip install 'markitdown[all]'
```

**Verify install:**
```bash
markitdown --help
```

**After installing:** Restart the Memex server. Settings → Intelligence Engine will show a green "Installed" badge.

**Supported formats:** PDF · DOCX/DOC · PPTX/PPT · XLSX/XLS · CSV · JPG/PNG/GIF/WebP · HTML · JSON · XML · EPUB · TXT · MD

**How the flow works:**
1. Open Quick Add → File tab
2. Drop or browse a file
3. Click "Convert & Classify with AI" → MarkItDown converts to Markdown → Ollama classifies
4. Review the preview card (title, type, categories, tags)
5. Click "Save to Memex"

**If MarkItDown is not installed:** The File tab shows the pip install command. The server returns HTTP 503 with the install instructions.

**Server endpoints added:**
- `GET /api/ingest/markitdown/health` — returns `{ installed: true/false }` (public, no auth)
- `POST /api/ingest/file` — accepts multipart file, returns classified preview item

---

## 🧠 Dev Knowledge Capture (GitHub repos, AI prompts/skills, explainers from Instagram) — planned 2026-11-11

> **Status (2026-11-12): Phase 1 implemented** except the multi-repo caption split and the before/after classify diff
> (waiting on the baseline run). Phases 2–3 not started. Manual paste only (links + captions); no Instagram
> scraping or API. The "Verified findings" below describe the code *before* Phase 1 and are kept as history.
> **Decisions below were confirmed on 2026-11-11 ("go with your recommendations").**

### Decisions (DECIDED 2026-11-11)

### Verified findings that shape the plan
- No new `ItemType`: `item_type` is a Postgres enum; reuse `link` (293 of 725 items already).
  Avoids `CardBase.TYPE_BADGE` (`Record<ItemType,…>`), `ItemCard`/`SearchModal` switches, `SemanticGraph` colours.
- **Capture drops data on save:** `IngestPanel.handleSave` sends only title/type/content/categories/tags/
  source/sourceUrl — `structured`, `intent`, `confidence` are lost. `POST /api/items` also marks items
  `reviewed=true`. `createItem` (db/helpers.ts) and `classifyAndUpdateBatch` don't write `intent`.
- `/ingest/text|url|file|voice` and quicksave previews don't return `intent`; `CreateItemRequest` and
  `createItemSchema` have no `intent` field.
- **Classifier can't pick new leaves alone:** `normalizeCategories` maps the last AI name via flat
  `CANONICAL_MAPPING`; unmapped → parent or `['Links']` for `link`. New leaves need entries in
  `CANONICAL_LEAVES`, `CANONICAL_MAPPING`, and the `link` branch of `mapToCategories`.
  Collisions: `notes`→`Finance>Notes`, `instagram`→`Links>Instagram`, and
  `tutorial|course|design|development|programming`→bare `Tech`. Topic must beat source.
- Manual tab hardcodes `source:'manual'`; nothing is ever tagged `instagram`. No item has `source_url`
  (0 of 725) → no URL dedupe; `content_hash` is never written (CLAUDE.md is stale here).
- Instagram oEmbed in `scraper.ts` is thin/placeholder (login-walled) — the pasted caption is the real source.
- `entityService.extractAndLinkEntities` only branches on media/book/place/stock; `POST /api/items` never calls it.
  `entity_type` is a Postgres enum (person/place/organization/other) — repo→`other`, creator→`person`,
  owner→`organization` needs NO enum migration.
- `digestService.ITEM_COLS` does not select `i.intent` (always undefined there); `DigestResponse` has only `recentItems`.
- `/ingest/keep/bulk` problems to avoid: hardcodes `type='note'`/`source='keep'`, typed to `KeepNote`,
  no rate limit/size cap, job never completes if last note is empty (early return skips `completeJob`).
- Migrations: next is **018**. `migrate.ts` runs sorted, tracked in `_migrations`; `ALTER TYPE … ADD VALUE`
  must be alone in its file (runs outside txn). `schema.test.ts` drift guard: sequential numbers, every
  `CREATE TABLE` in `schema.sql`, and the "reflects all N migrations" comment must match.

---

### Phase 0 — Decisions & baseline (no code)
- [ ] Default (assumed, not explicitly confirmed): do NOT run `reprocess-bulk 'all'` until Phase 1 is verified;
      the 157 unreviewed items are the only ones exposed
      (≈580 reviewed items are already protected — `applyClassificationResult` skips reviewed)

### Phase 3 — Optional / later
- [ ] Backfill priority/intent for existing items (explicit opt-in only; all 725 are NULL intent today)
- [~] Clean stray categories (`Tech>Link`, `Courses>Tech`, `Travel>Links`, 218 bare-`Links` items) — small strays done, 72 bare-`Links` left (2026-11-25: 37 moved to Shopping / Real Estate / Courses)
      *(2026-11-15: read-only audit written, `server/src/scripts/auditStrayCategories.sql`, not yet run — needs Postgres up; no Ollama. Cleanup itself still to do.)*
      *(2026-11-15: audit run. Small strays = 6 items, all reviewed; dry-run `server/src/scripts/dryRunStrayCategoryMoves.sql` run, apply script `applyStrayCategoryMoves.sql` written, previewed, then APPLIED 2026-11-15 (6 items fixed; verified from a separate connection). Still open: the bare-`Links` items.
      *(2026-11-15: 21 of the 199 bare-`Links` items moved into hotels/restaurants/cameras/laptops/phones/cookies/stocks
      via `applyBareLinksMoves.sql` (applied; 178 remain bare). The other ~175 were NOT moved on purpose: the Gemini
      baseline misfiles them. `Tech > AI > Explainers` (30) holds generic programming courses, `Tech > AI > Tools` (20)
      holds Photoshop/VSCode/etc., `Finance > Notes` (11) holds shopping and real estate (the `notes`→`Finance>Notes`
      collision), `Tech > Specs`/`Media > Books > Technical` hold furniture/courses, and `Links > Articles/Docs/YouTube/
      Instagram` are source buckets, not topics. Fix the classifier mapping first, verify with the baseline `compare`,
      then re-map the rest.)* The 218 bare-`Links` items (180 reviewed / 38 unreviewed) need a topic mapping.)*
      *(2026-11-20: 23 more filed by `applyBareLinksMoves2.sql` (applied after a backup; ids only): 17 placeholder "YouTube Video/Short" items into `Links > YouTube`, 6 Instagram placeholders into `Links > Instagram`. **155 left**; then `applyBareLinksMoves3.sql` filed 46 programming/data/tool tutorials, courses and how-tos under `Tech` (backup first), **109 left**: real-estate and shop links, ~15 untitled items, a few personal links, tool pages (Photoshop, VSCode, Dash Plotly), and one titled just "Cook". They need a topic decision from the user, not a rule. Also 2026-11-20: `mergeFoodDuplicateCategories.sql` folded the duplicate `Food > Recipe` / `Recipes` / `Cooking` categories (4 items, all already in `Food`) into `Food` and deleted the three.)*
- [ ] If `'repo'` entity type is ever wanted: own migration file with only `ALTER TYPE entity_type ADD VALUE IF NOT EXISTS 'repo'`
      (no-txn), run before code that inserts it; update TS `EntityType` + `SemanticGraph.tsx` colours

### Risks
- **Silent re-bucketing:** new mapping keys (`ai`, `tools`, `prompts`) change every future capture; `reprocess-bulk 'all'`
  would re-map the 157 unreviewed items. Mitigate: append-only mapping changes + the Phase 0 diff.
- **GitHub pre-pass** must match only a repo URL as the main subject, not any mention of one.
- **Migrations:** 018/019 idempotent; keep numbering gapless; update `schema.sql` + count comment or `schema.test.ts` fails.
- **Re-classify clobber:** `applyClassificationResult` overwrites `intent`/categories on unreviewed items — another reason for a separate `priority`.
- **Accuracy:** a 3B local model gives vague "what it's for" on thin READMEs; a pasted caption often explains the use case better.
- **Strict-local mode** blocks the Jina fetch → bare GitHub links yield nothing useful; fall back to pasted text.
- **Existing data barely affected:** only 3 of 725 items mention GitHub/Instagram URLs.

---

## 🤖 Multi-AI Providers + 🎬 YouTube Understanding + 🍳 Recipe Extraction — planned 2026-11-11

> **Status: DONE (all three phases built, committed and released; historical plan below).** Requested by the user on 2026-11-11:
> (1) let Memex use Claude API and Gemini API as well as local Ollama;
> (2) understand, title, categorize and keep the many YouTube links already saved;
> (3) on request, extract the content of a video to explain it;
> (4) on request, extract a recipe from a video and save it as its own item.
> Findings below were verified against the code and the live DB (read-only).
> **Migration numbers:** 018/019 are reserved by the Dev Knowledge Capture plan above. Numbers below use
> `0NN` and must be assigned gaplessly in whatever order the work actually ships.
> **Decisions confirmed 2026-11-11** — see "Decisions (DECIDED …)" at the end of this section. Implementation has not started.

### Verified findings

**AI routing (`server/src/services/ai.ts`, `settings.ts`)**
- `aiChat()` supports exactly two backends: Ollama, or Claude when `use_claude=true` AND `ANTHROPIC_API_KEY` is set.
  `@anthropic-ai/sdk` is the only cloud SDK installed; no Gemini SDK (`@google/genai`) in `server/package.json`.
- The Settings UI hardcodes one cloud option (`Claude 3.5 Sonnet (Cloud)`) and a boolean `use_claude` — a single global
  switch, so there is no per-task choice (cheap bulk classification vs. smart on-demand explain).
- The Claude branch **ignores `format`** (no JSON mode), hardcodes `max_tokens: 2048`, and defaults the model to
  `claude-3-5-sonnet-20240620` (old). The classifier depends on strict JSON, so cloud classification relies on its
  parse-retry path.
- **`strict_local_mode` is enforced only in `scraper.ts`.** It is NOT checked in `aiChat()`. With `use_claude=true`
  and a key set, Claude is still called while strict-local is on. Must be fixed before any cloud provider is added.
- **Do not store API keys in the `settings` table:** `GET /api/settings` returns every row to the client (it already
  returns `bookmarklet_key`). Keys must stay in server env vars; the UI should only see "configured: yes/no".
- Embeddings always go through Ollama (`nomic-embed-text`, 768-dim pgvector). Changing the embedding provider would
  invalidate every stored vector → **keep embeddings local**; only chat/generation becomes multi-provider.
- Provenance already exists: `items.extraction_model` and versioned `item_extractions` (migration 009), so which
  provider/model produced a result can be recorded as a string (e.g. `claude:<model>`, `gemini:<model>`) with no schema change.
- Privacy exposure: the live DB holds plaintext credential-like items (now filed under `Personal > Bank`). Any cloud
  path (re-classify, insights, digest, ask/RAG) could send them off-machine. Needs an explicit guard.

**YouTube (`scraper.ts`, live DB)**
- 115 active items contain a YouTube URL (types: link 70, media 32, note 12, recipe 1); **113 of them are only a bare
  URL (<200 chars)** with titles like `YouTube Video` / `Untitled`. **0 have `source_url` set**, so the video URL
  is just text in `content` — no dedupe, no source badge.
- `extractYoutubeId` **does not recognise Shorts** (`youtube.com/shorts/<id>` → null; verified) → **14 saved links**
  fall through to the generic Jina scraper. Playlist links (0 saved) are also unhandled.
- Ingest path (`scrapeYoutube`): oEmbed title + `youtube-transcript` (unofficial package, breaks when YouTube changes).
  On any failure it returns the literal text `Transcript unavailable.` and the item is still classified on that.
  oEmbed also returns `author_name` (channel) which is discarded. No description, duration or publish date is kept.
- Nothing re-enriches the existing 113 bare links; `pendingEnrichment` only covers items that failed classification.
- Whole-transcript → classifier is untruncated in the scraper; long videos need chunk/summarise-then-classify.

**Recipes**
- There is **no `recipeParser.ts`** (CLAUDE.md is stale). Recipes only come from the classifier setting
  `type='recipe'` + `structured: RecipeData {ingredients[], steps[], servings?, prepTime?, cookTime?, cuisine?, mealType?}`.
  28 recipes exist; 19 have an `ingredients` field. Nothing links a recipe item back to a source item.

### Recommended design
- **Providers:** `ollama` (default, local), `claude`, `gemini`. One registry in `ai.ts`; `aiChat()` gains a `task`
  hint (`classify | summarize | explain | extract | ask | insight`). A per-task provider map lives in `settings`
  (`ai_provider_default`, `ai_provider_<task>`).
- **Default routing:** bulk/background work (classify, enrich, digest) stays on local Ollama (free, private, no rate limits).
  Cloud providers are opt-in per task, aimed at on-demand quality work (`explain`, `extract`, optionally `ask`).
- **Privacy rule:** a `cloudSafe(item)` guard blocks sending `type='password'`, encrypted items, and anything in
  `Personal > Bank` to a cloud provider; plus a one-time `allow_cloud_ai` consent flag. `strict_local_mode` hard-forces Ollama.
- **YouTube:** fix recognition (Shorts, `m.`, `music.`, embed, live), store the URL in `source_url` with
  `source='youtube'`, capture channel + title (+ description if obtainable), and keep the transcript out of `content`
  noise by storing a capped transcript separately (`structured.transcript`) with a flag when unavailable.
  Gemini can take a YouTube URL directly as video input (verify current API behaviour at implementation time), which would
  cover videos that have no transcript — treat as optional, cloud-only.
- **Backfill:** an explicit, user-triggered, resumable job over the 115 existing items (dry-run first, review queue,
  never overwrite reviewed items) — not automatic.
- **Explain / Extract on request:** new buttons on the Item page: *Explain this video*, *Extract recipe*.
  Results are saved on the item (`structured.explanation`) or as a **new linked item** (recipe) via a
  `derived_from` link back to the video item. User picks the provider per click (default = per-task setting).

---

### Phase B — YouTube understanding (organize what's saved + better capture)
- [ ] Optional (cloud, needs Phase A): Gemini direct-URL video understanding for transcript-less videos
- **Acceptance:** pasting any YouTube/Shorts link yields a real title, channel, category, tags and summary with `source_url` set; the backfill turns bare `YouTube Video` items into named, categorised items without touching reviewed ones.

### Risks
- **Cost & rate limits (cloud):** bulk work on cloud is billable and rate-limited — hence local default and per-task opt-in; show which provider will be used before running.
- **Privacy:** plaintext credentials exist in the DB today; without `cloudSafe` + consent a cloud re-classify/ask could upload them. Do not enable cloud before the guard ships.
- **Strict-local gap** (A0) is a live bug the moment `use_claude` is turned on.
- **Key leakage:** never put provider keys in the `settings` table (returned wholesale by `GET /api/settings`).
- **Transcript fragility:** `youtube-transcript` is unofficial; videos without captions, age-gated, removed or private will fail — backfill must report these, not fake content.
- **JSON reliability differs by provider:** Claude/Gemini need their own JSON handling; classifier's parse-retry must be tested against each.
- **Quality drift:** classifications from different providers differ; record `<provider>:<model>` in provenance and keep the existing "never overwrite reviewed" rule.
- **Backfill blast radius:** 115 items, some misfiled as `media`/`note`; always dry-run first; reviewed items are protected.
- **Migration ordering:** `derived_from` migration must take the next free number after the Dev Knowledge plan's 018/019 (and any 020 dedupe index); keep gapless.
- **Recipe hallucination:** a small model may invent steps; require "no recipe found" path and a confidence field; mark `reviewed=false`.

### Decisions (DECIDED 2026-11-11 — "go with your recommendations")
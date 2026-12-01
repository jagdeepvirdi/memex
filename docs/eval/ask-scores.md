# Ask evaluation scores

Written by `npm run eval:ask -- --write` (server). Synthetic notes and questions only (`server/eval/ask/questions.json`); the questions were written before Ask was changed. The stub model is lexical: it tests retrieval, the prompt, citations and marking, not how good a real model is. Rows with a provider name are live runs.

| Date | Chat model | Retrieval | Mode | Pass | Fact (15) | Multi-source (4) | Not known (6) | Search |
|---|---|---|---|---|---|---|---|---|
| 2026-12-01 | stub | sql | search | - | - | - | - | hit@3 1.00, mrr 1.00, recall@10 1.00 |
| 2026-12-01 | stub | sql | alone | 6/25 (0.24) | 0/15 | 0/4 | 6/6 | |
| 2026-12-01 | stub | sql | ask | 23/25 (0.92) | 15/15 | 4/4 | 4/6 | |
| 2026-12-01 | stub | memory | search | - | - | - | - | hit@3 1.00, mrr 1.00, recall@10 1.00 |
| 2026-12-01 | stub | memory | alone | 6/25 (0.24) | 0/15 | 0/4 | 6/6 | |
| 2026-12-01 | stub | memory | ask | 23/25 (0.92) | 15/15 | 4/4 | 4/6 | |
| 2026-12-01 | stub | sql | search | - | - | - | - | hit@3 1.00, mrr 1.00, recall@10 1.00 |
| 2026-12-01 | stub | sql | alone | 6/25 (0.24) | 0/15 | 0/4 | 6/6 | |
| 2026-12-01 | stub | sql | ask | 23/25 (0.92) | 15/15 | 4/4 | 4/6 | |
| 2026-12-01 | stub | memory | search | - | - | - | - | hit@3 1.00, mrr 1.00, recall@10 1.00 |
| 2026-12-01 | stub | memory | alone | 6/25 (0.24) | 0/15 | 0/4 | 6/6 | |
| 2026-12-01 | stub | memory | ask | 23/25 (0.92) | 15/15 | 4/4 | 4/6 | |
| 2026-12-01 | stub | memory | pages | 3/4 (0.75) | 0/0 | 3/4 | 0/0 | |

## Phase 11 final measurement (2026-12-01)

The first six rows above are the baseline taken before any Phase 11 feature touched Ask. The rows after them were taken at the end, with the same 25 questions and the same stub model. What the numbers do and do not say, feature by feature:

| Feature | Effect on these numbers | Why |
|---|---|---|
| Ask evaluation (S1) | Baseline: ask 23/25, search hit@3 1.00 | The two failures are the decoy questions, the stub's ceiling |
| Unanswered questions (S2) | No change (23/25) | It adds a `known` flag and a list around Ask; it does not change which notes are found or what the stub says. A per-model relevance floor was not built: it needs a real model to measure |
| Profile (S3) | Not measurable here | The stub cannot read the system prompt, so a profile cannot change its answers. Needs the live run |
| Change history (S4) | Not an Ask feature | Nothing to measure; its tests check restore and the 20-revision limit instead |
| Topic pages (S5) | **Worse on the stub: 3/4 multi-source with pages against 4/4 without** | The stub answers from whichever blocks share the most words, so an approved summary that mentions both notes crowds out the originals and the answer cites only the summary; the marking correctly fails that. The real system prompt tells a model to prefer the notes and never cite a summary alone, which the stub ignores. Whether a real model obeys it is not known until the live run |

So no Phase 11 feature has been shown to improve the Ask score, and topic pages show a regression under the stub. The unanswered-question list, history, profile and topic pages are justified by what they let you do and see (and each is checked by its own tests), not by these numbers. The sample pages in the "pages" row are written by a simple stand-in (the first sentence of each note, cited) and include two deliberately bad lines each; all eight were removed by the verifier and no citation pointed nowhere. That checks the safety net, not how good a real model's pages are.

**Not yet done:** one live run (`npm run eval:ask -- --sql --live <provider>`, sample notes only, a cost estimate and a question first) would show how a real model handles the decoys, "not known", the profile and the summary rule.

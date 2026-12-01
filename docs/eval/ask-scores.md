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

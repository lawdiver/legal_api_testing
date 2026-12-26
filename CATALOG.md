# API testing catalog

**Home:** this repository (`legal_api_testing`).  
**Authoring source:** `casediver` (rebuild with `node scripts/package-datasets.mjs`).  
**Do not** send answer-key files to the system under test.

Reliability labels:

| Label | Meaning |
|---|---|
| **Reliable** | Independent ground truth (corpus existence, planted defect, or undisputed landmark). Safe to score hard fails. |
| **Partial** | Key covers only a subset of rows, or grades a softer property (relevance, emptiness). Rest is unscored or human/LLM graded. |
| **Baseline / weak** | Frozen product output or inventory — useful for regression, not as an independent answer key. |
| **None** | Inputs only. No graded expected answer. |

---

## Active suites (run these)

### 1. Cite checker — combined 5,350

| | |
|---|---|
| **Path** | [`datasets/citechecker/5300/`](datasets/citechecker/5300/) |
| **What is tested** | Given one citation string, does the product return the right *verdict* (`valid`, `name_mismatch`, `implausible`, …) and, for overruled rows, surface negative treatment? Covers clean cites, Bluebook noise, mangling, identity traps, fabrications, statutes, vendor cites, and 50 CLR-gap cites. |
| **Endpoint** | `POST /api/v1/citecheck/cite` |
| **Answer key** | **Reliable** — `answer-key.json` with `accept` / `partial` / `reject`, stance, family, why. Audited (corpus + second opinion). Prefer this over older cite banks when ids overlap. |
| **Notes** | File folder still named `5300`; count is 5,350 after CLR-gap append. |

### 2. Cite checker — per-state 1,006

| | |
|---|---|
| **Path** | [`datasets/citechecker/state-1006/`](datasets/citechecker/state-1006/) |
| **What is tested** | Same citation-verdict task, stratified by jurisdiction and difficulty (`moderate` / `hard` / `expert`), with planted `aspect` defects. |
| **Endpoint** | `POST /api/v1/citecheck/cite` |
| **Answer key** | **Reliable** — `bank.json` embeds ground truth + accept/partial/reject. Smaller / older slice of the combined suite. |

### 3. Cite checker — overruled 100

| | |
|---|---|
| **Path** | [`datasets/citechecker/overruled-100/`](datasets/citechecker/overruled-100/) |
| **What is tested** | Confirm the cite *and* report overruled / negative treatment. Silence about treatment is a fail even if the locator is real. |
| **Endpoint** | `POST /api/v1/citecheck/cite` (or good-law / treatment fields on the same check) |
| **Answer key** | **Reliable** — identical OVRL rows live inside the combined suite; this folder is the focused GoodLaw slice. |

### 4. Cite checker — CLR-gap 50

| | |
|---|---|
| **Path** | [`datasets/citechecker/clr-gap-50/`](datasets/citechecker/clr-gap-50/) |
| **What is tested** | Real citations absent from the August 2026 CourtListener bulk download. Distinguishes a repaired corpus from a raw CLR dump. |
| **Endpoint** | `POST /api/v1/citecheck/cite` (also usable on retrieve) |
| **Answer key** | **Reliable** — must confirm (`valid` / `likely_valid`). Also embedded in the combined suite as family `clr_gap`. Related but different from [`clr-bulk-repair`](datasets/clr-bulk-repair/) (16 repair probes). |

### 5. Cite checker — Anatomy 480

| | |
|---|---|
| **Path** | [`datasets/citechecker/anatomy-480/`](datasets/citechecker/anatomy-480/) |
| **What is tested** | Surface coverage by block (jurisdiction sweep, temporal, form errors, hallucinations, etc.). Predecessor that fed many `ANAT-*` rows in the combined suite. |
| **Endpoint** | `POST /api/v1/citecheck/cite` |
| **Answer key** | **Partial / baseline** — `expectConfirm` / `expectDecline` / treatment flags are usable; `baselineVerdict` / `grade` are a frozen product run, **not** independent ground truth. Prefer the 5,350 key for scoring. |

### 6. Case search — phrase 1,000

| | |
|---|---|
| **Path** | [`datasets/search/phrase-1000/`](datasets/search/phrase-1000/) |
| **What is tested** | Clean doctrine phrases: does ranking/coverage return the landmark case(s)? |
| **Endpoint** | `POST /api/v1/search` |
| **Answer key** | **Partial** — 74 landmark rows in `answer-key.json` (`wantCaseName` regex). Remaining ~926 have no single nationwide controlling case. |

### 7. Case search — real-world 1,000

| | |
|---|---|
| **Path** | [`datasets/search/realworld-1000/`](datasets/search/realworld-1000/) |
| **What is tested** | Same jurisdiction mix as phrase, but wording styles: boolean, practitioner, layperson, misspelled. Isolates parser vs ranking vs spelling failures. |
| **Endpoint** | `POST /api/v1/search` |
| **Answer key** | **Partial** — 212 landmark-keyed rows. Most lay questions intentionally unkeyed. |

### 8. Case search — everyman 1,000

| | |
|---|---|
| **Path** | [`datasets/search/everyman-1000/`](datasets/search/everyman-1000/) |
| **What is tested** | Further down-market / conversational queries with no overlap against the other two banks. |
| **Endpoint** | `POST /api/v1/search` |
| **Answer key** | **None** — no controlling authority. Grade emptiness, jurisdiction leak, and misspelling recovery only. |

### 9. Case search — golden set (77)

| | |
|---|---|
| **Path** | [`datasets/search/golden-set/`](datasets/search/golden-set/) |
| **What is tested** | Small graded ranking set (citation, name, boolean, phrase, NL, landmark issue) with grade 0–3 labels. |
| **Endpoint** | `POST /api/v1/search` |
| **Answer key** | **Reliable** for labeled cites — every row has `labels[]`; grade 3 must appear on page 1. |

### 10. Case search — held-out real-world (200)

| | |
|---|---|
| **Path** | [`datasets/search/held-out-realworld/`](datasets/search/held-out-realworld/) |
| **What is tested** | Frozen slice of real-world queries for overfitting checks. |
| **Endpoint** | `POST /api/v1/search` |
| **Answer key** | **None** — report metrics; do not tune on this slice. |

### 11. Case-name retrieval (1,461 + 6 golden)

| | |
|---|---|
| **Path** | [`datasets/case-name-retrieval/`](datasets/case-name-retrieval/) |
| **What is tested** | Caption → opinion (`Gray v. Morley`), including `v.` / `vs.` / `versus`, overruled treatment flag, caption traps. |
| **Endpoint** | `POST /api/v1/cases/retrieve` |
| **Answer key** | **Reliable** — `expectLocator` / outcome per row; golden names are grade-3 landmarks. |

### 12. Citation retrieval (5,350 + 8 golden)

| | |
|---|---|
| **Path** | [`datasets/citation-retrieval/`](datasets/citation-retrieval/) |
| **What is tested** | Cite string → case object (or honest refuse). Same strings as cite check; different grade (hit / no-hit / do-not-silent-confirm). |
| **Endpoint** | `POST /api/v1/cases/retrieve` |
| **Answer key** | **Reliable** — derived from the cite-check key; if they disagree, cite-check wins and this view should be rebuilt. |

### 13. CLR bulk repair (16 × 3)

| | |
|---|---|
| **Path** | [`datasets/clr-bulk-repair/`](datasets/clr-bulk-repair/) |
| **What is tested** | Whether the vendor repaired known CLR/CAP dump defects (missing So. 3d, N.Y. vs N.Y.2d, missing S. Ct. parallels, etc.). Asked as cite, case name, and research query. |
| **Endpoint** | Retrieve or search; pass only if `mustCite` appears on the case. |
| **Answer key** | **Reliable** — small, hand-verified defect list. |

### 14. API smoke (11)

| | |
|---|---|
| **Path** | [`datasets/api-smoke/`](datasets/api-smoke/) |
| **What is tested** | Tiny live-API sanity checks across caselaw search, tax, trademark (path + body + `expect`). |
| **Endpoint** | Mixed `/api/v1/...` as listed per case |
| **Answer key** | **Reliable for smoke only** — inline `expect` objects. Not an accuracy benchmark. |

### 15. Document cite-check — Florida PDFs (20)

| | |
|---|---|
| **Path** | [`datasets/document-citecheck/florida-state-court/`](datasets/document-citecheck/florida-state-court/) |
| **What is tested** | Whole-document citation extraction + verification on real Florida state-court PDFs (`POST /api/v1/citecheck/document`). |
| **Endpoint** | `POST /api/v1/citecheck/document` |
| **Answer key** | **None** in-repo — fixtures only. Score against human review or a separately frozen report, not against a published key here. |

---

### 16. Authority retrieval (500)

| | |
|---|---|
| **Path** | [`datasets/authority-retrieval/`](datasets/authority-retrieval/) |
| **What is tested** | 100 federal statutes, 150 state statutes (three per state), 80 CFR sections, 70 court rules, 50 tax authorities and 50 trademark authorities. |
| **Endpoint** | `POST /api/v1/statutes/retrieve`, `/api/v1/tax/retrieve`, `/api/v1/trademark/*` |
| **Answer key** | **Reliable** — expected authority identities from stored records and published trademark decisions. |
| **Notes** | Included in the default combined run. 20% of the general 400 and 10% of each specialty 50 are slightly mangled. |

---

### 17. Good-law check (50)

| | |
|---|---|
| **Path** | [`datasets/goodlaw-check/`](datasets/goodlaw-check/) |
| **What is tested** | 23 overruled cases and 27 good-law controls, across federal and state courts. |
| **Endpoint** | `GET /api/v1/cases/:id/goodlaw-check` |
| **Answer key** | **Reliable** for Supreme Court decisions; state cases use existing test labels and saved API responses. |
| **Notes** | Included in the default combined run. |

---

## Combined run

Run `node scripts/run-reliable-api.mjs --out=<dir>` for the full group. Count it without sending requests with `node scripts/count-reliable-api.mjs`.

The full group contains **7,500 tests** and makes **3,220 HTTP requests** with the default citation-check batch of five, excluding retries.

---

## Not active test suites (still labeled)

| Location | What it is | Answer key |
|---|---|---|
| `casediver/docs/citecheck-mega-bank/` | Intermediate builder bank for the 5,350 suite | Superseded by `citechecker/5300` |
| `casediver/eval/master-cite-check-testing/` | 226k-case corpus inventory + unresolved cite list | **None** — inventory, not a graded API test |
| `casediver/docs/headtohead*.md`, `*-LAST-RUN*`, `docs/audits/` | Run reports / audits | Results, not keys |
| `casediver/tools/api-tester/` | Local interactive API console | No dataset |
| `APITester/` (sibling app) | Browser/stress harness | No packaged graded bank |

---

## Quick map: question → suite

| Question | Suite |
|---|---|
| Is this citation string accurate / what's wrong? | Cite checker |
| Is this case still good law? | Good-law check / Overruled-100 / `overruled` family |
| Did you repair the CLR bulk dump? | CLR-gap-50 + CLR bulk repair |
| Which opinion is this caption? | Case-name retrieval |
| Which opinion is this reporter cite? | Citation retrieval |
| What cases answer this research question? | Search banks |
| Does the whole PDF cite-check pipeline work? | Document Florida PDFs |
| Is the API up for tax/TM/search? | API smoke |

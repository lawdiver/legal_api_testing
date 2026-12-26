# Legal API testing

**This repo is the single home for LawDiver / legal-API testing datasets.**  
Authoring copies may still live under `casediver`; rebuild here with `node scripts/package-datasets.mjs`.

Every suite splits **inputs** (what you send) from **answer keys** (what a correct product returns). Do not send the answer-key files to the system under test.

**Start here:** [`CATALOG.md`](CATALOG.md) — every suite, what it actually tests, and whether the answer key is reliable.

| Suite | What you send | Cases | Answer key reliability |
|---|---|---:|---|
| [Cite checker](datasets/citechecker/README.md) | A citation string | 5,350 + slices | Reliable (Anatomy 480 = partial) |
| [Search](datasets/search/README.md) | A research query | 3,000 + 77 + 200 held-out | Partial / reliable golden / none |
| [Case-name retrieval](datasets/case-name-retrieval/README.md) | A case caption | 1,461 + 6 landmarks | Reliable |
| [Citation retrieval](datasets/citation-retrieval/README.md) | A citation string | 5,350 + 8 landmarks | Reliable |
| [CLR bulk repair](datasets/clr-bulk-repair/README.md) | Cite, name, or query | 16 × 3 | Reliable |
| [API smoke](datasets/api-smoke/README.md) | Path + body | 11 | Smoke expects only |
| [Document cite-check](datasets/document-citecheck/README.md) | Florida PDFs | 20 | None (fixtures) |
| [Authority retrieval](datasets/authority-retrieval/README.md) | Statute, regulation, court rule, tax or trademark identifier | 500 | Reliable |
| [Good-law check](datasets/goodlaw-check/README.md) | Case id | 50 | Reliable / partial |

Counts and family totals are in [`datasets/manifest.json`](datasets/manifest.json).

The default combined run (`node scripts/run-reliable-api.mjs --out=<dir>`) is the **7,500-check** group: **7,500 tests**, sent in **3,220 HTTP requests**, with citation checks batched five per call and retries excluded. Run `node scripts/count-reliable-api.mjs` to print the current counts.

## How to send a row

The datasets are product-agnostic. Swap the URL if you are testing a different API. The field you send is always `query` (or `citation` for cite check).

**Cite check** — `datasets/citechecker/5300/inputs.json`

```http
POST /api/v1/citecheck/cite
Content-Type: application/json

{ "citations": ["Gray v. Morley, 460 Mich. 738 (Mich. 1999)"] }
```

Score the returned verdict against `accept` / `partial` / `reject` on the matching `id` in `answer-key.json`.

**Search** — `datasets/search/phrase-1000/queries.json` (same shape for `realworld-1000` and `everyman-1000`)

```http
POST /api/v1/search
Content-Type: application/json

{
  "query": "summary judgment genuine dispute of material fact",
  "searchType": "auto",
  "limit": 10,
  "jurisdiction": { "type": "all_federal" }
}
```

**Case name or citation retrieval** — `datasets/case-name-retrieval/inputs.json` or `datasets/citation-retrieval/inputs.json`

```http
POST /api/v1/cases/retrieve
Content-Type: application/json

{ "query": "Gray v. Morley" }
```

A hit should name that case and carry the locator in the answer key (`460 Mich. 738`). A did-you-mean list is a hit only when the expected case is on it. A confident hit on a different case is a miss.

## What each suite is for

They are not copies of the same test.

- **Cite checker** asks "is this citation accurate, and what is wrong with it?" A perfect Bluebook cite, a real cite with a typo, a real locator wearing the wrong caption, an overruled case, and a fabricated case are different questions. Confirming an overruled case without saying it was overruled is a failure even though the locator is real.
- **Search** asks "given a legal question, did the right cases come back?" The three banks of 1,000 use the same jurisdiction mix and change only the wording: clean doctrine, boolean connectors, lay questions, and typos.
- **Case-name retrieval** asks "which opinion is *Gray v. Morley*?" The query is a caption, not a research topic.
- **Citation retrieval** asks "which opinion is *460 Mich. 738*?" The query is a reporter cite. Many rows are the same strings as the cite checker, graded on whether the case comes back, not on the cite-check verdict vocabulary.
- **CLR bulk repair** asks "did this vendor repair the CourtListener bulk download, or serve it raw?" Each row is a reporter cite that was missing or mislabeled in that dump. Finding the opinion under a docket, a party name, or a cite the dump already had is a fail. The repaired reporter cite has to be on the case.

## Source

These datasets are the work product of [LawDiver](https://lawdiver.com).

The LawDiver API can be tested with the [LawDiver API tester](https://github.com/lawdiver/LawDiver_API_Tester).

The LawDiver API installation is in the [LawDiver API repository](https://github.com/lawdiver/LawDiver_api).

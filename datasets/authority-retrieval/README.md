# Authority retrieval

500 retrieval tests, each sent as one API call. The default `scripts/run-reliable-api.mjs` run includes all of them.

| Suite | Tests | Endpoint |
|---|---:|---|
| `federal-statute-retrieval` | 100 | `POST /api/v1/statutes/retrieve` |
| `state-statute-retrieval` | 150 | `POST /api/v1/statutes/retrieve` |
| `cfr-retrieval` | 80 | `POST /api/v1/statutes/retrieve` |
| `court-rule-retrieval` | 70 | `POST /api/v1/statutes/retrieve` |
| `tax-retrieval` | 50 | `POST /api/v1/tax/retrieve` |
| `trademark-retrieval` | 50 | Trademark retrieval, matter and case endpoints; statute retrieval for Lanham Act sections |

State statutes include three distinct sections from each of the 50 states. Court rules include 35 federal and 35 state rules. Tax includes 17 private letter rulings, 17 Internal Revenue Code sections and 16 Treasury regulations. Trademark includes marks by serial and registration number, matters, TMEP and TBMP sections, briefs, Lanham Act sections and Supreme Court cases.

Of the 400 general authority tests, 320 are clean and 80 (20%) are slightly mangled. Each specialty suite has 45 clean and 5 (10%) slightly mangled tests. Slight mangling changes citation formatting or wording while preserving the identifying numbers.

`inputs.json` contains only the requests. `answer-key.json` contains the expected authorities, taken from stored authority records on December 26, 2026, plus published Supreme Court trademark decisions. This dataset is authored in this repository and is preserved when other datasets are repackaged.

- **accept**: the primary result is the expected authority, with text where the endpoint delivers text.
- **partial**: the expected authority was identified, but its text was missing or incomplete.
- **reject**: no expected authority was returned as the primary result.
- **error**: transport or HTTP failure, or a missing API key.

Tax and trademark endpoints use their own keys: `LAWDIVER_TAX_KEY` or `SELF_TEST_TAX_API_KEY`, and `LAWDIVER_TM_KEY` or `SELF_TEST_TRADEMARK_API_KEY`, from the environment or `casediver/.env`.

```powershell
node scripts/run-reliable-api.mjs --out=full-run
node scripts/run-reliable-api.mjs --only=authority-retrieval --out=authority-run
node scripts/run-reliable-api.mjs --only=tax,trademark --out=specialty-run
node scripts/count-reliable-api.mjs
```

Other selectors: `authorities` (the 400 general tests), `federal-statutes`, `state-statutes`, `cfr`, `court-rules`.

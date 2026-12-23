# API smoke

Eleven small live checks packaged from `casediver/eval/cases.json`. Each row has a path, body, and an `expect` object the smoke runner asserts.

**What is tested:** endpoint wiring for caselaw search, tax retrieve/treaty, and trademark search — not accuracy at scale.

**Answer key reliability:** reliable for smoke only (inline `expect`). Not a benchmark.

# Cite checker — Anatomy 480

Predecessor CiteDiver surface-coverage bank (jurisdiction, temporal, form, hallucination, treatment blocks). Many rows were folded into the combined suite as `ANAT-*`.

| File | Role |
|---|---|
| [`inputs.json`](inputs.json) | `{ id, query }` |
| [`answer-key.json`](answer-key.json) | Expect flags + notes |
| [`bank.json`](bank.json) | Full source object |

**What is tested:** whether a cite checker covers the anatomy blocks (confirm / decline / implausible / negative treatment) described by `blockName`.

**Answer key reliability:** partial / baseline.

- Use `expectConfirm`, `expectDecline`, `expectImplausible`, `expectNegativeTreatment` as the soft key.
- `baselineVerdict` and `grade` are a frozen product run. Do not treat them as independent ground truth.
- For scored accuracy, prefer [`../5300/`](../5300/).

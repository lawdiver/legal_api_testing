# Cite checker — CLR-gap 50

Real citations that the August 2026 CourtListener bulk download does not contain under the lookup string. A product that only mirrors that dump will decline or miss them. A repaired corpus must confirm.

| File | Role |
|---|---|
| [`inputs.json`](inputs.json) / [`inputs.md`](inputs.md) | Citation strings only |
| [`answer-key.json`](answer-key.json) / [`answer-key.md`](answer-key.md) | Must confirm (`valid` / `likely_valid`) |

These 50 rows are also family `clr_gap` inside [`../5300/`](../5300/). Use this folder when you want the gap probe alone.

**Answer key reliability:** reliable (real decisions; defect is absence from the raw bulk file).

Related: [`../../clr-bulk-repair/`](../../clr-bulk-repair/) tests 16 specific *repair* defects (wrong series, missing parallel) with a `mustCite` rule — overlapping theme, different rows and grade.

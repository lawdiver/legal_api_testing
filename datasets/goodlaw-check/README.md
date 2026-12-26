# Good-law check

50 tests, each sent as one `GET /api/v1/cases/:id/goodlaw-check` request. The default `scripts/run-reliable-api.mjs` run includes all of them.

- 23 overruled cases: 15 Supreme Court decisions with the known overruling decision, and 8 state decisions. Baybutt Construction Corp. v. Commercial Union Insurance must show that Peerless Insurance Co. v. Brennon overruled it.
- 27 cases expected to remain good law: 15 Supreme Court decisions and 12 state decisions. State v. Thornton and the 2003 decision in Saratoga County Chamber of Commerce v. Pataki were corrected after reviewing their subsequent history.

Most requests use the default ordering (`recent`) and a limit of 10. Every fifth request uses `negative` ordering, and every tenth uses a limit of 50.

`inputs.json` contains only the requests. `answer-key.json` contains the expected treatment.

- **accept**: the correct case is returned. For an overruled case, the expected overruling decision is pinned as negative treatment; state cases require a pinned overruling, reversal, or equivalent negative treatment. For a good-law control, citing cases are returned without overruling or reversal.
- **partial**: negative treatment is present but does not fully match the expected result, or a good-law control has a negative citing case that is not pinned.
- **reject**: the wrong case, an empty or malformed response, missing negative treatment for an overruled case, or a pinned reversal for a good-law control.
- **error**: transport or HTTP failure.

```powershell
node scripts/run-reliable-api.mjs --only=goodlaw-check --out=goodlaw-run
```

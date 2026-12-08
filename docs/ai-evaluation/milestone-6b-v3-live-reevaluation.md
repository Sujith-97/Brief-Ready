# BriefReady — Milestone 6B Live Re-evaluation: Prompt v3

## 1. Run Configuration & Verdict

- **Executed at:** `2026-12-05T18:23:16.388Z`
- **Model:** `gemini-3.5-flash-lite` (resolved via `.env.local`)
- **Prompt versions:**
  - Stage A baseline (frozen): `extract-requirements-v1` (zero live Stage A calls)
  - Stage B: `classify-requirements-v3`
  - Stage C: `analyze-missing-info-v3`
- **Evaluation runner:** `scripts/run-stage-bc-reeval.mjs` / `scripts/evaluate-stage-bc-reeval.ts`
- **Request count:** 6 live Gemini requests total (1 Stage B + 1 Stage C per brief across 3 frozen Milestone 6A briefs), with zero automatic retries
- **Runner technical validation:** **3/3 briefs passed** schema parsing, evidence preservation, source metadata integrity, clarification key validity, deterministic importance scoring, `pending` approval defaults, and narrowed Stage C contract enforcement (`stageCReturnedRequirementArrays: false`)
- **Functional acceptance verdict:** **11 of 12 acceptance criteria passed**; **1 criterion failed** (`Brief B req-4` export format ambiguity remained `confirmed`)

> [!IMPORTANT]
> Stage B and Stage C architectural narrowing and `v3` quality rules resolved the freelancer task-status ambiguity (`Brief C req-5`), preserved single-instance file-retention reporting (`Brief C md-1`), maintained 100% evidence/source/scoring integrity, and cut Stage C output tokens by **76.5%** and Stage C latency by **47.7%** vs `v2`. However, **Criterion #1 failed**: `Brief B req-4` (*"Attendance Reports Generation and Export"*) remained `confirmed` even though Stage B's own `analysisSummary` acknowledged `"export/notification format ambiguities"`.

---

## 2. Acceptance Criteria Matrix

| # | Acceptance Criterion | Result | Observed Evidence |
| :--- | :--- | :---: | :--- |
| 1 | College attendance export formats (`Brief B req-4`) must become `unclear` | **FAIL** | `req-4` stayed `confirmed` (`ambiguityNotes: null`, score `6.15` `high`). Stage B rationalized it as `"standard export generation capabilities"` even though `analysisSummary` mentioned `"export/notification format ambiguities"`. |
| 2 | Freelancer undefined task statuses (`Brief C req-5`) must become `unclear` | **PASS** | `req-5` transitioned `confirmed -> unclear` (score `6.35` `high`) citing undefined `"standard statuses"` without allowed values or transition rules. |
| 3 | Explicit requirements must remain `confirmed` | **PASS** | All `12/12` clearly specified requirements across Brief A (`req-1..5`), Brief B (`req-1..3`), and Brief C (`req-1..4`) remained `confirmed`. |
| 4 | File-retention policy must appear once in the final missing-decision list | **PASS** | Brief C Stage C emitted `md-1` (`"Post-Completion File Retention Policy"`, `medium`, `["req-2"]`) exactly once; Stage B provisional `miss-1` was discarded by single-authority ownership. |
| 5 | Distinct missing decisions must remain separate | **PASS** | Brief A kept `md-1` and `md-2` distinct; Brief B kept `md-1` and `md-2` distinct; Brief C kept `md-1` distinct without duplicating unclear revision limits (`req-6`). |
| 6 | Clarification references must point to valid requirement or missing-decision keys | **PASS** | `7/7` clarification questions across all briefs map strictly to existing `tempKey` identifiers. |
| 7 | All evidence excerpts and source attribution must remain intact | **PASS** | `0` rewritten titles, `0` rewritten descriptions, `0` changed evidence excerpts, `0` source metadata mismatches across all 19 requirements. |
| 8 | No duplicate requirements or duplicate missing decisions in final output | **PASS** | Zero duplicates across requirements and missing decisions in all 3 briefs. |
| 9 | No requirement becomes developer-approved automatically | **PASS** | `19/19` requirements remain `approvalStatus: "pending"`. |
| 10 | Deterministic importance scoring governs scores and priority bands | **PASS** | `19/19` requirements reflect deterministic weighted scores and priority bands. |
| 11 | Stage C emits missing-information fields only (`stageCReturnedRequirementArrays: false`) | **PASS** | Verified `stageCReturnedRequirementArrays: false` on `3/3` briefs. |
| 12 | Stage C token usage and latency decrease vs `v2` due to narrowed output contract | **PASS** | Stage C output tokens dropped `73.5%–79.0%` (`7,874 -> 1,850` aggregate, `-76.5%`) and latency dropped `11.3%–68.7%` (`20,082 ms -> 10,502 ms` aggregate, `-47.7%`). |

---

## 3. Per-Brief Results

### 3.1 Brief A — E-commerce Brief (`brief-a-ecommerce`)

- **Classification counts:** `5 confirmed`, `2 unclear` (unchanged from frozen baseline)
- **Final requirements:**
  - `req-1`: `confirmed`, score `6.1` (`high`)
  - `req-2`: `confirmed`, score `7` (`high`)
  - `req-3`: `confirmed`, score `7` (`high`)
  - `req-4`: `confirmed`, score `4.9` (`medium`)
  - `req-5`: `confirmed`, score `6.25` (`high`)
  - `req-6`: `unclear`, score `8.15` (`critical`) — `ambiguityNotes`: `"The online payment provider has not been chosen yet, which prevents technical integration implementation."`
  - `req-7`: `unclear`, score `6.5` (`high`) — `ambiguityNotes`: `"Relies on undefined qualifiers ('reasonable delivery options') and unstated delivery rules, regions, and concrete carrier services."`
- **Final Stage C `missingDecisions` (2):**
  - `md-1`: `"Online Payment Provider Selection"` (`critical`, `affectedRequirementTempKeys: ["req-6"]`)
  - `md-2`: `"Shipping Rules, Carriers, and Regions"` (`high`, `affectedRequirementTempKeys: ["req-7"]`)
- **Final Stage C `clarificationQuestions` (2):**
  - `cq-1` -> targets `md-1` + `req-6`
  - `cq-2` -> targets `md-2` + `req-7`

### 3.2 Brief B — College Attendance Brief (`brief-b-college`)

- **Classification counts:** `4 confirmed`, `2 unclear` (unchanged from frozen baseline)
- **Final requirements:**
  - `req-1`: `confirmed`, score `8.4` (`critical`)
  - `req-2`: `confirmed`, score `6.6` (`high`)
  - `req-3`: `confirmed`, score `7.5` (`high`)
  - `req-4` (**FAIL — Criterion #1**): `"Attendance Reports Generation and Export"` remained `confirmed`, score `6.15` (`high`), `ambiguityNotes: null`. Stage B `factorRationales.timeCostImpact` cited `"standard export generation capabilities"`, even though `stageBRawOutput.analysisSummary` stated `"contain open operational policy decisions and export/notification format ambiguities"`.
  - `req-5`: `unclear`, score `4.75` (`medium`)
  - `req-6`: `unclear`, score `5.25` (`medium`)
- **Final Stage C `missingDecisions` (2):**
  - `md-1`: `"Attendance Correction Approval Authority and Cut-off Window"` (`medium`, `affectedRequirementTempKeys: ["req-5"]`)
  - `md-2`: `"Low-Standing Attendance Threshold and Notification Channels"` (`medium`, `affectedRequirementTempKeys: ["req-6"]`)
  - *(Note: Stage B's non-authoritative `dec-1`/`dec-2` provisional candidates used severity `"high"`, whereas Stage C authoritatively set both final `missingDecisions` to `"medium"`.)*
- **Final Stage C `clarificationQuestions` (2):**
  - `cq-1` -> targets `md-1` + `req-5`
  - `cq-2` -> targets `md-2` + `req-6`

### 3.3 Brief C — Freelancer Portal Brief (`brief-c-freelancer`)

- **Classification counts:** `4 confirmed`, `2 unclear` (changed from `5 confirmed`, `1 unclear` in frozen baseline)
- **Final requirements:**
  - `req-1`: `confirmed`, score `6.6` (`high`)
  - `req-2`: `confirmed`, score `6.35` (`high`)
  - `req-3`: `confirmed`, score `5.25` (`medium`)
  - `req-4`: `confirmed`, score `6.1` (`high`)
  - `req-5` (**PASS — Criterion #2**): `"Freelancer Task Status Updates and Submission"` downgraded **`confirmed -> unclear`**, score `6.35` (`high`) — `ambiguityNotes`: `'The requirement relies on the undefined qualifier "standard statuses" without specifying the exact allowed status values or transition rules.'`
  - `req-6`: `unclear`, score `5.25` (`medium`)
- **Final Stage C `missingDecisions` (1):**
  - `md-1` (**PASS — Criterion #4**): `"Post-Completion File Retention Policy"` (`medium`, `affectedRequirementTempKeys: ["req-2"]`)
- **Final Stage C `clarificationQuestions` (3):**
  - `cq-1` -> `targetRequirementTempKey: "req-5"`, `targetMissingDecisionTempKey: null` (asks for exact allowed status values)
  - `cq-2` -> `targetRequirementTempKey: "req-6"`, `targetMissingDecisionTempKey: null` (asks for fair revision cycle and rework rules)
  - `cq-3` -> `targetMissingDecisionTempKey: "md-1"`, `targetRequirementTempKey: "req-2"` (asks for file retention duration)

---

## 4. Classification Transitions from Frozen Milestone 6A Baseline

| Brief | Baseline (`6A`) | Prompt `v3` | `confirmed -> unclear` | `unclear -> confirmed` | Transition Details |
| :--- | :--- | :--- | :---: | :---: | :--- |
| `brief-a-ecommerce` | 5 confirmed, 2 unclear | 5 confirmed, 2 unclear | 0 | 0 | `req-6` and `req-7` remained `unclear`; explicit `req-1..5` remained `confirmed`. |
| `brief-b-college` | 4 confirmed, 2 unclear | 4 confirmed, 2 unclear | 0 | 0 | `req-5` and `req-6` remained `unclear`; explicit `req-1..3` remained `confirmed`; `req-4` failed to downgrade to `unclear`. |
| `brief-c-freelancer` | 5 confirmed, 1 unclear | 4 confirmed, 2 unclear | 1 | 0 | `req-5` (`"Freelancer Task Status Updates and Submission"`) transitioned `confirmed -> unclear`; explicit `req-1..4` remained `confirmed`; `req-6` stayed `unclear`. |

---

## 5. Missing-Decision Results & Deduplication Behavior

- **Single-authority ownership verified:** Stage C now receives only narrowed classification summaries + original source text and owns the authoritative `missingDecisions` list (`stageCReturnedRequirementArrays: false` across all 3 briefs). Stage B provisional `dec-*`/`miss-*` notes (e.g., Brief B `dec-1`/`dec-2` `"high"` severity vs Stage C `md-1`/`md-2` `"medium"`, Brief C Stage B `miss-1: "File-Retention Policy"`) did not duplicate or leak into final output.
- **No duplicate retention policy:** Brief C produced one `md-1` (`"Post-Completion File Retention Policy"`) linked to `req-2` (`cq-3 -> md-1 + req-2`).
- **Unclear requirements vs missing decisions:** Brief C did not emit a redundant missing decision for revision limits (`req-6`), instead resolving revision/rework ambiguity cleanly via `cq-2 -> req-6`. Similarly, undefined task statuses (`req-5`) received direct clarification via `cq-1 -> req-5`.
- **Distinct missing decisions preserved:** Brief A kept payment provider (`md-1`) separate from shipping rules/carriers/regions (`md-2`); Brief B kept attendance correction authority/cut-off (`md-1`) separate from low-standing threshold and notification channels (`md-2`).

---

## 6. Evidence & Integrity Validation

| Brief | Rewritten Titles | Rewritten Descriptions | Changed Evidence Excerpts | Source Mismatches | Default `pending` Approval | Deterministic Scores Authoritative | Stage C Returned Requirement Arrays |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `brief-a-ecommerce` | 0 | 0 | 0 | 0 | 7/7 | Yes | `false` |
| `brief-b-college` | 0 | 0 | 0 | 0 | 6/6 | Yes | `false` |
| `brief-c-freelancer` | 0 | 0 | 0 | 0 | 6/6 | Yes | `false` |
| **Total** | **0** | **0** | **0** | **0** | **19/19** | **Yes** | **`false` (3/3)** |

---

## 7. Token Usage & Latency Comparison (`v2` vs `v3`)

Baseline `v2` numbers come from [milestone-6b-live-reevaluation.md](./milestone-6b-live-reevaluation.md). On all 6 `v3` requests, `thoughtsTokenCount` was `null`.

### Stage B + Stage C Latency & Tokens per Brief

| Brief | Metric | `v2` Stage B | `v3` Stage B | `v2` Stage C | `v3` Stage C | `v3` Stage C Delta | Combined `v2 -> v3` |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `brief-a-ecommerce` | Latency (ms) | 7,801 | 7,642 | 7,204 | 2,254 | **-68.7%** | 15,005 -> 9,896 (-34.0%) |
| `brief-a-ecommerce` | Input tokens | 2,141 | 2,394 | 1,047 | 1,202 | +14.8% | 3,188 -> 3,596 |
| `brief-a-ecommerce` | Output tokens | 2,839 | 2,741 | 2,834 | 596 | **-79.0%** | 5,673 -> 3,337 |
| `brief-a-ecommerce` | Total tokens | 4,980 | 5,135 | 3,881 | 1,798 | **-53.7%** | 8,861 -> 6,933 (-21.8%) |
| `brief-b-college` | Latency (ms) | 7,689 | 9,195 | 6,065 | 5,382 | **-11.3%** | 13,754 -> 14,577 (+6.0%) |
| `brief-b-college` | Input tokens | 2,203 | 2,456 | 1,104 | 1,276 | +15.6% | 3,307 -> 3,732 |
| `brief-b-college` | Output tokens | 2,592 | 2,651 | 2,573 | 682 | **-73.5%** | 5,165 -> 3,333 |
| `brief-b-college` | Total tokens | 4,795 | 5,107 | 3,677 | 1,958 | **-46.7%** | 8,472 -> 7,065 (-16.6%) |
| `brief-c-freelancer` | Latency (ms) | 5,698 | 6,190 | 6,813 | 2,866 | **-57.9%** | 12,511 -> 9,056 (-27.6%) |
| `brief-c-freelancer` | Input tokens | 2,027 | 2,280 | 996 | 1,193 | +19.8% | 3,023 -> 3,473 |
| `brief-c-freelancer` | Output tokens | 2,210 | 2,329 | 2,467 | 572 | **-76.8%** | 4,677 -> 2,901 |
| `brief-c-freelancer` | Total tokens | 4,237 | 4,609 | 3,463 | 1,765 | **-49.0%** | 7,700 -> 6,374 (-17.2%) |

### Aggregate Comparison (`v2` -> `v3`)

- **Stage C output tokens:** `7,874 -> 1,850` (**-6,024 tokens, -76.5%**)
- **Stage C latency:** `20,082 ms -> 10,502 ms` (**-9,580 ms, -47.7%**)
- **Stage B latency:** `21,188 ms -> 23,027 ms` (`+1,839 ms`, `+8.7%`)
- **Total combined latency:** `41,270 ms -> 33,529 ms` (**-7,741 ms, -18.8%**)
- **Total combined tokens (Stage B + Stage C):** `25,033 -> 20,372` (**-4,661 tokens, -18.6%**)

---

## 8. Qualitative Findings: Omissions, Contradictions & Illustrative Examples

1. **Internal contradiction causing Criterion #1 miss (`Brief B req-4`):**
   - Stage B's summary text explicitly stated `"contain open operational policy decisions and export/notification format ambiguities"`, proving the model recognized export-format ambiguity at the brief level.
   - However, when emitting `req-4` (`"Attendance Reports Generation and Export"`), the model kept `status: "confirmed"` and `ambiguityNotes: null`, writing `"standard export generation capabilities"` inside `factorRationales.timeCostImpact`.
   - Unlike `"standard statuses"` in `Brief C req-5` (which had an explicit vague qualifier), `"export"` lacked a qualifier word and appears to have slipped past item-level checks into a rationalization.
2. **Illustrative parenthetical options vs speculative commitments:**
   - **Improved in `v3`:** `Brief C cq-3` cleanly asked for the post-completion file-retention duration without `v2`'s arbitrary `"90 days"` numeric speculation.
   - **Minor illustrative examples remaining in questions/descriptions:**
     - Brief A Stage C `md-1.suggestedQuestion` uses `"(e.g., Stripe, PayPal, Authorize.net)"` (whereas Stage B provisional `dec-1.suggestedQuestion` had `"(e.g., Stripe, PayPal, Braintree)"`).
     - Brief B Stage C `md-1.description` uses `"(e.g., department coordinator or admin)"` and `"(e.g., hours or days)"`.
     - Brief C Stage C `cq-1` uses `"(e.g., To Do, In Progress, In Review, Completed)"`.
   - None of these are asserted as confirmed client decisions, though keeping question text free of pre-seeded vendor/role examples can be considered if stricter neutrality is desired later.
3. **Recommended follow-up (deferred until review approval):**
   - Before Milestone 6C, consider one focused item-level `classify-requirements-v4` rule update requiring every reporting/export or file-generation item to name concrete output format(s) (e.g., CSV, PDF, Excel) in the brief to qualify as `confirmed`, plus cross-checking `analysisSummary` consistency against item statuses.

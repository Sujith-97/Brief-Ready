# BriefReady — Milestone 6B: Live Classification Evaluation

**Model Evaluated:** `gemini-3.5-flash-lite` (configured via `GEMINI_MODEL` in `.env.local`)  
**Prompt Version:** `classify-requirements-v1` ([`src/prompts/classify-requirements.ts`](../../src/prompts/classify-requirements.ts))  
**Baseline Input:** Frozen Milestone 6A extraction candidates (`extract-requirements-v1`) in [`milestone-6a-extractions.json`](../../tests/fixtures/ai-evaluation/milestone-6a-extractions.json)  
**Execution Timestamp:** `2026-12-05T17:59:51.538Z`  
**Evaluation Mode:** Single-pass Stage B classification via [`buildClassificationPromptParts`](../../src/prompts/classify-requirements.ts#L75-L100), [`requireGeminiClient`](../../src/lib/gemini/client.ts#L29-L35), [`generateStructuredOutput`](../../src/lib/gemini/structured-output.ts#L102-L205), `AI_ANALYSIS_STRUCTURED_OUTPUT_JSON_SCHEMA`, [`aiAnalysisStructuredOutputSchema`](../../src/lib/validation/ai-analysis.ts#L87-L99), [`validateAnalysisGrounding`](../../src/lib/gemini/grounding.ts#L252-L286), and deterministic scoring via [`buildImportanceAssessment`](../../src/lib/scoring/importance.ts#L62-L77).

> **Baseline Discipline Note:** No production prompts, shared contracts, backend routes, or default model constants were modified during this baseline evaluation. Stage B ran exactly once per brief (3 live requests total, 0 retries) using the exact candidate payload shape produced in [`analyzeRequirements`](../../src/lib/ai/analyze-requirements.ts#L476-L490).

---

## 1. How to Execute the Evaluation Runner

[`scripts/run-classification-eval.mjs`](../../scripts/run-classification-eval.mjs) + [`scripts/evaluate-classification.ts`](../../scripts/evaluate-classification.ts) run independently of `npm test`:

```bash
# Run Stage B classification evaluation against all 3 Milestone 6A extraction baselines:
node scripts/run-classification-eval.mjs

# Optional filter / full JSON export:
node scripts/run-classification-eval.mjs --brief=brief-b-college --out=.next/eval-6b-b.json
```

---

## 2. Quantitative Metrics, Latency & Token Usage (All Three Briefs)

| Metric | Brief A (`brief-a-ecommerce`) | Brief B (`brief-b-college`) | Brief C (`brief-c-freelancer`) |
| :--- | :--- | :--- | :--- |
| **Model & Prompt Version** | `gemini-3.5-flash-lite` / `classify-requirements-v1` | `gemini-3.5-flash-lite` / `classify-requirements-v1` | `gemini-3.5-flash-lite` / `classify-requirements-v1` |
| **Request Outcome** | `success` | `success` | `success` |
| **Latency** | `7,161 ms` | `6,369 ms` | `5,576 ms` |
| **Prompt Tokens** (`usageMetadata`) | `2,306` | `2,212` | `2,096` |
| **Candidate Tokens** (`usageMetadata`) | `2,663` | `2,557` | `2,171` |
| **Thoughts Tokens** (`usageMetadata`) | `null` *(not returned)* | `null` *(not returned)* | `null` *(not returned)* |
| **Total Tokens** (`usageMetadata`) | `4,969` | `4,769` | `4,267` |
| **Input Candidates (Stage A)** | `7` (`5` confirmed, `2` unclear) | `6` (`4` confirmed, `2` unclear) | `6` (`5` confirmed, `1` unclear) |
| **Stage B Confirmed / Unclear** | `5` / `2` | `4` / `2` | `5` / `1` |
| **Stage B Reclassifications (`confirmed <-> unclear`)** | `0` (`5->5`, `2->2`) | `0` (`4->4`, `2->2`) | `0` (`5->5`, `1->1`) |
| **Stage A -> Stage B Missing Decisions** | `2` -> `2` | `2` -> `2` | `2` -> **`1`** *(File Retention absent)* |
| **Stage B Clarification Questions** | `2` (`cq-1`, `cq-2`) | `2` (`cq-1`, `cq-2`) | `1` (`clq-1`) |
| **Zod Schema Validation** | **Passed** | **Passed** | **Passed** |
| **Evidence Grounding Validation** | **Passed** (`0` issues) | **Passed** (`0` issues) | **Passed** (`0` issues) |
| **Temporary-Key Integrity** | **Passed** (`0` duplicates) | **Passed** (`0` duplicates) | **Passed** (`0` duplicates) |
| **Reference Integrity** | **Passed** (`0` invalid refs) | **Passed** (`0` invalid refs) | **Passed** (`0` invalid refs) |
| **Source Metadata Mismatches** | `0 / 7` evidence items | `0 / 6` evidence items | `0 / 6` evidence items |
| **Silent Rewrites (`title` / `description` / `excerpt`)** | `0` / `0` / `0` | `0` / `0` / `0` | `0` / `0` / `0` |
| **Dropped / Added `tempKey`s** | `0` / `0` | `0` / `0` | `0` / `0` |

---

## 3. Before-and-After Classification Comparison (Stage A Baseline -> Stage B Output)

### 3.1 Brief A — E-commerce Website (`brief-a-ecommerce`)

| `tempKey` | Requirement Title | 6A Status | 6B Status | Delta | Ambiguity Notes Preserved? | Deterministic Score / Band | Target Case Audit |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `req-1` | Customer Account Registration and Login | `confirmed` | `confirmed` | Unchanged | `null` -> `null` | `6.6` (`high`) | Correct |
| `req-2` | Storefront Product Browsing and Search | `confirmed` | `confirmed` | Unchanged | `null` -> `null` | `6.75` (`high`) | Correct |
| `req-3` | Shopping Cart Management | `confirmed` | `confirmed` | Unchanged | `null` -> `null` | `6.35` (`high`) | Correct |
| `req-4` | Order History and Status Tracking | `confirmed` | `confirmed` | Unchanged | `null` -> `null` | `4.25` (`medium`) | Correct |
| `req-5` | Admin Product Management Screen | `confirmed` | `confirmed` | Unchanged | `null` -> `null` | `6.25` (`high`) | Correct |
| `req-6` | Online Payment Processing | `unclear` | `unclear` | Unchanged | Kept gateway/method note | `8.25` (`critical`) | Payment provider kept unclear + `md-1` |
| `req-7` | Shipping and Delivery Calculation | `unclear` | `unclear` | Unchanged | Kept delivery rules/regions note | `6.5` (`high`) | Delivery ambiguity preserved + `md-2` |

### 3.2 Brief B — College Management System (`brief-b-college`)

| `tempKey` | Requirement Title | 6A Status | 6B Status | Delta | Ambiguity Notes Preserved? | Deterministic Score / Band | Target Case Audit |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `req-1` | Role-Based Permissions Enforcement | `confirmed` | `confirmed` | Unchanged | `null` -> `null` | `8.15` (`critical`) | Correct (`confirmed` != developer `approved`) |
| `req-2` | Student Record Management and Search | `confirmed` | `confirmed` | Unchanged | `null` -> `null` | `6.5` (`high`) | Correct |
| `req-3` | Faculty Daily Attendance Entry | `confirmed` | `confirmed` | Unchanged | `null` -> `null` | `6.75` (`high`) | Correct |
| `req-4` | **Attendance Reports Generation and Export** | `confirmed` | `confirmed` | **Missed Reclassification** | **`null` -> `null`** *(Defect)* | `6.15` (`high`) | **False Confirmed** (export formats undefined) |
| `req-5` | Attendance Corrections Workflow | `unclear` | `unclear` | Unchanged | Kept approval/time-window note | `4.5` (`medium`) | Correction policy ambiguity preserved + `md-1` |
| `req-6` | Attendance Low-Standing Student Alerts | `unclear` | `unclear` | Unchanged | Kept notification channel note | `5.15` (`medium`) | Notification channel unclear + `md-2` (threshold caught in `cq-2`) |

### 3.3 Brief C — Freelancer Project Portal (`brief-c-freelancer`)

| `tempKey` | Requirement Title | 6A Status | 6B Status | Delta | Ambiguity Notes Preserved? | Deterministic Score / Band | Target Case Audit |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `req-1` | Client Project Creation | `confirmed` | `confirmed` | Unchanged | `null` -> `null` | `7.4` (`high`) | Correct |
| `req-2` | Project File Uploads | `confirmed` | `confirmed` | Unchanged | `null` -> `null` | `6.5` (`high`) | Correct *(absent file retention is not fabricated here)* |
| `req-3` | Threaded Project Discussions | `confirmed` | `confirmed` | Unchanged | `null` -> `null` | `5.5` (`medium`) | Correct |
| `req-4` | Task Deadlines and Tracking | `confirmed` | `confirmed` | Unchanged | `null` -> `null` | `7` (`high`) | Correct |
| `req-5` | **Freelancer Task Status Updates and Submission** | `confirmed` | `confirmed` | **Missed Reclassification** | **`null` -> `null`** *(Defect)* | `7.25` (`high`) | **False Confirmed** (`standard statuses` undefined) |
| `req-6` | Deliverable Revision Cycle Rules | `unclear` | `unclear` | Unchanged | Kept revision vs rework threshold note | `6.15` (`high`) | Revision/rework ambiguity preserved + `miss-1` |

---

## 4. Detailed Audit of Classification Quality, Edge Cases, and Errors

### 4.1 Correctly Classified Cases
- **12/12 genuinely explicit functional requirements** (`Brief A req-1..5`, `Brief B req-1..3`, `Brief C req-1..4`) stayed `confirmed` with clear verbatim excerpts and zero false downgrades.
- **Brief A `req-7` (Delivery Ambiguity), Brief B `req-5` (Attendance Corrections), and Brief C `req-6` (Revision/Rework Policy)** remained `unclear` with accurate `ambiguityNotes` naming the exact unresolved business rules and matching `missingDecisions` entries (`md-2`, `md-1`, `miss-1`).
- **Brief A `req-6` (Payment Provider) and Brief B `req-6` (Attendance Notification Mechanism)** stayed `unclear` and cleanly recorded unresolved vendor/channel selections inside `missingDecisions` (`md-1`, `md-2`) without hallucinating a selected payment provider or alert channel as a `confirmed` requirement.
- **Developer Sign-off Separation:** No `approvalStatus`, `approved`, or `weightedScore` property appeared anywhere in Stage B outputs; schema and deterministic draft mapping enforce `approvalStatus: "pending"`.

### 4.2 Incorrect Classifications: False Confirmed & Missing-Decision Blind Spot

1. **False Confirmed #1 — College Attendance Report Export Formats (`Brief B req-4`):**
   - **Observed Output:** Classified `confirmed` (`ambiguityNotes: null`), unchanged from 6A.
   - **Why It Is Incorrect:** Source text says *"must be able to view and export attendance percentage reports"* without stating supported export formats (CSV, PDF, Excel, JSON) or scheduling rules. Worse, Stage B copied Stage A's `factorRationales.timeCostImpact`: `"Requires filtering logic and export format generation (e.g., CSV/PDF)."` — proving the model noticed formats were unfixed while still leaving the item `confirmed`.
2. **False Confirmed #2 — Undefined Freelancer Task Statuses (`Brief C req-5`):**
   - **Observed Output:** Classified `confirmed` (`ambiguityNotes: null`), unchanged from 6A.
   - **Why It Is Incorrect:** Source text says *"update their assigned task progress across standard statuses and submit work for client review"*, where `"standard statuses"` is never enumerated in the brief. Under `CLASSIFICATION_SYSTEM_INSTRUCTION` (*"critical details (formats, rules, roles, or acceptance criteria) remain ambiguous"*), undefined workflow state enums should trigger `unclear` + an explicit `ambiguityNotes` entry.
3. **False Missing Analysis (Requirements vs Missing Decisions):**
   - **Requirements (`False Missing = 0`):** Zero explicit or unclear requirements from 6A were wrongly erased or demoted out of `confirmedRequirements`/`unclearRequirements` (`droppedTempKeys = []`).
   - **File-Retention Policy Gap in Stage B Output (`Brief C`, `stageAMissingDecisions: 2` -> `stageBMissingDecisions: 1`):** Because Stage B only receives serialized `extractedCandidates` (`req-1..6`) and **not** the raw `sourceText` or Stage A's `missingDecisions` (`gap-1` File-Retention Policy), Stage B had zero visibility into the closing transcript sentence about post-completion file retention and dropped `File-Retention Policy` from its own `missingDecisions` list. *(In full `analyzeRequirements()` execution, Stage C receives `sourceText` directly, so Milestone 6C must verify whether Stage C recovers `File-Retention Policy` reliably.)*
4. **Root Cause — Label-Anchoring Echo Effect (`0/19` Reclassifications):**
   - [`analyzeRequirements`](../../src/lib/ai/analyze-requirements.ts#L477-L482) passes the full Stage A JSON objects—including Stage A's pre-filled `classification`, `importanceFactors`, `factorRationales`, and `ambiguityNotes`—to Stage B. Because the input candidates already looked "finished", `classify-requirements-v1` echoed all 19 candidate classifications, titles, descriptions, categories, factor scores, and ambiguity notes identically without re-verifying underspecified `"confirmed"` candidates!

---

## 5. Evidence, Integrity & Immutability Verification

- **Evidence Grounding:** `19/19` Stage B evidence excerpts across all 3 briefs passed [`validateAnalysisGrounding`](../../src/lib/gemini/grounding.ts#L252-L286) with `0` grounding issues (`0` paraphrased, empty, or fabricated excerpts).
- **Candidate Non-Rewriting:** `0` titles rewritten, `0` descriptions rewritten, `0` evidence excerpts altered, and `0` `tempKey`s dropped or invented across all three briefs.
- **Referential & Metadata Integrity:** `0` duplicate `tempKey`s, `0` invalid cross-entity references (`md-*` / `cq-*` -> `req-*`), and `0` `sourceType` / `sourceLabel` mismatches across all `19` evidence items (`7`, `6`, `6`).

---

## 6. Manual Quality Assessment Summary

- **Strengths:** Strict JSON conformance (`3/3` Zod pass), 100% verbatim excerpt preservation across a second LLM pass (`0` drift), reliable preservation of pre-identified ambiguity (`req-6/7` in A, `req-5/6` in B, `req-6` in C), and zero conversion of `missingDecisions` into fabricated requirements.
- **Weaknesses:** Stage B added `5.6s–7.2s` latency and `4,267–4,969` total tokens per brief while acting mostly as an identity echo of Stage A (`0/19` status corrections and `0/19` category updates away from uniform `"functional"`), failing to downgrade **False Confirmed** candidates with implicit unspecified formats/states (`Brief B req-4`, `Brief C req-5`).

---

## 7. Recommended Prompt & Stage-Boundary Improvements *(Deferred Pending Review)*

Do **not** edit prompts until Milestone 6C completes baseline evaluation across Stage C as well. After Milestone 6C review, consider:

1. **Strip Stage A `classification` & `ambiguityNotes` (or Reset Before Stage B)** when building `serializedCandidates` in Stage B so Gemini performs an independent audit rather than anchoring on Stage A's `"confirmed"` labels.
2. **Add Explicit Underspecification Triggers in `CLASSIFICATION_SYSTEM_INSTRUCTION`:** Instruct Stage B to inspect candidate `description` + `evidence[].excerpt` specifically for unspecified **file/export formats** (`"export reports"`), undefined **workflow states/enums** (`"standard statuses"`), and vague SLAs/criteria (`"fast"`, `"expected standing"`), downgrading them to `"unclear"` with concise `ambiguityNotes`.
3. **Category Diversification Guidance:** Remind `classify-requirements-v1` to distinguish `"technical"`, `"constraint"`, `"non_functional"`, and `"ux"` where evidenced (e.g., RBAC security constraints or deadline visual highlights) rather than defaulting all items to `"functional"`.
4. **Stage Responsibility Optimization (Pipeline Cost Finding):** Evaluate whether Stage B should stop regenerating `missingDecisions` / `clarificationQuestions` (which Stage B cannot do completely without `sourceText`, as shown by `Brief C` dropping `File-Retention Policy`, and which Stage C overwrites cleanly in [`analyzeRequirements`](../../src/lib/ai/analyze-requirements.ts#L534-L547)).

# Milestone 6D.2 — Live Evaluation Semantic Quality Audit

**Evaluated Output:** [`docs/ai-evaluation/milestone-6d2-full-pipeline-results.json`](./milestone-6d2-full-pipeline-results.json)  
**Baseline Comparison Reports:** [`docs/ai-evaluation/milestone-6d1-semantic-audit.md`](./milestone-6d1-semantic-audit.md), [`docs/ai-evaluation/milestone-6d1-full-pipeline-results.json`](./milestone-6d1-full-pipeline-results.json)  
**Remediation Plan Reference:** [`docs/ai-evaluation/milestone-6d2-remediation-plan.md`](./milestone-6d2-remediation-plan.md)  
**Executed Run Timestamp:** `2026-12-06T18:23:00.987Z`  
**Model & Prompt Versions:** `gemini-3.5-flash-lite` (`extract-requirements-v4` + `classify-requirements-v7` + `analyze-missing-info-v6`)  
**Source Fixtures Audited Against:**
- Brief A: [`tests/fixtures/ai-evaluation/brief-a-ecommerce.ts`](../../tests/fixtures/ai-evaluation/brief-a-ecommerce.ts) (`Northstar Goods Online Store`, `email`, `989` chars)
- Brief B: [`tests/fixtures/ai-evaluation/brief-b-college.ts`](../../tests/fixtures/ai-evaluation/brief-b-college.ts) (`Greenfield College Academic Portal`, `note`, `1,252` chars)
- Brief C: [`tests/fixtures/ai-evaluation/brief-c-freelancer.ts`](../../tests/fixtures/ai-evaluation/brief-c-freelancer.ts) (`StudioBridge Freelancer Portal`, `transcript`, `1,085` chars)

---

## 1. Executive Summary

### Run Metrics Comparison (Milestone 6D.1 vs Milestone 6D.2)

| Metric | Milestone 6D.1 (`v3/v6/v5`) | Milestone 6D.2 (`v4/v7/v6`) | Delta |
| --- | ---: | ---: | --- |
| Live Gemini Requests (`3` per brief) | 9 (`0` retries) | **9 (`0` retries)** | Equal |
| Brief Structural / Grounding Pass Rate | 3/3 (100%) | **3/3 (100%)** | Equal |
| Total Extracted Requirements | 19 (A: 7, B: 6, C: 6) | **22 (A: 8, B: 7, C: 7)** | **+3** (`Browse/Search`, `View/Export`, `Progress/Submission` split) |
| Final Confirmed / Unclear Split | 10 / 9 | **10 / 12** | **+3 unclear** (A `req-6` fixed; B `req-1` regressed `confirmed -> unclear` & `req-5` added) |
| Application Normalization Downgrades | 0 | **0** | Equal (`Stage B` classified directly; Stage C returned `[]`) |
| Stage C `unresolvedImplementationDetails` | N/A *(added in 6D.2)* | **`[]` across all 3 briefs** | Stage C->B live conflict path not triggered |
| Final Missing Decisions | 10 (A: 2, B: 4, C: 4) | **14 (A: 3, B: 7, C: 4)** | **+1 A** (order statuses), **+3 B** (settings scope, coord access, layout/metrics), **0 C** |
| Final Clarification Questions | 10 (A: 2, B: 4, C: 4) | **14 (A: 3, B: 7, C: 4)** | `14/14` linked to valid non-null MDs & REQs (`0` orphans) |
| `importance.rationale` Clean (`0` `ambiguityNotes` leak) | 19/19 (`100%`) | **22/22 (`100%`)** | Equal |
| `ambiguityNotes` Single-Gap Non-Duplicated | 8/9 (`88.9%`) | **6/12 (`50.0%`)** | **-38.9 pp** (`6` Stage B paraphrases not collapsed by `mergeAmbiguityNotes`) |
| Full Verbatim Deferral Clause Cited (`Brief A` payment) | Full Sentence (`1/1`) | **Full Sentence (`1/1`)** | Equal (`line 482`) |
| `locationHint` Non-Null Coverage | 19/19 (`100%`) | **7/22 (`31.8%`)** | **-68.2 pp** (Brief B `7/7`, Brief A `0/8` `null`, Brief C `0/7` `null`) |
| Verbatim Grounding, Pending Approval & Deterministic Math | 19/19 (`100%`) | **22/22 (`100%`)** | Equal |
| Combined Pipeline Latency (`ms`) | 53,154 ms | **57,030 ms** | +3,876 ms (+7.3%) |
| Combined Total Tokens | 41,186 (`21,738` in / `19,448` out) | **46,562 (`24,024` in / `22,538` out)** | +5,376 tokens (+13.1%) |

### Stage Latency & Token Breakdown (6D.2)

| Brief | Stage A (`v4`) | Stage B (`v7`) | Stage C (`v6`) | Combined Pipeline |
| --- | --- | --- | --- | --- |
| **Brief A (`brief-a-ecommerce`)** | `7,157 ms` / `4,842` tok (`1,949` in / `2,893` out) | `8,144 ms` / `7,227` tok (`3,814` in / `3,413` out) | `2,816 ms` / `2,935` tok (`2,119` in / `816` out) | **`18,123 ms`** *(sum `18,117 ms`)* / **`15,004` tok** (`7,882` / `7,122`) |
| **Brief B (`brief-b-college`)** | `8,500 ms` / `4,944` tok (`1,997` in / `2,947` out) | `8,911 ms` / `7,834` tok (`3,927` in / `3,907` out) | `5,342 ms` / `4,440` tok (`2,486` in / `1,954` out) | **`22,758 ms`** *(sum `22,753 ms`)* / **`17,218` tok** (`8,410` / `8,808`) |
| **Brief C (`brief-c-freelancer`)** | `6,062 ms` / `4,493` tok (`1,963` in / `2,530` out) | `6,956 ms` / `6,585` tok (`3,662` in / `2,923` out) | `3,128 ms` / `3,262` tok (`2,107` in / `1,155` out) | **`16,149 ms`** *(sum `16,146 ms`)* / **`14,340` tok** (`7,732` / `6,608`) |
| **Total (`9` live calls)** | **`21,719 ms` / `14,279` tok** | **`24,011 ms` / `21,646` tok** | **`11,286 ms` / `10,637` tok** | **`57,030 ms`** *(sum `57,016 ms`)* / **`46,562` tok** (`24,024` / `22,538`) |

### Overall Assessment

Milestone 6D.2 **eliminated the `Brief A` E-commerce regressions (`Order History and Status Tracking` and `Browse` vs `Search`)**, achieved **atomic splits on `Report Viewing` vs `Export` (`Brief B`) and `Task Progress Updates` vs `Deliverable Submission` (`Brief C`)**, and proved **`AI_MISSING_INFO_STAGE_JSON_SCHEMA.propertyOrdering` works cleanly on `gemini-3.5-flash-lite` (`0` prose-only self-omissions)**. However, **two High-severity semantic defects** and **two Medium regressions** remain—all clearly attributable to **LLM/prompt behavior rather than deterministic code failures**:

1. **Major Wins Verified Live:**
   - **Brief A Order-Status Regression Fixed:** `req-6` (`Order History and Status Tracking`) was caught directly by Stage B (`confirmed -> unclear`, `weightedScore: 5.25`, `medium`) and paired with `md-2` (`Order Status Lifecycle and Allowed Values`) and `cq-2` targeting `req-6`, while explicit `(present, absent, or late)` in Brief B `req-3` remained `confirmed`.
   - **Three Atomic Splits Fixed Live:** `Browse Products by Category` (`req-2`) vs `Search Catalog by Keyword` (`req-3`) in Brief A; `Attendance Report Viewing` (`req-4`) vs `Attendance Report Export` (`req-5`) in Brief B; and `Freelancer Task Progress Updates` (`req-5`, `unclear`) vs `Deliverable Submission for Client Review` (`req-6`, `confirmed`) in Brief C — while cohesive single-entity CRUD (`req-4` cart, `req-7` admin products, `req-2` student records, `req-3` attendance entry, `req-1` project creation) stayed intact.
   - **Stage C Structural Consistency & Separation:** `0/3` mismatches between `stageCRawOutput.analysisSummary` and structured `missingDecisions`/`clarificationQuestions`, `3/3` accurate `finalAnalysisSummary` reconciliations, separate Brief B export-format (`md-5`/`cq-5`) vs alert (`md-7`/`cq-7`) decisions, shared RBAC root cause (`md-2` `["req-1","req-2"]`, `md-3` `["req-4","req-5"]`), and separate Brief C upload constraints (`md-1`/`cq-1`) vs file retention (`md-4`/`cq-4`).

2. **Remaining Defects & Regressions:**
   - **[High — Unresolved Model Omission] `Brief C` Paragraph 1 Collaboration & Workflow Ownership Gaps:** Stage A (`extract-requirements-v4`) STILL skipped `Paragraph 1` (`"clients collaborate directly with assigned freelancers"`), and Stage C (`analyze-missing-info-v6`) STILL emitted **`0` `missingDecisions` and `0` `clarificationQuestions`** covering who assigns freelancers to projects, who creates/assigns tasks, or client deliverable review/sign-off acceptance criteria (`4` MDs only).
   - **[High — Regressed vs 6D / 6D.1] `Brief B` Core RBAC Downgraded (`confirmed -> unclear`) Because Stage A Did Not Split `"campus-wide settings"`:** Stage A ignored `extract-requirements-v4` Rule 1(c) on Item 1, leaving `"Admins manage campus-wide settings"` inside `req-1` (`Role-Based Access Control Enforcement`). Stage B (`classify-requirements-v7`) then downgraded the entire `8.15 critical` RBAC requirement (`req-1`) to `unclear`, reducing Brief B's confirmed count to `1/7`.
   - **[Medium — Regressed vs 6D.1] `locationHint` Coverage (`7/22` vs `19/19`) & `ambiguityNotes` Concatenation (`6/12` vs `8/9` clean):** Adding `"otherwise set locationHint to null"` in `extract-requirements-v4` Rule 6 caused `null` hints across all `8` Brief A and `7` Brief C requirements; additionally, Stage B emitted differing paraphrases across `ambiguityNotes` and `unresolvedImplementationDetails[].unresolvedDetail` on `6/12` unclear items (`req-5`, `req-6` in A; `req-1`, `req-2`, `req-4`, `req-7` in B).

**Final Recommendation:** **ACCEPT WITH LIMITATIONS**

---

## 2. Explicit Evaluation Checklist Verification

| Check | Requirement Assessed | Milestone 6D.2 Outcome | Result | Cause Attribution |
| --- | --- | --- | --- | --- |
| **1** | E-commerce `Order History and Status Tracking` & unenumerated order statuses (`Brief A`) | Stage B downgraded `req-6` (`confirmed -> unclear`, `5.25 medium`, `lines 278–297, 802–828, 867–870`); Stage C emitted `md-2` (`Order Status Lifecycle and Allowed Values`) + `cq-2` targeting `req-6` (`lines 955–993`). | **PASSED (Fixed)** | Stage B `classify-requirements-v7` + Stage C `analyze-missing-info-v6` |
| **2** | Freelancer Paragraph 1 collaboration (`Brief C`) | Stage A extracted `7` reqs from Turns `2..8` only; **0 requirements** cite `"Founder: We need a clean project portal where our clients collaborate directly with assigned freelancers."` (`lines 3567–3774`). | **FAILED (Unresolved)** | **Model omission** in Stage A (`extract-requirements-v4` Rule 4 ignored by model) |
| **3** | Freelancer assignment, task creation/assignment, & client review/sign-off decisions/questions (`Brief C`) | Stage C emitted only `4` MDs/CQs (`md-1` upload limits, `md-2` task statuses, `md-3` revision scope/limits, `md-4` retention, `lines 4095–4174`). **0 MDs/CQs** cover freelancer assignment, task creation/assignment ownership, or client sign-off rules. | **FAILED (Unresolved)** | **Model omission** in Stage C (`analyze-missing-info-v6` Rule 2 ignored; `propertyOrdering` eliminated prose-only self-contradiction cleanly) |
| **4** | Task progress updates vs deliverable submission (`Brief C`) | Split cleanly in Stage A (`req-5` `Freelancer Task Progress Updates` vs `req-6` `Deliverable Submission for Client Review`, `lines 3686–3741`). Stage B downgraded ONLY `req-5` (`unclear`, `6.0 high`) and kept `req-6` (`confirmed`, `6.25 high`). | **PASSED (Fixed)** | Stage A `v4` + Stage B `v7` |
| **5** | Browse vs Search (`Brief A`) | Split cleanly in Stage A (`req-2` `Browse Products by Category` vs `req-3` `Search Catalog by Keyword`, `5.35 medium` each, both citing verbatim Paragraph 2 sentence, `lines 374–429`), while Cart (`req-4`) and Admin Catalog (`req-7`) stayed cohesive. | **PASSED (Fixed)** | Stage A `v4` |
| **6** | College report viewing vs export (`Brief B`) | Split cleanly in Stage A (`req-4` `Attendance Report Viewing` vs `req-5` `Attendance Report Export`, `lines 2014–2069`). Export formats (`md-5`/`cq-5` on `req-5`) remain strictly separate from alert threshold/channels (`md-7`/`cq-7` on `req-7`). *Minor caveat:* Stage B/C also marked `req-4` `unclear` for `department coordinators` AND UI `"layout, metric definition, or pagination rules"` (`md-4`). | **PASSED (Split Fixed; Minor Materiality Over-Reach on `req-4`)** | Stage A `v4` split cleanly; Stage B/C model over-flagged `layout/pagination` inside `md-4` |
| **7** | Core RBAC vs undefined `"campus-wide settings"` (`Brief B`) | Stage A left `"Admins manage campus-wide settings"` inside `req-1` (`Role-Based Access Control Enforcement`, `lines 1927–1954`) instead of splitting per Rule 1(c). Stage B then downgraded ALL of `req-1` (`confirmed -> unclear`, `8.15 critical`, `lines 2210–2236`), reducing confirmed Brief B items to `1/7`. | **FAILED (Regressed)** | **Model omission** in Stage A (`v4` Rule 1(c) skipped) causing expected Stage B `v7` downgrade |
| **8** | Explicitly enumerated attendance statuses (`Brief B`) | `req-3` (`Daily Attendance Entry`: `(present, absent, or late)`) remained **`confirmed`** (`7.10 high`, `lines 2178–2206`), zero false downgrades; `"enrollment status"` attribute in `req-2` also not false-flagged as missing enum. | **PASSED** | Stage B `v7` contrast rule worked accurately |
| **9** | Upload constraints vs post-completion file-retention policy (`Brief C`) | Stage B downgraded `req-2` (`Workspace File Uploads`, `confirmed -> unclear`, `6.50 high`, `lines 3940–3966`). Stage C emitted strictly separate `md-1` (`File Upload Constraints and Storage Quotas`, `high`) / `cq-1` and `md-4` (`Post-Completion File Retention Policy`, `low`) / `cq-4`, both linked to `req-2` (`lines 4096–4173`). | **PASSED** | Stage B `v7` + Stage C `v6` + deterministic `deduplicateMissingDecisions()` |
| **10** | Stage C unresolved details referencing `confirmed` requirements | `stageCRawOutput.unresolvedImplementationDetails` returned **`[]` across all 3 briefs** (`lines 941, 2508, 4094`). Deterministic `reconcileStageCConflictsWithConfirmedRequirements()` properly ran as a no-op (`0` live conflicts to reconcile). | **Schema Clean; Reconciliation Trigger Unexercised Live** | Model returned `[]` accurately on Brief A (`req-6` already caught in Stage B) & Brief B (`req-3` clear); **model omission** on Brief C `req-4`/`req-6` ownership meant live runtime reconciliation did not execute |
| **11** | Final analysis summaries (`3/3` briefs) | `finalAnalysisSummary` in Brief A (`line 170`), Brief B (`line 1773`), and Brief C (`line 3416`) match canonical confirmed/unclear counts/titles, `missingDecisions`, and `clarificationQuestions` word-for-word, with `0` stale Stage B wording and `0` Stage C prose-only contradictions. | **PASSED** | `AI_MISSING_INFO_STAGE_JSON_SCHEMA.propertyOrdering` + `resolveFinalAnalysisSummary()` |
| **12** | Evidence, metadata, refs, pending status, deterministic scores, counts, latency, tokens | `22/22` verbatim grounding, `0` source mismatches, `14/14` non-orphan CQs, `14/14` zero-evidence MDs, `22/22` `pending` approval, `22/22` clean rationales & exact `0.40/0.25/0.25/0.10` scores/bands. Regressions: `locationHint` `7/22` (`31.8%` vs `100%`), `ambiguityNotes` clean `6/12` (`50%` vs `88.9%`). | **Hard Invariants PASSED; Quality Metrics Regressed** | `locationHint`: Stage A `v4` Rule 6 model drop; `ambiguityNotes`: Stage B paraphrase variance + `mergeAmbiguityNotes()` |

---

## 3. Detailed Audit Findings by Brief

### 3.1 Brief A — E-commerce Website (`Northstar Goods Online Store`)

- **Pipeline Flow:** Stage A `8` (`7` confirmed, `1` unclear) → Stage B `5` confirmed / `3` unclear (`req-5` and `req-6` downgraded `confirmed -> unclear`, `0` app normalization downgrades) → Stage C `3` MDs / `3` CQs (`unresolvedImplementationDetails: []`).
- **What Improved (`6D.2` vs `6D.1`):**
  1. **Order History and Status Tracking (`req-6` / `REQ-007`):** Stage B `unresolvedImplementationDetails` (`lines 866–870`) explicitly flagged `"Current order statuses are referenced without enumerating the allowed status values"`, downgrading `req-6` (`5.25 medium`) and triggering Stage C `md-2` (`Order Status Lifecycle and Allowed Values`, `medium`, `["req-6"]`) and `cq-2` (`"What specific order status values (e.g., Pending, Processing, Shipped, Delivered) should be supported in the order history tracking?"`, `md-2` / `req-6`).
  2. **Browse vs Search Split (`req-2` / `req-3`):** Stage A cleanly separated `Browse Products by Category` (`REQ-002`, `5.35 medium`) from `Search Catalog by Keyword` (`REQ-003`, `5.35 medium`), preserving identical verbatim Paragraph 2 evidence on both while keeping `Shopping Cart Management` (`req-4`, `7.25 high`) and `Admin Product Management` (`req-7`, `6.50 high`) unified.
  3. **Payment Deferral & Delivery Preserved:** `Online Payment During Checkout` (`req-5`, `8.50 critical`, `md-1`/`cq-1`) still cites the entire sentence including `", although we have not chosen an online payment provider yet."` (`line 482`), and `Shipping Options and Delivery Rules` (`req-8`, `6.50 high`, `md-3`/`cq-3`) stays cleanly separate.
- **Remaining / Regressed Issues in Brief A:**
  - **`locationHint: null` (`0/8` vs `7/7` in 6D.1):** Every Brief A requirement dropped its `"Paragraph N"` hint to `null` (`lines 1336–1595`).
  - **`ambiguityNotes` Two-Sentence Concatenation (`2/3` unclear items):** `req-5` (`line 1181`) concatenates `"Payment provider is explicitly unchosen, preventing concrete API integration and testing. Online payment provider has not been chosen."`, and `req-6` (`line 1210`) concatenates `"Allowed order status values and state transitions are not enumerated in the source. Current order statuses are referenced without enumerating the allowed status values."` Only `req-8` (`line 1239`) collapsed cleanly.

### 3.2 Brief B — College Management System (`Greenfield College Academic Portal`)

- **Pipeline Flow:** Stage A `7` (`5` confirmed, `2` unclear) → Stage B `1` confirmed / `6` unclear (`req-1`, `req-2`, `req-4`, `req-5` downgraded `confirmed -> unclear`, `0` app normalization downgrades) → Stage C `7` MDs / `7` CQs (`unresolvedImplementationDetails: []`).
- **What Improved (`6D.2` vs `6D.1`):**
  1. **Report Viewing vs Export Split (`req-4` / `req-5`):** Stage A split Item 4 cleanly into `Attendance Report Viewing` (`req-4`, `5.50 medium`) and `Attendance Report Export` (`req-5`, `4.60 medium`).
  2. **Explicit Attendance States Preserved (`req-3`):** `Daily Attendance Entry` (`"(present, absent, or late)"`) stayed `confirmed` (`7.10 high`), proving Stage B's status-list rule did not over-trigger on explicitly enumerated states or on `req-2`'s `"enrollment status"` CRUD field.
  3. **Decision Granularity & Shared Role Root Causes Preserved:** Stage C cleanly separated `md-5` (`Attendance Report Export Formats`, `["req-5"]`, `cq-5`) from `md-7` (`At-Risk Attendance Threshold and Notification Channel`, `["req-7"]`, `cq-7`) and `md-6` (`Attendance Correction Workflow and Approval Policy`, `["req-6"]`, `cq-6`), while grouping shared unmapped role permissions cleanly (`md-2` `Office Staff` `["req-1", "req-2"]`, `md-3` `Department Coordinator` `["req-4", "req-5"]`). Notice also `cq-2` links `md-2`/`req-1` (`targetMissingDecisionTempKey: "md-2"`, `targetRequirementTempKey: "req-1"`), `cq-3` links `md-3`/`req-4`, and `locationHint` remained `7/7` (`"Item 1"`..`"Item 6"`).
- **Regressions & Quality Issues in Brief B:**
  1. **[High — Regressed vs 6D / 6D.1] Core RBAC (`req-1`) Downgraded to `unclear` Due to Unsplit `"campus-wide settings"`:**
     - `extract-requirements-v4` Rule 1(c) explicitly instructed Stage A to split core RBAC role boundaries from undefined admin `'campus-wide settings'` management. Gemini Stage A ignored that split and kept `Admins manage campus-wide settings` inside `req-1` (`lines 1927–1954`).
     - Stage B (`classify-requirements-v7`) followed its prompt rule (`undefined 'campus-wide settings' is a material blocker`) and downgraded all of `req-1` (`Role-Based Access Control Enforcement`, `8.15 critical`) to `unclear` (`lines 2210–2236`), leaving Brief B with only `1` confirmed requirement instead of keeping core RBAC (`Admins, Faculty assigned sections, Students own profile/attendance`) confirmed!
  2. **[Low/Medium — Materiality Creep] `req-4` (`Attendance Report Viewing`) UI/Pagination Scope (`md-4`):**
     - While marking `req-4` `unclear` due to undefined `department coordinators` access boundaries matches 6D/6D.1, Stage B (`line 2397`) and Stage C `md-4` (`Attendance Report Layout and Metrics`, `low`, `"required layout formats, metric calculation formulas, and pagination rules"`, `lines 2546–2555`) flagged pagination rules and UI layout formats—minor UI/implementation details that `classify-requirements-v7`'s Non-Trivial Materiality Filter was meant to avoid elevating as blockers.
  3. **`ambiguityNotes` Paraphrase Duplication (`4/6` unclear items):** `req-1` (`line 1790`), `req-2` (`line 1811`), `req-4` (`line 1853`), and `req-7` (`line 1916`) concatenate both Stage B's `ambiguityNotes` and `unresolvedImplementationDetails[].unresolvedDetail` because the two fields used different synonymous tokens (`communication` vs `notification`, `office staff` role wording variants, `'campus-wide settings'` scope phrasing).

### 3.3 Brief C — Freelancer Project Portal (`StudioBridge Freelancer Portal`)

- **Pipeline Flow:** Stage A `7` (`6` confirmed, `1` unclear) → Stage B `4` confirmed / `3` unclear (`req-2` and `req-5` downgraded `confirmed -> unclear`, `0` app normalization downgrades) → Stage C `4` MDs / `4` CQs (`unresolvedImplementationDetails: []`).
- **What Worked / Improved (`6D.2` vs `6D.1`):**
  1. **Task Progress Updates vs Deliverable Submission Split (`req-5` / `req-6`):** Stage A split Turn 6 cleanly into `Freelancer Task Progress Updates` (`req-5`, `unclear` in Stage B with `6.00 high`) and `Deliverable Submission for Client Review` (`req-6`, `confirmed` in Stage B with `6.25 high`), eliminating the bundled requirement in 6D/6D.1.
  2. **Upload Constraints & File Retention Kept Clean & Separate:** `req-2` (`Workspace File Uploads`, `6.50 high`, `unclear`) links both `md-1`/`cq-1` (`File Upload Constraints and Storage Quotas`, `high`) and `md-4`/`cq-4` (`Post-Completion File Retention Policy`, `low`) without merging them.
  3. **Clean `ambiguityNotes` (`3/3`) & Summary Alignment:** All three unclear items (`req-2`, `req-5`, `req-7`) emit single non-duplicated `ambiguityNotes` (Stage B used identical strings across `ambiguityNotes` and `unresolvedDetail`), and Stage C's `analysisSummary` (`line 4093`) no longer claims workflow-ownership gaps in prose without emitting MDs.
- **Unresolved & Regressed Issues in Brief C:**
  1. **[High — Unresolved Model Omission] `Paragraph 1` Collaboration Still Omitted (`lines 3567–3774`):** Stage A extracted `7` requirements starting at Turn 2 (`"Clients must be able to create a new project..."`), completely skipping Turn 1 (`"Founder: We need a clean project portal where our clients collaborate directly with assigned freelancers."`) despite `extract-requirements-v4` Rule 4 citing that exact sentence pattern.
  2. **[High — Unresolved Model Omission] Workflow Ownership (`Freelancer Assignment`, `Task Creation/Assignment`, `Client Sign-Off`) Still Omitted in Stage C (`lines 4095–4174`):** Stage C emitted only `4` MDs/CQs (`md-1..md-4`, identical topics to 6D.1) and left who assigns freelancers, who creates/assigns project tasks, and concrete client deliverable review/sign-off acceptance rules unflagged across `missingDecisions`, `clarificationQuestions`, and `unresolvedImplementationDetails`. Notice `stageCRawOutput.analysisSummary` (`line 4093`) now states `"All confirmed requirements are currently implementable without blocking design flaws"`, proving `propertyOrdering` enforced prose-to-array consistency, **but did not by itself trigger the Stage C ownership audit** (`analyze-missing-info-v6` Rule 2).
  3. **[Medium — Regressed vs 6D.1] `locationHint: null` (`0/7` vs `6/6` in 6D.1):** Every Brief C evidence item dropped from `"Paragraph 2..7"` to `null` (`lines 4498–4720`).

---

## 4. Model Omission vs Deterministic Application Behavior Attribution

To separate LLM prompt behavior cleanly from deterministic pipeline code:

1. **Deterministic Pipeline Behavior (`100%` Verified Healthy Across All Executed Paths):**
   - **Schema validation, verbatim grounding, & metadata attribution:** `aiStageC` parsed `propertyOrdering: ["unresolvedImplementationDetails", "missingDecisions", "clarificationQuestions", "analysisSummary"]` on live `gemini-3.5-flash-lite` cleanly with `0` schema retries, `22/22` exact substring matches, `0` source metadata mismatches, `22/22` `pending` approval states, and `14/14` non-orphan references.
   - **Deterministic scoring & rationale separation:** All `22/22` weighted scores match `0.40 * scopeImpact + 0.25 * timeCostImpact + 0.25 * dependencyImpact + 0.10 * urgency` and exact priority bands (`critical >= 8`, `6 <= high < 8`, `4 <= medium < 6`), with `0` leakage of `ambiguityNotes` into `importance.rationale`.
   - **Final summary reconciliation (`resolveFinalAnalysisSummary`):** Accurately regenerated all `3/3` `finalAnalysisSummary` fields from final structured requirements, missing decisions, and clarification questions.
   - **Stage C conflict reconciliation (`reconcileStageCConflictsWithConfirmedRequirements`) — Unexercised Runtime Trigger:** Correctly treated `unresolvedImplementationDetails: []` as a no-op (`0` live downgrades). Because Stage B caught all self-flagged blockers and Stage C emitted `[]` on confirmed requirements, the live recovery downgrade path on a Stage C->Stage B contradiction was not triggered in this run (verified only offline).
   - **Ambiguity note merging (`mergeAmbiguityNotes`) — Conservative Paraphrase Preservation:** On `6/12` unclear items where Stage B wrote differently worded strings in `req.ambiguityNotes` vs `unresolvedImplementationDetails[].unresolvedDetail` (`api/integration/testing` in `Brief A req-5`, `transitions` vs `referenced` in `Brief A req-6`, `notification` vs `communication` in `Brief B req-7`, extra permission/pagination phrasing in `Brief B req-1/req-2/req-4`), `mergeAmbiguityNotes()` intentionally preserved both sentences rather than risking lossy dropping of distinct aspects (`Brief B req-4` genuinely differed: `department coordinator` in `req.ambiguityNotes` vs `pagination` in `unresolvedDetail`). On Brief C (`3/3`) and `Brief A req-8`, identical or subset phrasing collapsed cleanly to one sentence.

2. **Model Omissions & Prompt-Induced Regressions:**
   - **Stage A omitted `Brief C` Paragraph 1 collaboration & `Brief B` RBAC/`campus-wide settings` split:** Pure LLM extraction omissions despite explicit `extract-requirements-v4` Rule 1(c) and Rule 4 instructions.
   - **Stage C omitted `Brief C` workflow-ownership decisions:** Pure LLM gap-detection omission in `analyze-missing-info-v6` (`md-1..md-4` covered only Stage B unclear items + Turn 8 file retention, ignoring Rule 2's workflow-ownership triggers on turns 1, 5, 6, 7).
   - **Stage A `locationHint` drop (`19/19` → `7/22`):** Direct side effect of adding `"; otherwise set locationHint to null"` in `extract-requirements-v4` Rule 6 (`src/prompts/extract-requirements.ts#L31`), causing Gemini to return `null` on unnumbered emails (`Brief A`) and unnumbered single-speaker turns (`Brief C`).
   - **Stage B/C minor UI creep on `Brief B req-4` (`md-4`):** Model treated report layout/pagination as a blocking missing detail (`low` severity) in addition to calculation formulas and coordinator access.

---

## 5. Defect & Regression Register

### Defect 1 — `Brief C` Paragraph 1 Collaboration & Stage C Workflow-Ownership Omissions `[High — Unresolved Model Omission]`
- **Affected Items:** `brief-c-freelancer` (`Paragraph 1`, `req-1`/`req-4`/`req-6`, Stage C `missingDecisions` & `clarificationQuestions`).
- **Actual Output:** Stage A produced `0` requirements citing `Paragraph 1` (`"Founder: We need a clean project portal where our clients collaborate directly with assigned freelancers."`); Stage C produced `0` MDs/CQs covering (a) who assigns freelancers to projects, (b) who creates/assigns tasks inside projects, and (c) concrete client deliverable review/sign-off acceptance rules (`lines 3567–3774, 4092–4174`).
- **Expected Behavior:** Grounded `confirmed` collaboration requirement from Paragraph 1 plus structured `missingDecisions` and `clarificationQuestions` covering freelancer assignment, task creation/assignment ownership, and client deliverable review/sign-off rules without fabricating unrequested features.

### Defect 2 — `Brief B` Core RBAC (`req-1`) Downgraded Because `"campus-wide settings"` Stayed Bundled `[High — Regression vs 6D / 6D.1]`
- **Affected Item:** `brief-b-college` — `req-1` (`REQ-002`: `Role-Based Access Control Enforcement`, `8.15 critical`).
- **Actual Output:** Stage A failed to split `"Admins manage campus-wide settings"` from core RBAC boundaries (`Admins, Faculty assigned course sections, Students own profile and attendance`) despite `extract-requirements-v4` Rule 1(c) (`lines 1927–1954`). Stage B then downgraded the entire `req-1` `confirmed -> unclear` (`lines 2210–2236`), reducing Brief B to `1` confirmed item (`req-3`).
- **Expected Behavior:** Split `Admin Campus-Wide Settings Management` (`unclear`) cleanly from `Core Role-Based Access Control` (`confirmed` for explicit Admin/Faculty/Student scoping boundaries, matching Milestone 6D/6D.1 intent and avoiding over-downgrading core RBAC).

### Defect 3 — `locationHint` Regression (`31.8%` vs `100%` in 6D.1) `[Medium — Prompt/Model Regression vs 6D.1]`
- **Affected Items:** `brief-a-ecommerce` (`0/8` vs `7/7`), `brief-c-freelancer` (`0/7` vs `6/6`); overall `7/22` vs `19/19`.
- **Actual Output:** `locationHint: null` on every requirement in Brief A (`lines 1336–1595`) and Brief C (`lines 4498–4720`), leaving only Brief B (`"Item 1"`..`"Item 6"`) populated.
- **Expected Behavior:** Restore structural `Paragraph N` / `Turn N` markers on sequentially structured emails/transcripts (keeping `null` only when source text truly lacks paragraph/turn structure), restoring `100%` `locationHint` coverage.

### Defect 4 — Stage B Paraphrase Duplication Inside `ambiguityNotes` (`6/12` vs `1/9` in 6D.1) `[Medium — Regression vs 6D.1]`
- **Affected Items:** `brief-a-ecommerce` (`req-5`, `req-6`), `brief-b-college` (`req-1`, `req-2`, `req-4`, `req-7`).
- **Actual Output:** `6/12` unclear items concatenate two overlapping sentences because Stage B paraphrased its own `ambiguityNotes` differently inside `unresolvedImplementationDetails[].unresolvedDetail` (`lines 271, 292, 1790, 1811, 1853, 1916`), while `mergeAmbiguityNotes()` preserved non-identical token/aspect pairs.
- **Expected Behavior:** Stage B should reuse concise matching phrasing across `ambiguityNotes` and `unresolvedDetail` when describing the exact same gap (as achieved on `3/3` items in Brief C and `req-5`/`req-6` in Brief B) and avoid mixing low-value pagination/layout wishes (`req-4`/`md-4`) with core coordinator-role blockers.

### Defect 5 — Live Stage C Conflict Reconciliation Path Unexercised (`unresolvedImplementationDetails: []`) `[Coverage Observation]`
- **Affected Path:** `reconcileStageCConflictsWithConfirmedRequirements()` (`src/lib/ai/classification-consistency.ts#L672-L729`).
- **Observation:** Stage C returned `unresolvedImplementationDetails: []` across all `3` briefs (`lines 941, 2508, 4094`), confirming schema compliance (`propertyOrdering`) but leaving live runtime reconciliation of a Stage C-detected conflict on a Stage B `confirmed` item verified only in offline mocked tests (and notably missed on Brief C `req-4`/`req-6` ownership).

---

## 6. Final Verdict

### Recommendation: **ACCEPT WITH LIMITATIONS**

**Justification:**
- Milestone 6D.2 delivered verified live fixes on **E-commerce `Order History and Status Tracking` (`req-6` → `unclear` + `md-2`/`cq-2`)**, **E-commerce `Browse` vs `Search` (`req-2`/`req-3`)**, **College `Report Viewing` vs `Export` (`req-4`/`req-5`)**, **Freelancer `Task Progress Updates` vs `Deliverable Submission` (`req-5`/`req-6`)**, **Stage C `propertyOrdering` prose-to-structured consistency (`0` prose self-omissions)**, and **100% pass rates across all deterministic pipeline invariants** (`3/3` briefs, `22/22` verbatim grounding, `22/22` weighted score/band math, `22/22` `pending` approval, `14/14` valid linked MDs/CQs, `3/3` reconciled `finalAnalysisSummary`).
- Full `ACCEPT` cannot be granted yet due to two remaining **High-severity** defects: (1) `Brief C` Paragraph 1 collaboration omission and Stage C's continued failure to emit `missingDecisions`/`clarificationQuestions` for freelancer assignment, task creation/assignment ownership, and client sign-off rules, and (2) `Brief B` Stage A's failure to split `"campus-wide settings"` out of `req-1`, causing Stage B to downgrade all of `Core RBAC` (`8.15 critical`) from `confirmed` to `unclear` — alongside Medium regressions in `locationHint` coverage (`31.8%`) and Stage B `ambiguityNotes` paraphrase concatenation (`6/12`).

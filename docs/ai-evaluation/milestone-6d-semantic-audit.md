# Milestone 6D — Live Evaluation Semantic Quality Audit

**Evaluated Output:** [`docs/ai-evaluation/milestone-6d-full-pipeline-results.json`](./milestone-6d-full-pipeline-results.json)  
**Baseline Comparison Reports:** [`docs/ai-evaluation/milestone-6c-semantic-audit.md`](./milestone-6c-semantic-audit.md), [`docs/ai-evaluation/milestone-6c-full-pipeline-results.json`](./milestone-6c-full-pipeline-results.json)  
**Executed Run Timestamp:** `2026-12-06T17:23:55.982Z`  
**Model & Prompt Versions:** `gemini-3.5-flash-lite` (`extract-requirements-v2` + `classify-requirements-v5` + `analyze-missing-info-v4`)  
**Source Fixtures Audited Against:**
- Brief A: [`tests/fixtures/ai-evaluation/brief-a-ecommerce.ts`](../../tests/fixtures/ai-evaluation/brief-a-ecommerce.ts) (`Northstar Goods Online Store`, `email`, `989` chars)
- Brief B: [`tests/fixtures/ai-evaluation/brief-b-college.ts`](../../tests/fixtures/ai-evaluation/brief-b-college.ts) (`Greenfield College Academic Portal`, `note`, `1252` chars)
- Brief C: [`tests/fixtures/ai-evaluation/brief-c-freelancer.ts`](../../tests/fixtures/ai-evaluation/brief-c-freelancer.ts) (`StudioBridge Freelancer Portal`, `transcript`, `1085` chars)

---

## 1. Executive Summary

### Run Metrics Comparison (Milestone 6C vs Milestone 6D)

| Metric | Milestone 6C (`v1/v4/v3`) | Milestone 6D (`v2/v5/v4`) | Delta |
| --- | ---: | ---: | --- |
| Live Gemini Requests (`3` per brief) | 9 (`0` retries) | 9 (`0` retries) | Equal |
| Brief Structural / Grounding Pass Rate | 3/3 (100%) | 3/3 (100%) | Equal |
| Total Extracted Requirements | 19 (A: 7, B: 6, C: 6) | **20** (A: 8, B: 6, C: 6) | +1 (Brief A `req-2`/`req-3` split) |
| Final Confirmed / Unclear Split | 10 / 9 | **11 / 9** | +1 Confirmed (A split), B shifted 2→unclear for roles, C lost upload limits on `req-2` |
| Application Normalization Downgrades | 0 | 0 | Equal |
| Final Missing Decisions | 7 (A: 3, B: 3, C: 1) | **9** (A: 3, B: 3, C: 3) | +2 in Brief C (`md-1`, `md-2`, `md-3`) |
| Final Clarification Questions | 10 (A: 3, B: 3, C: 4) | **9** (A: 3, B: 3, C: 3) | 0 orphaned CQs (`9/9` linked to MDs) |
| `importance.rationale` Populated on Confirmed | 0/10 (`0%`, all `null`) | **11/11 (`100%`)** | Fixed |
| `importance.rationale` Free of `ambiguityNotes` | 0/9 unclear items | **20/20 (`100%`)** | Fixed |
| Verbatim Grounded Evidence & Metadata Match | 19/19 (100%) | **20/20 (100%)** | Equal |
| `approvalStatus === "pending"` | 19/19 (100%) | **20/20 (100%)** | Equal |
| Deterministic Weighted Score Verified | 19/19 (100%) | **20/20 (100%)** | Equal |
| Combined Pipeline Latency (`ms`) | 55,397 ms | 66,247 ms | +10,850 ms (+19.6%) |
| Combined Total Tokens | 34,135 | 40,017 | +5,882 tokens (+17.2%) |

### Overall Assessment

Milestone 6D delivered decisive, verifiable improvements in three core targets while revealing one notable regression on Brief C upload constraints and two remaining multi-item extraction/consolidation defects:

1. **Major Wins Verified Live:**
   - **Priority 4 (Importance Rationales):** 100% of extracted requirements (`11/11` Confirmed and `9/9` Unclear) now produce structured, non-null `importance.rationale` derived from all four `factorRationales` with zero duplication of `ambiguityNotes` and 100% deterministic math.
   - **Priority 2 (College Surgical Role Consistency):** Stage B caught both unmapped roles (`Office staff` on `req-2`, `Department coordinators` on `req-4`), downgraded **only** `req-2` and `req-4`, kept core `Role-Based Access Enforcement` (`req-1`, Admins/Faculty/Students) and `Faculty Daily Attendance Entry` (`req-3`) as `confirmed`, and surfaced `md-1` + `cq-1` cleanly in Stage C.
   - **Priority 1 (Freelancer Task Statuses, Revision Boundaries & File Retention):** Stage C recovered missing decisions for task statuses (`md-1`), revision boundaries (`md-2`), and post-completion file retention (`md-3`), with `3/3` clarification questions properly linked (`0` null `targetMissingDecisionTempKey`).
   - **Priority 5 (Brief A Atomic Splitting & Grounding):** `Browse Products by Category` (`req-2`) and `Search Catalog by Product Name or Keyword` (`req-3`) were split into distinct atomic requirements preserving exact verbatim evidence and `tempKey` references.

2. **Remaining Gaps & Regressions Found:**
   - **[High] Freelancer `req-2` Upload Constraints Missed:** Unlike Milestone 6C, Milestone 6D left `Project Workspace File Uploads` (`req-2`) as `confirmed` in both Stage A and Stage B, omitting upload constraints (accepted formats, max file size, storage limits) from `unresolvedImplementationDetails`, `missingDecisions`, and `clarificationQuestions`.
   - **[High] Freelancer Workflow & Collaboration Omissions:** Transcript Line 10 (`clients collaborate directly with assigned freelancers`) still produced zero extracted requirements, implied task creation/assignment ownership and client review/sign-off workflow rules remain unflagged, and `req-5` (`Freelancer Task Progress Updates and Work Submission`) remained unsplit.
   - **[Medium] College `md-3` / `cq-3` Cross-Domain Over-Consolidation:** Stage C bundled `req-4` export file formats and `req-6` notification channel/threshold into a single `missingDecisions` item (`md-3`) and compound question (`cq-3`, targeting only `req-4`).
   - **[Medium] Brief C Stale `finalAnalysisSummary`:** `resolveFinalAnalysisSummary()` kept Stage B's `"a missing decision regarding file retention"` sentence even though Stage C produced `3` distinct missing decisions (`md-1`, `md-2`, `md-3`).

**Final Recommendation:** **ACCEPT WITH LIMITATIONS**

---

## 2. Targeted Verification Against Milestone 6D Acceptance Criteria

### 2.1 Freelancer (`brief-c-freelancer`) Missing Decisions

| Target Area | Expected Behavior | Actual Stage A / B / C Output | Status |
| --- | --- | --- | --- |
| Upload constraints (`req-2`) | Flag unspecified file formats, max file size, and storage limits; capture as needed decision separate from file retention | `req-2` remained **`confirmed`** in Stage A (`3246–3273`) and Stage B (`3469–3496`); **0** `unresolvedImplementationDetails`, **0** `missingDecisions`, **0** `clarificationQuestions` on upload limits | **Failed (Regression vs 6C)** |
| Task status values (`req-5`) | Flag `"standard statuses"` as unclear and record missing decision | Stage B downgraded `req-5` (`confirmed -> unclear`) in `unresolvedImplementationDetails` (`3618–3621`); Stage C created `md-1` (`Task Progress Status State Machine`, `high`, `rel: ["req-5"]`) | **Passed** |
| Revision boundaries (`req-6`) | Keep revision cycle vs out-of-scope rework unclear and record missing decision | Stage B flagged `req-6` (`3623–3626`); Stage C created `md-2` (`Deliverable Revision Cycle Policy`, `medium`, `rel: ["req-6"]`) | **Passed** |
| File retention after project completion | Keep absent retention policy out of requirements and capture cleanly in `missingDecisions` | Not fabricated as a requirement; Stage C created `md-3` (`Post-Completion File Retention Policy`, `medium`, `rel: ["req-2"]`, `missingDecisionsHaveZeroEvidence: true`) | **Passed** |
| Upload constraints vs file retention separation | Two separate decisions, never falsely merged | `md-3` exists cleanly, but upload constraints were never emitted upstream in Stage B/C so separation was not exercised live | **Not Exercised (Upstream Omission)** |
| Clarification question references | Every CQ links to valid requirement and missing decision | `cq-1 -> md-1 / req-5`, `cq-2 -> md-2 / req-6`, `cq-3 -> md-3 / req-2` (`3/3` valid, `0` orphaned) | **Passed** |

### 2.2 College (`brief-b-college`) Role Permissions

| Check | Expected Behavior | Actual Output in JSON | Status |
| --- | --- | --- | --- |
| Office staff (`req-2`) conflict | Identify `Office staff` as unmapped vs Item 1 RBAC (`Admins, Faculty, Students`) | Stage B `unresolvedImplementationDetails` (`2296–2299`) & `ambiguityNotes` (`2204`) flagged `Office staff` explicitly; downgraded `req-2` (`confirmed -> unclear`) | **Passed** |
| Department coordinators (`req-4`) conflict | Identify `department coordinators` as unmapped vs Item 1 RBAC (+ export format gap) | Stage B `unresolvedImplementationDetails` (`2301–2304`) & `ambiguityNotes` (`2233`) flagged `department coordinators` AND export formats; downgraded `req-4` (`confirmed -> unclear`) | **Passed** |
| Surgical downgrading & core RBAC preservation | Downgrade ONLY affected items; keep core RBAC (`req-1`) Confirmed | `req-1` (`Role-Based Access Enforcement`, `8.15 critical`) and `req-3` (`Faculty Daily Attendance Entry`, `7.25 high`) remained **`confirmed`**; only `req-2`, `req-4`, `req-5`, `req-6` are `unclear` | **Passed** |
| Stage C missing-decision & question handling | Clean distinct missing decisions + valid CQ links | `md-1` + `cq-1` cleanly cover Office staff & Department coordinators (`rel: ["req-2", "req-4"]`); **Issue:** `md-3` & `cq-3` (`2669–2705`) bundled `req-4` export formats together with `req-6` alert threshold/channel | **Partial Pass (Bundled `md-3`/`cq-3`)** |

### 2.3 Freelancer (`brief-c-freelancer`) Workflow Extraction

| Check | Expected Behavior | Actual Output in JSON | Status |
| --- | --- | --- | --- |
| Project collaboration framing (Line 10) | Extract explicit direct client–freelancer collaboration & assigned-freelancer scope with verbatim evidence | **Omitted (`0` citations):** Line 10 (`"Founder: We need a clean project portal where our clients collaborate directly with assigned freelancers."`) was skipped by Stage A (`3213–3435`) and unaddressed in Stage C (`3668–3731`) | **Failed (Unresolved)** |
| Task creation & assignment (Lines 14–15 implied) | Distinguish grounded deadline/progress tracking from unstated task-creation/assignment ownership (via `missingDecisions` / `clarificationQuestions`) | Deadline display (`req-4`) and progress updates (`req-5`) are grounded; **0** requirements or clarification/missing decisions address who creates or assigns project tasks | **Failed (Unresolved)** |
| Deliverable submission & client review/sign-off (Lines 15–16) | Capture work submission and client review/sign-off clearly without invented behavior | Submission stays bundled inside `req-5` (`"Freelancer Task Progress Updates and Work Submission"`); client sign-off criteria/review actions are referenced only inside `req-6` (`Deliverable Revision Cycle`) with no client-review decision or question | **Partial / Bundled** |
| Grounding of extracted items | Every extracted requirement cites exact verbatim evidence | `6/6` Brief C requirements (`req-1`–`req-6`) cite exact contiguous substrings of `sourceText` (`evidenceItemsChecked: 6`, `0` inventions) | **Passed** |

### 2.4 Importance Rationale & Deterministic Scoring (`20/20`)

| Check | Milestone 6C | Milestone 6D Actual (`20/20`) | Status |
| --- | --- | --- | --- |
| `importance.rationale` populated on Confirmed | `0/10` (`null`) | **`11/11` (`100%`)** formatted from all 4 `factorRationales` | **Passed** |
| `importance.rationale` populated on Unclear | `9/9` had `ambiguityNotes` | **`9/9` (`100%`)** formatted from all 4 `factorRationales` | **Passed** |
| `importance.rationale` free of `ambiguityNotes` | `0/9` unclear items | **`20/20` (`100%`)** zero duplication of `ambiguityNotes` | **Passed** |
| Deterministic weighted score & band match | `19/19` (`100%`) | **`20/20` (`100%`)** (`deterministicScoringVerified: true` across all 3 briefs) | **Passed** |
| `ambiguityNotes` internal restatement dedup | `9/9` duplicated | **`2/9` clean** (`Brief A req-5`, `Brief B req-2`); **`7/9` still concatenate paraphrased sentences** in `finalStructuredOutput.unclearRequirements[].ambiguityNotes` | **Partial (Low internal UI polish)** |

### 2.5 Requirement Quality & Grounding (`20/20`)

| Check | Brief A (`8`) | Brief B (`6`) | Brief C (`6`) | Overall |
| --- | --- | --- | --- | --- |
| Atomic splitting of compound behaviors | **Improved:** `req-2` (category browsing) & `req-3` (keyword search) split; `req-1` (auth + profile) still combined | Unsplit: `req-1` (RBAC + `"campus-wide settings"` + student view); `req-4` (report viewing vs export) | Unsplit: `req-5` (task statuses vs work submission) | **Partial** |
| Accurate requirement categories | `8/8` `functional` (appropriate; no forced NFR/UX) | `6/6` `functional` (ordinary RBAC correctly kept `functional`) | `6/6` `functional` (`"clean project portal"` omitted; not misclassified as `ux`) | **Passed Calibration** |
| Zero invented requirements | 8/8 grounded | 6/6 grounded | 6/6 grounded | **Passed (`20/20`)** |
| Valid `tempKey`s & cross-references | `tempKeysUnique: true`, `crossReferencesValid: true` | `tempKeysUnique: true`, `crossReferencesValid: true` | `tempKeysUnique: true`, `crossReferencesValid: true` | **Passed (`3/3`)** |
| Verbatim excerpts & metadata match | `8/8` exact substrings (`req-5` excerpt omits trailing `", although we have not chosen..."` clause), `0` metadata mismatches | `6/6` exact substrings, `Item 1–6` `locationHint`, `0` mismatches | `6/6` exact substrings, `0` mismatches | **Passed (`20/20`)** |

---

## 3. Complete Issue & Defect Register

### Issue 1 — Freelancer Upload Constraints Missing (`confirmed` Instead of `unclear`, Absent From Stage C)
- **Brief & `tempKey`:** `brief-c-freelancer` — `req-2` (`REQ-002`: `Project Workspace File Uploads`)
- **Severity:** **High** (Regression vs Milestone 6C)
- **Actual Output:** Stage A (`lines 3246–3273`) and Stage B (`lines 3469–3496`) kept `req-2` in `confirmedRequirements` with `ambiguityNotes: null`. Stage B `unresolvedImplementationDetails` (`lines 3616–3627`) listed only `req-5` and `req-6`, and Stage C (`lines 3668–3731`) generated `missingDecisions` and `clarificationQuestions` only for task statuses (`md-1`), revision boundaries (`md-2`), and post-completion file retention (`md-3`), omitting upload constraints completely.
- **Expected Behavior:** Identify unstated file upload constraints (accepted file formats beyond illustrative `"design assets and project documents"`, maximum file size, workspace storage limits) as an unresolved implementation detail/policy decision for `req-2`, separate from `md-3` (`Post-Completion File Retention Policy`), with a dedicated clarification question.
- **Evidence (`milestone-6d-full-pipeline-results.json`):** `lines 3108–3126` (`req-2` `transition: "confirmed -> confirmed"`, `finalAmbiguityNotes: null`); `lines 3616–3627` (only 2 unresolved details: `req-5`, `req-6`); `lines 3912–3972` (`md-1..md-3` omit upload constraints).

### Issue 2 — Freelancer Collaboration Framing, Task Assignment Ownership, and Client Review/Sign-off Omitted
- **Brief & `tempKey`:** `brief-c-freelancer` — unextracted Line 10 & implied workflow steps (`req-1`, `req-4`, `req-5`, `req-6`)
- **Severity:** **High**
- **Actual Output:** Stage A extracted `6` requirements matching Lines 11–16 only (`lines 3213–3391`). Line 10 (`"Founder: We need a clean project portal where our clients collaborate directly with assigned freelancers."`) has zero evidence matches; no requirement or clarification question asks who assigns freelancers to projects, who creates/assigns project tasks, or what client deliverable review/sign-off permissions/actions apply. In addition, `req-5` (`lines 3854–3880`) remains bundled (`"update their assigned task progress across standard statuses and submit work for client review"`).
- **Expected Behavior:** Extract grounded collaboration (`Line 10`) as an atomic requirement with verbatim evidence, split task progress updates from deliverable submission (`Line 15`), and flag unstated workflow ownership (freelancer assignment, task creation/assignment, client review/sign-off acceptance rules) in `missingDecisions` / `clarificationQuestions` without inventing requirements.
- **Evidence (`milestone-6d-full-pipeline-results.json`):** `lines 3213–3435` (`stageARawOutput` `6` items, `0` citations of `"collaborate directly with assigned freelancers"`); `lines 3854–3880` (`req-5` compound title/description); `lines 3912–3972` (no collaboration/assignment/sign-off decision or question).

### Issue 3 — College Stage C Bundled Two Unrelated Decisions Into `md-3` and `cq-3`
- **Brief & `tempKey`:** `brief-b-college` — `md-3` & `cq-3` (spanning `req-4` and `req-6`)
- **Severity:** **Medium**
- **Actual Output:** Although Stage B emitted `4` clean separate `missingDecisions` (`md-1` roles, `md-2` export formats, `md-3` corrections, `md-4` alert threshold & channel; `lines 2316–2362`), Stage C merged export formats (`req-4`) and low-attendance alert threshold/channel (`req-6`) into a single `md-3` (`"Report Export Formats and Low Attendance Notification Configuration"`, `relatedRequirementTempKeys: ["req-4", "req-6"]`) and a single 3-part compound `cq-3` pointing only to `targetRequirementTempKey: "req-4"` (`lines 2425–2462`, `2669–2705`), leaving `req-6` with no clarification question targeting `req-6`.
- **Expected Behavior:** Keep `Attendance Report Export Formats` (`req-4`) and `Low Attendance Alert Threshold and Channel` (`req-6`) as two distinct `missingDecisions` items with dedicated `clarificationQuestions` targeting `req-4` and `req-6` separately.
- **Evidence (`milestone-6d-full-pipeline-results.json`):** `lines 2669–2679` (`md-3` combines `"report exports"`, `"percentage threshold"`, and `"channels"`); `lines 2699–2705` (`cq-3` triple-question targeting `req-4` only).

### Issue 4 — Brief C `finalAnalysisSummary` Stale Relative to Stage C Output
- **Brief & `tempKey`:** `brief-c-freelancer` — `finalAnalysisSummary` (project-level)
- **Severity:** **Medium**
- **Actual Output:** Because `normalizationDowngradeCount === 0` (`line 3052`), `resolveFinalAnalysisSummary()` used `stageBRawOutput.analysisSummary` (`line 3084`), which concludes: `"Additionally, a missing decision regarding file retention after project completion has been documented."` — even though `finalStructuredOutput.missingDecisions` (`lines 3912–3946`) actually contains **3** missing decisions (`md-1` Task Progress Status State Machine, `md-2` Deliverable Revision Cycle Policy, `md-3` Post-Completion File Retention Policy), all described accurately in `stageCRawOutput.analysisSummary` (`line 3669`).
- **Expected Behavior:** `finalAnalysisSummary` should accurately summarize Stage C's final `missingDecisions` (`3` in Brief C) rather than echoing Stage B's pre-Stage-C count when Stage C modifies or expands missing decisions.
- **Evidence (`milestone-6d-full-pipeline-results.json`):** `line 3084` & `line 3437` (`"a missing decision regarding file retention"`) vs `lines 3669–3704` & `lines 3912–3946` (`3` final `missingDecisions`).

### Issue 5 — Residual Compound Extraction & Masked `"campus-wide settings"` Scope
- **Brief & `tempKey`:** `brief-b-college` `req-1` & `req-4`; `brief-a-ecommerce` `req-1` & implied guest-checkout/admin-auth
- **Severity:** **Medium**
- **Actual Output:**
  - `brief-b-college req-1` (`Role-Based Access Enforcement`, `lines 2468–2495`) kept `"Admins manage campus-wide settings"` and `"students can view only their own profile and attendance"` bundled inside `confirmed` RBAC without clarifying what `"campus-wide settings"` cover.
  - `brief-b-college req-4` (`Attendance Reports Generation and Exporting`, `lines 2557–2584`) combined clear report viewing/filtering with unclear export generation/coordinator scope.
  - `brief-a-ecommerce req-1` (`lines 1007–1034`) combined account registration/login with profile management (`"manage their profile"`), while admin auth (`req-7`) and guest-vs-logged-in checkout (`req-4`/`req-5`/`req-6`) remained implicit.
- **Expected Behavior:** Split report viewing/filtering (`confirmed` modulo coordinator scope) from report export (`unclear`), isolate undefined `"campus-wide settings"`, and keep cohesive CRUD (`req-4` cart, `req-7` admin product, `req-2` student records) unified.
- **Evidence (`milestone-6d-full-pipeline-results.json`):** `lines 2468–2495` (`Brief B req-1`), `lines 2557–2584` (`Brief B req-4`), `lines 1007–1034` (`Brief A req-1`).

### Issue 6 — Redundant Paraphrased Sentences Inside `finalStructuredOutput.unclearRequirements[].ambiguityNotes`
- **Brief & `tempKey`:** `brief-a-ecommerce` (`req-6`, `req-8`); `brief-b-college` (`req-4`, `req-5`, `req-6`); `brief-c-freelancer` (`req-5`, `req-6`)
- **Severity:** **Low** (downgraded from Milestone 6C Medium because `importance.rationale` is now completely clean and unaffected)
- **Actual Output:** While `importance.rationale` no longer duplicates `ambiguityNotes`, `7/9` unclear requirements in `finalStructuredOutput.unclearRequirements[].ambiguityNotes` still concatenate `rawStageBAmbiguityNotes` and `unresolvedDetail` when phrased with synonyms below the `0.70` Jaccard threshold (e.g., `Brief A req-6`, `line 1209`: `"The actual allowed order statuses and state transitions are not defined in the source material. Order statuses and exact lifecycle states are undefined."`).
- **Expected Behavior:** Deduplicate paraphrased single-gap restatements inside `mergeAmbiguityNotes()` while keeping multi-part ambiguities (such as `Brief B req-4` missing role + missing export format) intact.
- **Evidence (`milestone-6d-full-pipeline-results.json`):** `lines 292, 334, 1842, 1863, 1884, 3185, 3206`.

### Issue 7 — Brief A `req-5` Partial Sentence Excerpt & Null `locationHint` on Briefs A/C
- **Brief & `tempKey`:** `brief-a-ecommerce req-5`; `brief-a-ecommerce` (`8/8`) & `brief-c-freelancer` (`6/6`) `locationHint`
- **Severity:** **Low**
- **Actual Output:**
  - `brief-a-ecommerce req-5` (`lines 1518–1520`) cited `"Customers must complete online payment during checkout before an order is confirmed"`, stopping before `", although we have not chosen an online payment provider yet."` (still a valid exact substring, and Stage B caught and downgraded `req-5` to `unclear`).
  - `14/20` evidence objects (`brief-a-ecommerce` `8/8`, `brief-c-freelancer` `6/6`) set `locationHint: null` (`brief-b-college` sets `"Item 1"`–`"Item 6"`).
- **Expected Behavior:** Preserve full qualifying clauses in excerpts where ambiguity lives in the same sentence, and optionally populate paragraph/turn hints cleanly where helpful.
- **Evidence (`milestone-6d-full-pipeline-results.json`):** `lines 482, 794, 1519` (`req-5` excerpt); `lines 1335–1594` & `lines 4006–4191` (`locationHint: null`).

---

## 4. Milestone 6C → Milestone 6D Defect Resolution Tracker

| Milestone 6C Defect | 6C Severity | Milestone 6D Outcome | Verification Summary |
| --- | --- | --- | --- |
| **[6C H-1]** Brief C Stage C omitted MDs for task statuses, revision rules & uploads (`1` MD, `3/4` orphaned CQs) | High | **Partially Fixed** (`2/3` fixed, `1` regressed) | Task statuses (`md-1`) & revision rules (`md-2`) added + linked cleanly (`3/3` CQs valid, `0` orphans); **upload constraints regressed** (`req-2` stayed `confirmed` and omitted in Stage B/C) |
| **[6C H-2]** Brief B unflagged `Office staff` / `department coordinators` vs Item 1 RBAC | High | **Fixed** | Stage B flagged both roles (`req-2`, `req-4`), downgraded **only** those items, preserved `req-1` RBAC as `confirmed`, and Stage C consolidated `md-1` + `cq-1` |
| **[6C H-3]** Brief C Line 10 collaboration, task creation/assignment & client sign-off omitted | High | **Unresolved** | Line 10 still has `0` citations; task creation/assignment ownership & client sign-off flow still omitted; `req-5` still bundled |
| **[6C M-1]** `importance.rationale` null on Confirmed & duplicated `ambiguityNotes` on Unclear | Medium | **Fixed (Output Field) / Partial (Internal `ambiguityNotes`)** | `20/20` drafts (`11` Confirmed, `9` Unclear) have clean factor-based `importance.rationale` with **0** `ambiguityNotes` leakage; `7/9` `ambiguityNotes` fields still show paraphrased two-sentence concatenation |
| **[6C M-2]** `100%` `functional` category collapse (`19/19`) | Medium | **Calibrated / Addressed by Design** | `20/20` `functional` aligns with Adjustment 4 (ordinary RBAC kept `functional`, vague `"clean project portal"` not forced to `ux`); no source NFRs present to exercise other categories |
| **[6C M-3]** Extraction atomicity / bundled requirements (`Browse/Search`, `Report View/Export`, `RBAC/Settings`, `Progress/Submit`) | Medium | **Partially Fixed** | Brief A `Browse by Category` (`req-2`) & `Keyword Search` (`req-3`) cleanly split with preserved verbatim evidence; `Brief B req-1`, `Brief B req-4`, `Brief C req-5`, `Brief A req-1` remain bundled |
| **[6C M-4]** Brief A implicit Admin access & guest checkout unflagged | Medium | **Unresolved** | Admin auth scope and guest-vs-logged-in checkout distinction remain implicit |
| **[6C L-1]** Importance score compression & Brief B 3-way `5.50` tie | Low | **Improved** | Range broadened to `5.15–8.15`; Brief B 3-way tie eliminated (`6.25`, `6.15`, `5.15`, `5.25`) |
| **[6C L-2]** Null `locationHint` on Briefs A & C | Low | **Unresolved** | `14/20` (`Brief A` & `Brief C`) still `null`; `Brief B` populates `"Item 1"–"Item 6"` |
| **[6C L-3]** Out-of-order `REQ-00x` codes & generic recipient roles | Low | **Partially Improved** | Brief A/B stakeholder roles sharpened (`Store Owner`, `Academic Registrar`, `Campus Operations Manager`); `confirmed`-before-`unclear` code ordering preserved by design |
| **[New 6D]** Brief B `md-3` / `cq-3` cross-domain bundling (`req-4` export + `req-6` alerts) | Medium *(New)* | **New Issue** | Stage C merged two unrelated gaps into `md-3` and `cq-3` targeting `req-4` only |
| **[New 6D]** Brief C `finalAnalysisSummary` stale Stage B wording (`"a missing decision"` vs `3`) | Medium *(New)* | **New Issue** | `resolveFinalAnalysisSummary()` returned Stage B summary instead of reflecting Stage C's `3` `missingDecisions` |

---

## 5. Final Recommendation

### Recommendation: **ACCEPT WITH LIMITATIONS**

**Rationale:**  
Milestone 6D materially advances semantic quality and safety without breaking any grounding, determinism, or schema invariant: `20/20` requirements preserve exact verbatim evidence and source attribution, `20/20` enforce `approvalStatus: "pending"`, `20/20` pass deterministic scoring/band math, `20/20` Confirmed and Unclear requirements now carry clean factor-derived `importance.rationale` free of `ambiguityNotes`, College RBAC (`req-1`) stays confirmed while only `Office staff` (`req-2`) and `Department coordinators` (`req-4`) are surgically downgraded, Brief A `Browse` vs `Search` splits cleanly, and Brief C Stage C now links all clarification questions to valid missing decisions (`md-1`, `md-2`, `md-3`).

**Recommended Follow-Up Before Full Unconditional Acceptance (Post-6D Polish):**
1. Recover Brief C **upload-constraint detection** (file formats, max file size, storage quotas on `req-2`) in Stage B/C so `req-2` limits are surfaced separately from `md-3` (`Post-Completion File Retention Policy`).
2. Add explicit Brief C coverage for **Line 10 client–freelancer collaboration/assignment**, **task creation/assignment ownership**, **review/sign-off flow**, and atomic splitting of `req-5` / `Brief B req-4`.
3. Prevent Stage C from **merging unrelated gaps across different requirements** (`Brief B md-3` combining `req-4` export formats with `req-6` alerts) and ensure `resolveFinalAnalysisSummary()` reconciles when Stage C changes `missingDecisions` (`Brief C finalAnalysisSummary`).

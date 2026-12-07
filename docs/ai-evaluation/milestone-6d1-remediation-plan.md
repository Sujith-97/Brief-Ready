# Milestone 6D.1 — Targeted Quality Remediation Plan

**Target Scope:** Remediate the remaining semantic quality defects identified in [`docs/ai-evaluation/milestone-6d-semantic-audit.md`](./milestone-6d-semantic-audit.md) based on [`docs/ai-evaluation/milestone-6d-full-pipeline-results.json`](./milestone-6d-full-pipeline-results.json) (`gemini-3.5-flash-lite`, `extract-requirements-v2` + `classify-requirements-v5` + `analyze-missing-info-v4`).  
**Status:** Proposed Plan (awaiting review and approval — no source code, prompts, tests, schemas, or fixtures modified).

---

## 1. Root-Cause Analysis by Defect

### Defect 1 — Freelancer Upload Constraints Missed (`brief-c-freelancer`, `req-2`) [High]
- **Observed Behavior:** In Milestone 6D live output, `req-2` (`Project Workspace File Uploads`) remained `confirmed` in both Stage A (`lines 3246–3273`) and Stage B (`lines 3469–3496`), with zero `unresolvedImplementationDetails` and zero Stage C `missingDecisions`/`clarificationQuestions` covering accepted file formats, max file size, or workspace storage limits.
- **Root Cause:**
  1. `CLASSIFICATION_SYSTEM_INSTRUCTION` in [`src/prompts/classify-requirements.ts`](../../src/prompts/classify-requirements.ts#L105-L111) enumerates export formats, status lists, undefined qualifiers, operational policies, and notification channels/thresholds, **but omits file upload validation and storage limits** (accepted file types beyond non-exhaustive `"such as design assets and project documents"`, max upload size, workspace storage quota).
  2. Expanded cross-role consistency instructions in `classify-requirements-v5` shifted Stage B attention toward role mismatches while Stage A/B treated `"such as design assets and project documents"` as sufficient to mark `req-2` `confirmed`, missing that engineering/QA validation and bucket limits cannot be built without format/size/quota rules.
  3. Similarly, `MISSING_INFO_SYSTEM_INSTRUCTION` Rule 2 in [`src/prompts/analyze-missing-info.ts`](../../src/prompts/analyze-missing-info.ts#L37) mentions `export formats, undefined status workflows, or SLAs`, but does not explicitly mention file upload constraints (formats, size caps, storage limits) as distinct from post-completion file-retention duration (`md-3`).

### Defect 2 — Freelancer Collaboration Framing and Workflow Omissions (`brief-c-freelancer`) [High]
- **Observed Behavior:**
  - Opening line (`"Founder: We need a clean project portal where our clients collaborate directly with assigned freelancers."`) produced `0` extracted requirements.
  - Implied workflow ownership (`who creates and assigns tasks` in Lines 14–15, `who assigns freelancers` in Line 10, `client deliverable review/sign-off` actions in Lines 15–16) produced zero grounded requirements or open workflow-ownership clarification/missing decisions.
  - `req-5` (`Freelancer Task Progress Updates and Work Submission`) remained bundled across task status updates (`unclear`) and client review submission.
- **Root Cause:**
  1. In `extract-requirements-v2`, Rule 4 groups opening/framing coverage together with workflow handoffs, while `REQUIREMENT_CATEGORY_DEFINITIONS` warns against turning vague `"clean portal"` phrases into `ux` requirements. Gemini over-applied that caution and treated Line 10 as non-functional preamble rather than extracting `"clients collaborate directly with assigned freelancers"` as a `functional` capability.
  2. Multi-step handoffs spanning lines (assignment → task creation/assignment → progress updates → submission → client review → revision → final sign-off) are only lightly prompted in Stage A (whose `missingDecisions` are intentionally discarded by `analyzeRequirements()`), while Stage C (`analyze-missing-info-v4`) focuses primarily on `<extracted_requirements>` and `<unresolved_implementation_details>` without checking end-to-end actor/ownership handoffs against the full source.
  3. Atomicity rules in `extract-requirements-v2` Rule 1 embed `updating task progress statuses vs submitting work for client review` inside a dense parenthetical alongside four other examples, causing Gemini to keep `req-5` bundled.

### Defect 3 — College Missing-Decision Over-Consolidation (`brief-b-college`, `md-3` / `cq-3`) [Medium]
- **Observed Behavior:** Stage B properly produced 4 separate decisions (`md-1` roles, `md-2` export formats, `md-3` corrections, `md-4` alert threshold & channel; `lines 2316–2362`), whereas Stage C collapsed export formats (`req-4`) and low-attendance alert channel/threshold (`req-6`) into a single omnibus `md-3` (`"Report Export Formats and Low Attendance Notification Configuration"`, `relatedRequirementTempKeys: ["req-4", "req-6"]`) and a single 3-part compound `cq-3` targeting only `req-4` (`lines 2669–2705`), leaving `req-6` with no clarification question targeting `req-6`.
- **Root Cause:**
  1. `analyze-missing-info-v4` Rule 3 pushes consolidation (`"Avoid duplicates"`, `"without 1:1 padding"`), without an explicit anti-bundling boundary prohibiting Stage C from merging **unrelated decisions across distinct functional capabilities/requirements** (e.g., report file formats vs alert thresholds/channels).
  2. Because `clarificationQuestions[]` carries a single `targetRequirementTempKey`, bundling two unrelated gaps into one `cq-3` dropped the question-level link to `req-6`.
  3. Checked `deduplicateMissingDecisions()` in [`src/lib/ai/missing-decisions.ts`](../../src/lib/ai/missing-decisions.ts#L433-L472): Stage C itself returned the bundled `md-3` cleanly before deduplication ran, so code deduplication did not cause this merge—prompt instruction balance did.

### Defect 4 — Stale Final Summary Relative to Stage C (`brief-c-freelancer`, `finalAnalysisSummary`) [Medium]
- **Observed Behavior:** `finalAnalysisSummary` for Brief C (`line 3084`) concludes `"Additionally, a missing decision regarding file retention after project completion has been documented."`, contradicting `finalStructuredOutput.missingDecisions` (`3` items: `md-1` task statuses, `md-2` revision cycle policy, `md-3` post-completion file retention).
- **Root Cause:**
  - In [`src/lib/ai/classification-consistency.ts`](../../src/lib/ai/classification-consistency.ts#L443-L464), `resolveFinalAnalysisSummary()` only calls deterministic `buildReconciledSummary()` when `params.downgradedRequirementTempKeys.length > 0`. When Stage B self-classifies cleanly (`0` normalization downgrades), `resolveFinalAnalysisSummary()` unconditionally returns `params.stageBAnalysisSummary`.
  - Stage B's summary was authored **before Stage C ran**, so whenever Stage C adds, drops, deduplicates, or splits `missingDecisions` relative to Stage B's provisional `missingDecisions`, `finalAnalysisSummary` remains stale relative to Stage C.

### Defect 5 — Residual Requirement & Formatting Quality [Medium / Low]
1. **Compound Requirements (`Brief B req-1`, `req-4`; `Brief A req-1`):**
   - `extract-requirements-v2` Rule 1 packed multiple split patterns into one line; Stage A split `Browse` vs `Search` (`Brief A req-2`/`req-3`) cleanly, but left `Brief B req-4` (report viewing/filtering vs unspecified export) and `Brief B req-1` (RBAC roles vs unspecified `"campus-wide settings"` / student view) bundled. (`Brief A req-1` auth + profile management is borderline cohesive vs mildly bundled and should not be artificially over-split.)
2. **Paraphrased Restatements Inside `ambiguityNotes` (`7/9` unclear items):**
   - Inspecting all 7 doubled pairs in `milestone-6d-full-pipeline-results.json` (`lines 292, 334, 1842, 1863, 1884, 3185, 3206`): `mergeAmbiguityNotes()` in [`src/lib/ai/classification-consistency.ts`](../../src/lib/ai/classification-consistency.ts#L259-L315) relies on `computeTokenSetOverlap()` with `jaccard >= 0.7 || (overlapCoeff >= 0.85 && intersectionSize >= 3)` using `extractSemanticConceptTokens()`.
   - Paraphrased pairs like `"The actual allowed order statuses and state transitions are not defined in the source material."` vs `"Order statuses and exact lifecycle states are undefined."` include non-stopword filler/synonyms (`actual`, `allowed`, `source`, `material`, `lifecycle`, `transition`, `list`, `referred`, `updates`), dropping Jaccard to `0.25–0.57` and `overlapCoeff` to `0.67–0.71` so both sentences were concatenated even though they express the exact same single gap.
3. **Partial Verbatim Excerpt on `Brief A req-5` & Null `locationHint` on Briefs A/C:**
   - `Brief A req-5` (`lines 482, 794, 1519`) cited `"Customers must complete online payment during checkout before an order is confirmed"`, truncating `", although we have not chosen an online payment provider yet."`, because Stage A focused on the confirmed action clause before the deferral clause.
   - `Brief A` (`email`) and `Brief C` (`transcript`) left `locationHint: null` (`14/20` items) because `extract-requirements-v2` Rule 6 says `"locationHint when discernible"` without concrete examples for email paragraphs or speaker transcript turns (only numbered lists in Brief B used `"Item 1"–"Item 6"`).

---

## 2. Exact Files and Functions to Change

| File | Symbol / Function | Purpose of Change |
| --- | --- | --- |
| [`src/prompts/extract-requirements.ts`](../../src/prompts/extract-requirements.ts) | `EXTRACTION_PROMPT_VERSION`, `EXTRACTION_SYSTEM_INSTRUCTION` | Clarify framing collaboration extraction (not aesthetic fluff), workflow handoff splits (`req-5` statuses vs submission; `Brief B req-4` view vs export; RBAC vs `"campus-wide settings"`), full-sentence excerpt citations including deferral clauses, and practical `locationHint` formatting when clear (`Paragraph N`, `Turn N`, `Item N`, or `null` if unclear). |
| [`src/prompts/classify-requirements.ts`](../../src/prompts/classify-requirements.ts) | `CLASSIFICATION_PROMPT_VERSION`, `CLASSIFICATION_SYSTEM_INSTRUCTION`, `buildClassificationPromptParts` | Explicitly list blocking file upload validation/storage constraints (`accepted file formats`, `max file size`, `storage limits`) alongside an explicit **materiality filter** (downgrade only when missing details materially block implementation/QA, never for minor/optional defaults); reinforce preserving surgical role downgrades and avoiding paraphrased duplication between `ambiguityNotes` and `unresolvedDetail`. |
| [`src/prompts/analyze-missing-info.ts`](../../src/prompts/analyze-missing-info.ts) | `MISSING_INFO_PROMPT_VERSION`, `MISSING_INFO_SYSTEM_INSTRUCTION`, `buildMissingInfoPromptParts` | Add explicit **decision-separation rule** (never merge unrelated gaps from different requirements/capabilities like export formats + alert channel/threshold into one `missingDecision` or compound `cq`); check upload constraints explicitly alongside retention without merging them; audit end-to-end workflow ownership (`freelancer assignment`, `task creation/assignment`, `client review/sign-off`) against full source text. |
| [`src/lib/ai/classification-consistency.ts`](../../src/lib/ai/classification-consistency.ts) | `mergeAmbiguityNotes`, `buildReconciledSummary`, `resolveFinalAnalysisSummary` | (1) Improve semantic deduplication in `mergeAmbiguityNotes()` (expand synonym/filler normalization or add domain-aspect comparison so single-gap paraphrases collapse while multi-gap notes stay distinct). (2) Reconcile `resolveFinalAnalysisSummary()` whenever Stage C's final `missingDecisions` diverge from Stage B's provisional `missingDecisions` (or `downgradedRequirementTempKeys.length > 0`). |
| [`src/lib/ai/analyze-requirements.ts`](../../src/lib/ai/analyze-requirements.ts) | `analyzeRequirements` (around `resolveFinalAnalysisSummary` call, lines `711–721`) | Pass `stageBMissingDecisions: stageBOutput.missingDecisions` and `clarificationQuestions: deduplicatedMissingInfo.clarificationQuestions` (if surfaced in reconciled summary) into `resolveFinalAnalysisSummary()`. |
| [`src/lib/ai/missing-decisions.ts`](../../src/lib/ai/missing-decisions.ts) | `STOPWORDS`, `CANONICAL_SYNONYMS` (only if shared with `mergeAmbiguityNotes`), `areMissingDecisionsEquivalent` | Verify `hasDistinctFileGovernanceAspects` and expand canonical tokens carefully if needed (e.g., `transition`/`lifecycle` -> `status`, `size`/`quota`/`limit`/`format` separation from `retention`) without softening anti-over-merging guards. *(Keep cross-domain non-equivalence intact!)* |
| [`tests/unit/ai-prompts.test.ts`](../../tests/unit/ai-prompts.test.ts) | Existing version assertions + new 6D.1 prompt assertions | Update expected prompt versions (`v3` / `v6` / `v5`) and assert new prompt rules. |
| [`tests/unit/ai-analysis-service.test.ts`](../../tests/unit/ai-analysis-service.test.ts) | `Milestone 6D.1` regression suite | Add mocked end-to-end & helper regression tests covering all 11 required verification cases. |

---

## 3. Proposed Prompt Changes (Stages A, B, C)

### Stage A — `src/prompts/extract-requirements.ts` (`extract-requirements-v3`)
1. **Collaborator & Opening-Clause Grounding:** Clarify that opening/framing sentences describing real actor collaboration or access relationships (e.g., `"where our clients collaborate directly with assigned freelancers"`) must be extracted as `functional` requirements backed by verbatim evidence, whereas purely subjective design adjectives (`"clean"`, `"modern"`) are NOT standalone requirements.
2. **Scoped Atomic Splitting (Without Over-Splitting):**
   - Explicitly separate independently testable workflow steps (`freelancer task progress updates` vs `submitting work for client review`; `viewing/filtering attendance reports` vs `exporting reports`; `role-based access enforcement` vs unspecified `admin campus-wide settings`).
   - Keep cohesive single-entity CRUD (`cart add/update/remove`, `product create/edit/archive`, `student create/update/search`) and closely coupled account credential actions (`register/log in/manage profile`) unfragmented unless mixed clarity justifies splitting.
3. **Full-Sentence Evidence & Source Location Hints:**
   - Instruct that when a requirement sentence contains a qualifying, exception, or deferral clause (`"...before an order is confirmed, although we have not chosen an online payment provider yet"`), cite the **full verbatim sentence** so ambiguity context stays visible in evidence.
   - Populate `locationHint` with concise structural markers when unambiguously discernible (e.g., `"Item N"` for numbered lists, `"Paragraph N"` for paragraphs, `"Speaker N / Turn N"` for transcript lines); otherwise keep `null`—never invent line numbers.

### Stage B — `src/prompts/classify-requirements.ts` (`classify-requirements-v6`)
1. **Material Upload Constraints & Materiality Guardrail:**
   - Add file upload governance explicitly to `Unclear` triggers: file/asset upload capabilities missing concrete implementation constraints (**accepted file formats**, **maximum file size**, **per-project/workspace storage quotas**) when illustrative examples (`"such as design assets and project documents"`) leave validation allowlists and limits undefined.
   - Balance immediately with an explicit **Non-Trivial Materiality Filter**: do **not** downgrade a requirement simply because an optional styling, internal implementation detail, or secondary enhancement is omitted; downgrade to `unclear` only when an engineer or QA tester cannot implement core behavior, validation rules, authorization boundaries, or acceptance tests without guessing defaults.
2. **Concise Non-Redundant Ambiguity Notes:** Instruct Stage B to keep `unresolvedImplementationDetails[].unresolvedDetail` concise and aligned with `ambiguityNotes` without adding contradictory or padded variations when describing the same single gap.
3. **Preserve Adjustments 2 & 4:** Keep the surgical role-downgrade rule (only downgrade items relying on undefined roles like `Office staff`/`department coordinators`, keep core RBAC `confirmed`) and precise non-forcing `REQUIREMENT_CATEGORY_DEFINITIONS`.

### Stage C — `src/prompts/analyze-missing-info.ts` (`analyze-missing-info-v5`)
1. **One Unresolved Decision Per Distinct Policy Area (Anti-Over-Consolidation):**
   - Explicitly forbid merging unrelated gaps across distinct requirements or technical subsystems into a single omnibus `missingDecision` or compound multi-question `clarificationQuestion` (for example: **never** combine `report export file formats` with `low-attendance alert threshold/channel`, and **never** merge `file upload constraints [formats/size/limits]` with `post-completion file-retention duration`).
   - Still consolidate true duplicates/shared root causes (for example, `Office staff` and `Department coordinator` role definitions cleanly form one consolidated RBAC-inclusion `missingDecision`).
2. **Workflow Ownership & Collaboration Audit:**
   - Instruct Stage C to scan end-to-end actor handoffs in `<untrusted_source_material>` against `<extracted_requirements>`: where the brief references `"assigned freelancers"`, `"Tasks inside each project"`, `"assigned task progress"`, `"submit work for client review"`, or `"before final sign-off"` without specifying who assigns collaborators, who creates/assigns tasks, or what client review/sign-off acceptance actions apply, generate grounded `missingDecisions` and `clarificationQuestions` without fabricating requirements.
3. **Explicit Upload-Constraint Coverage:** Ensure Stage C evaluates upload validation/storage constraints independently when reviewing file-upload requirements or `<unresolved_implementation_details>`.

---

## 4. Proposed Prompt Version Increments

| Stage | Current Version (6D) | Proposed Version (6D.1) | Constant |
| --- | --- | --- | --- |
| Stage A Extraction | `extract-requirements-v2` | **`extract-requirements-v3`** | `EXTRACTION_PROMPT_VERSION` |
| Stage B Classification | `classify-requirements-v5` | **`classify-requirements-v6`** | `CLASSIFICATION_PROMPT_VERSION` |
| Stage C Missing Info | `analyze-missing-info-v4` | **`analyze-missing-info-v5`** | `MISSING_INFO_PROMPT_VERSION` |

---

## 5. Regression Test Cases & Expected Outcomes (Offline, Mocked)

All regression tests will use mocked `@google/genai` responses in [`tests/unit/ai-analysis-service.test.ts`](../../tests/unit/ai-analysis-service.test.ts) plus prompt/unit checks in [`tests/unit/ai-prompts.test.ts`](../../tests/unit/ai-prompts.test.ts), using `BRIEF_A_ECOMMERCE`, `BRIEF_B_COLLEGE`, and `BRIEF_C_FREELANCER`:

| Test Case | Target Defect / Requirement | Expected Outcome |
| --- | --- | --- |
| 1. `brief-c-freelancer` upload constraints flagged & separated | Defect 1 (`req-2`) | `req-2` flagged in `unresolvedImplementationDetails` (missing formats, max size, storage limits) → `unclear`; Stage C produces distinct `Upload Constraints` and `Post-Completion File Retention Policy` `missingDecisions` + 2 separate `clarificationQuestions`; neither merges in `deduplicateMissingDecisions()`. |
| 2. Optional/minor detail non-downgrade check | Defect 1 materiality guard | Requirement with concrete behavior + fields (`e.g., CSV invoice export` or `explicit project creation fields`) stays `confirmed` even if optional non-blocking implementation details are absent. |
| 3. `brief-c-freelancer` collaboration & atomic workflow coverage | Defect 2 (`Line 10`, `req-5`) | Direct client–freelancer collaboration (`"Founder: We need a clean project portal where our clients collaborate directly with assigned freelancers."`) extracted with exact verbatim excerpt; `req-5` split into task progress updates (`unclear`) vs work submission for client review (`confirmed` or appropriately scoped); unstated task creation/assignment ownership & client sign-off criteria surfaced in `missingDecisions`/`clarificationQuestions` without invented requirements. |
| 4. `brief-b-college` export vs notification separation | Defect 3 (`md-3`/`cq-3`) | `Attendance Report Export Formats` (`relatedRequirementTempKeys: ["req-4"]`) and `Attendance Alert Threshold and Channel` (`relatedRequirementTempKeys: ["req-6"]`) remain separate in `result.missingDecisions`, with separate `clarificationQuestions` targeting `req-4` and `req-6` via valid keys. |
| 5. `resolveFinalAnalysisSummary` Stage C reconciliation | Defect 4 (`finalAnalysisSummary`) | When Stage B has `0` normalization downgrades (`downgradedRequirementTempKeys: []`) and Stage B's provisional `missingDecisions` (e.g., `1` item) differ from Stage C's final `missingDecisions` (`3` items), `result.analysisSummary` reflects all `3` final missing decisions (does not echo Stage B's stale `"1 missing decision"` text). Preserves existing `Explicit CSV Portal` non-downgrade assertion when Stage B & C agree (`0` vs `0`). |
| 6. `mergeAmbiguityNotes` paraphrased restatement dedup | Defect 5 (`7/9` items) | Live Milestone 6D paraphrased pairs (`Brief A req-6` order statuses, `Brief B req-4` coordinator + export, `Brief B req-5` approval/window, `Brief B req-6` channel/threshold, `Brief C req-5` standard statuses, `Brief C req-6` revision boundaries) collapse to non-duplicate concise notes, while multi-part genuinely distinct details (distinct topic sets) remain preserved. |
| 7. `Brief B` surgical role downgrading & `req-4` split check | Defect 5 + Priority 2 | Core RBAC (`Admins, Faculty, Students`) stays `confirmed`; `Student Records` (`Office staff`) & `Report Export` (`department coordinators` / export formats) downgrade cleanly; report viewing vs export split keeps exact verbatim excerpt and valid `tempKey` refs. |
| 8. Prompt version & instruction assertions (`ai-prompts.test.ts`) | Prompt updates | Prompt constants match `extract-requirements-v3`, `classify-requirements-v6`, `analyze-missing-info-v5`; assertions check upload-constraint rule, materiality balance, anti-bundling Stage C rule, full-sentence deferral evidence, and workflow-ownership scan. |
| 9. Existing invariants preserved across all new tests | Constraints 1–9 | `importance.rationale` derived cleanly from `factorRationales` (independent of `ambiguityNotes`), weighted scores/bands match `40/25/25/10`, `approvalStatus === "pending"`, exact verbatim substrings (`Brief A req-5` full sentence with deferral clause), valid `tempKey`/ref integrity, and `missingDecisions` zero evidence. |

---

## 6. Risks of Unintended Changes & Unresolved Architectural Decisions

### Risks & Mitigations
1. **Over-Reconciling `finalAnalysisSummary` Into Template Prose vs Breaking Existing Tests:**
   - *Risk:* Always overriding `stageBAnalysisSummary` with `buildReconciledSummary()` could turn natural-language Stage B summaries into rigid template strings even when Stage B and Stage C agree (or break tests expecting Stage B prose when `0` Stage C changes occurred).
   - *Mitigation:* Only invoke `buildReconciledSummary()` when `downgradedRequirementTempKeys.length > 0` **OR** `stageBMissingDecisions` differs meaningfully from Stage C's final `missingDecisions` (count or semantic equivalence mismatch). When Stage B and Stage C agree (`e.g., 0 vs 0` or matching decisions), preserve `stageBAnalysisSummary`.
2. **Over-Splitting or Under-Splitting Single-Sentence Requirements:**
   - *Risk:* Stronger splitting wording could shatter cohesive CRUD (`Shopping Cart Management`, `Student Records Management`), or over-aggressive `locationHint` prompting could cause Gemini to fabricate paragraph/line numbers not strictly present.
   - *Mitigation:* Keep explicit negative examples (`cohesive single-entity CRUD stays together`) and explicitly instruct `null` for `locationHint` unless structural markers (`Item N`, `Turn N`, `Paragraph N`) are clear.
3. **Aggressive `mergeAmbiguityNotes()` Deduplication Dropping Distinct Aspects:**
   - *Risk:* Lowering token-overlap threshold too aggressively might collapse two genuinely separate unresolved details linked to one requirement (e.g., `"Allowed file formats"` vs `"Maximum file size"` or `"Notification channel"` vs `"Approval authority"`).
   - *Mitigation:* Add synonym normalization for boilerplate/transition terms (`transition`/`lifecycle` -> `status`, `window`/`limit` -> careful aspect buckets) and stopword filtering for filler prose (`actual`, `allowed`, `list`, `referred`, `material`, `source`, `explicit`), while keeping a **domain-aspect mismatch guard** so items touching different decision concepts (`format` vs `coordinator`, `channel` vs `approval`, `size` vs `format`) are never merged!
4. **Prompt Bloat Diluting Existing Stage B/C Signals:**
   - *Risk:* Adding new rules can push earlier Milestone 6B/6D rules down in salience (as happened slightly with upload limits between 6C and 6D).
   - *Mitigation:* Keep new prompt additions terse, deduplicated, and placed directly alongside existing bullet checklists rather than stacking long paragraphs.

### Unresolved Architectural Decisions (For Review Before Implementation)
1. **Summary Reconciliation Style (`Defect 4`):**
   - *Option A (Deterministic `buildReconciledSummary()` on Stage B/C `missingDecisions` divergence — Recommended):* Guarantees 100% numeric & title consistency across `confirmedRequirements`, `unclearRequirements`, `missingDecisions`, and `clarificationQuestions` with zero extra API calls, using structured summary formatting (`Confirmed requirements (N): ...; Requirements needing clarification (M): ...; Missing decisions (K): ...`).
   - *Option B (Use `stageCAnalysisSummary` when `downgradedRequirementTempKeys.length === 0`):* Retains natural prose when Stage C adds missing decisions (`Brief C line 3669` reads cleanly!), **but** risks contradicting Stage B requirement classifications if Stage C summarizes requirements loosely or omits a confirmed item.
   - **Recommendation:** Adopt **Option A** (trigger `buildReconciledSummary()` whenever `downgradedRequirementTempKeys.length > 0` OR Stage B vs Stage C `missingDecisions` diverge in count or semantic equivalence).
2. **Enforcing Stage C Anti-Bundling (`Defect 3`):**
   - Prompt-level separation rules in `analyze-missing-info-v5` are clearly required. Adding a hard deterministic error when a single `missingDecision` references `> 1` requirement is **not recommended** because shared root-cause decisions like `Office staff and Department coordinators` (`Brief B md-1` referencing `["req-2", "req-4"]`) legitimately span two requirements. Prompt calibration + unit regression tests remain the clean architectural fit.

---

## 7. Staged Implementation Order (Post-Approval)

1. **Stage 1 — Deterministic Pipeline Logic (`classification-consistency.ts`, `missing-decisions.ts`, `analyze-requirements.ts`):**
   - Refine `mergeAmbiguityNotes()` deduplication for paraphrased single-gap restatements while guarding multi-aspect details.
   - Update `resolveFinalAnalysisSummary()` (and its call in `analyzeRequirements()`) to reconcile whenever `downgradedRequirementTempKeys.length > 0` or Stage B vs Stage C `missingDecisions` diverge.
2. **Stage 2 — Prompt Updates (`extract-requirements.ts` → `v3`, `classify-requirements.ts` → `v6`, `analyze-missing-info.ts` → `v5`):**
   - Apply Stage A extraction/atomicity/evidence/locationHint refinements.
   - Apply Stage B upload-constraint & materiality-balance refinements.
   - Apply Stage C anti-bundling & workflow-ownership audit refinements.
3. **Stage 3 — Offline Regression Tests (`tests/unit/ai-prompts.test.ts`, `tests/unit/ai-analysis-service.test.ts`):**
   - Update prompt version assertions and add all 9 regression scenarios above using mocked Gemini responses over `BRIEF_A_ECOMMERCE`, `BRIEF_B_COLLEGE`, and `BRIEF_C_FREELANCER`.
4. **Stage 4 — Full Offline Verification Gate (No Live Gemini Calls Yet):**
   - Run `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build` cleanly; report results and await explicit authorization before any Milestone 6D.1 live evaluation run (`9` requests with `--out=docs/ai-evaluation/milestone-6d1-full-pipeline-results.json`).

---

## 8. Files That Must NOT Be Modified

- **Backend-Owned Shared Contracts & Validation:** `src/types/*`, `src/lib/validation/*`
- **Services, API Routes & Auth/Helpers:** `src/services/*` (including `src/services/requirement.service.ts`), `src/lib/api/*`, `src/app/api/*`, `src/lib/domain-guards.ts`
- **Database & Migrations:** `supabase/*`
- **Deterministic Scoring & Grounding Core:** `src/lib/scoring/importance.ts` (weights `40/25/25/10`, bands, rounding), `src/lib/gemini/grounding.ts` (keep existing fail-closed grounding & ref invariants unchanged)
- **Evaluation Fixtures, Runners & Historical Reports:** `tests/fixtures/ai-evaluation/*`, `scripts/*`, `docs/ai-evaluation/milestone-6a-*` through `milestone-6d-*`

---

## 9. Explicit Acceptance Criteria for Next Live Evaluation (Milestone 6D.1)

Running `node scripts/run-full-pipeline-eval.mjs --out=docs/ai-evaluation/milestone-6d1-full-pipeline-results.json` (`9` live Gemini calls, `0` retries) must achieve:

1. **Structural & Deterministic Invariants (`100%`):** `3/3` briefs pass schema, grounding (`100%` exact verbatim excerpts), metadata attribution, `approvalStatus === "pending"`, valid tempKeys & cross-references (`0` orphaned clarifications, `0` fabricated `missingDecisions` evidence), deterministic weighted scores/bands, and factor-derived `importance.rationale` with `0` `ambiguityNotes` leakage.
2. **Freelancer Upload Constraints (`brief-c-freelancer` `req-2`):** Flagged as `unclear` due to unspecified formats, max file size, and storage limits; captured as a `missingDecision` + `clarificationQuestion` **separate** from `Post-Completion File Retention Policy`.
3. **Freelancer Workflow & Collaboration (`brief-c-freelancer`):** Direct client–freelancer collaboration (`Line 10`) extracted with verbatim evidence; task progress statuses and deliverable submission (`Line 15`) cleanly split; unstated task creation/assignment and client review/sign-off ownership decisions surfaced without inventing features.
4. **College Role Consistency & Decision Separation (`brief-b-college`):** Only role-affected items (`req-2` Office staff, `req-4` Department coordinators + export) downgraded while core RBAC (`req-1`) remains `confirmed`; report export formats (`req-4`) and alert threshold/channel (`req-6`) kept as **separate** `missingDecisions` and separate targeted `clarificationQuestions`.
5. **Summary Consistency & Residual Quality:** Every brief's `finalAnalysisSummary` matches final requirements and final Stage C `missingDecisions` (`0` stale Stage B counts); `Brief A req-5` cites full sentence including deferral clause; `ambiguityNotes` on unclear items contain zero near-duplicate two-sentence restatements; `Brief B req-4` viewing vs exporting cleanly split where supported without artificial over-splitting.

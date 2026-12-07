# Milestone 6D.2 — Regression Root-Cause Analysis and Remediation Plan

**Target Baseline & Audits:**
- Milestone 6D.1 Audit & Live JSON: [`docs/ai-evaluation/milestone-6d1-semantic-audit.md`](./milestone-6d1-semantic-audit.md), [`docs/ai-evaluation/milestone-6d1-full-pipeline-results.json`](./milestone-6d1-full-pipeline-results.json) (`gemini-3.5-flash-lite`, `extract-requirements-v3` + `classify-requirements-v6` + `analyze-missing-info-v5`)
- Milestone 6D Audit & Live JSON: [`docs/ai-evaluation/milestone-6d-semantic-audit.md`](./milestone-6d-semantic-audit.md), [`docs/ai-evaluation/milestone-6d-full-pipeline-results.json`](./milestone-6d-full-pipeline-results.json) (`v2/v5/v4`)
- Milestone 6C Audit & Live JSON: [`docs/ai-evaluation/milestone-6c-semantic-audit.md`](./milestone-6c-semantic-audit.md), [`docs/ai-evaluation/milestone-6c-full-pipeline-results.json`](./milestone-6c-full-pipeline-results.json) (`v1/v4/v3`)

**Status:** Proposed Investigation & Plan Only (awaiting review and approval — zero code, prompt, test, fixture, or backend modifications made; zero live Gemini calls run).

---

## 1. Cross-Version Milestone Comparison (6C vs 6D vs 6D.1)

| Dimension | Milestone 6C (`v1/v4/v3`) | Milestone 6D (`v2/v5/v4`) | Milestone 6D.1 (`v3/v6/v5`) |
| --- | --- | --- | --- |
| **Total Reqs (Confirmed / Unclear)** | 19 (`10` / `9`) — A:7 (4/3), B:6 (3/3), C:6 (3/3) | **20 (`11` / `9`)** — A:8 (5/3), B:6 (2/4), C:6 (4/2) | **19 (`10` / `9`)** — A:7 (5/2), B:6 (2/4), C:6 (3/3) |
| **Missing Decisions / Clarifications** | `7` MDs / `10` CQs (`3` orphans in Brief C) | `9` MDs / `9` CQs (`0` orphans; B `md-3` bundled) | **`10` MDs / `10` CQs (`0` orphans; B clean, A lost status MD)** |
| **Brief A Order History (`statuses`)** | `req-4`: Stage A `confirmed` → Stage B **`unclear`** (`md-2`, `cq-2`) | `req-6`: Stage A `confirmed` → Stage B **`unclear`** (`md-2`, `cq-2`) | **`req-5`: Stage A `confirmed` → Stage B `confirmed` (`0` MDs/CQs — Regressed)** |
| **Brief A Browse & Search** | `req-2`: Bundled (`1` req) | **`req-2` + `req-3`: Split (`2` reqs — Fixed)** | **`req-2`: Re-bundled (`1` req — Regressed)** |
| **Brief A Payment Deferral Excerpt** | Full sentence cited (`req-6`, `line 492`) | Truncated before `", although..."` (`req-5`, `line 1519`) | **Full sentence cited (`req-4`, `line 1048` — Fixed)** |
| **Brief B Unmapped Roles (`Office staff`, `dept coords`)** | Omitted (`req-2` confirmed; `req-4` format only) | **Fixed surgically:** `req-2`/`req-4` `unclear`; `req-1` RBAC `confirmed` | **Preserved cleanly** + Stage C `md-1` (`["req-1","req-2","req-4"]`) |
| **Brief B Export Formats vs Alert Config** | Separate (`md-1` alerts, `md-3` exports) | **Regressed:** Merged into `md-3` & compound `cq-3` (`req-4` only) | **Fixed:** Separate `md-2`/`cq-2` (`req-4`) & `md-4`/`cq-4` (`req-6`) |
| **Brief B Atomicity (`req-1` RBAC/settings; `req-4` view/export)** | Both bundled | Both bundled | Both still bundled |
| **Brief C `req-2` Upload Constraints** | Stage B **`unclear`** (Stage C missed MD; `cq-1` orphaned) | **Regressed:** Stage B **`confirmed`**, `0` MDs/CQs | **Fixed:** Stage B `unclear`; Stage C `md-1`/`cq-1` separate from `md-2` retention |
| **Brief C Line 10 Collaboration & Workflow Ownership** | Line 10 omitted; `0` ownership MDs; `req-5` bundled | Line 10 omitted; `0` ownership MDs; `req-5` bundled | **Still omitted (`stageC` summary noted ownership gaps at `line 3512` yet emitted `0` MDs/CQs; `req-5` bundled)** |
| **`finalAnalysisSummary` Consistency** | Matched canonical decisions (`1` MD in C) | **Regressed:** Brief C echoed stale Stage B (`"a missing decision"`) | **Fixed (`3/3`):** Reconciles canonical reqs, MDs, & CQs |
| **`importance.rationale` / `ambiguityNotes` / `locationHint`** | `rationale` broken; `9/9` dup notes; `6/19` hints | `20/20` clean rationale; `7/9` dup notes; `6/20` hints | **`19/19` clean rationale; `8/9` (`88.9%`) clean notes; `19/19` (`100%`) hints** |

---

## 2. Root-Cause Analysis by Defect & Cross-Version Attribution

### Priority 1 — E-Commerce Order-Status Regression (`brief-a-ecommerce`, `req-5`) [High]

- **Affected Item & Excerpt:** `brief-a-ecommerce` (`Northstar Goods Online Store`), `req-5` (`REQ-004`: `Order History and Status Tracking`; `req-4` in 6C, `req-6` in 6D).
  - **Verbatim Source (`brief-a-ecommerce.ts`, Paragraph 5):** `"Logged-in customers need an order history page showing their past orders and current order statuses."`
  - **Verification:** Nowhere in the `989`-character source email (`Paragraphs 1–7`) are allowed order status values (`Pending`, `Paid`, `Processing`, `Shipped`, `Delivered`, `Cancelled`, `Refunded`) or post-payment lifecycle transitions defined.

- **Exact Stage A & Stage B Comparison Across Runs:**
  - **Stage A (`6C` / `6D` / `6D.1`) was NOT responsible:** Across all three runs, Stage A extracted the exact same sentence into `confirmedRequirements` with identical description (`"Logged-in customers need an order history page showing their past orders and current order statuses."`), `ambiguityNotes: null`, and identical verbatim evidence (`req-4` in 6C `lines 410–438`; `req-6` in 6D `lines 490–517`; `req-5` in 6D.1 `lines 435–462`).
  - **Stage B (`classify-requirements-v6`) WAS responsible:**
    - In **6C (`v4`)** and **6D (`v5`)**, Stage B flagged this item in `unresolvedImplementationDetails` (`6D line 868`: `"Order statuses and exact lifecycle states are undefined."` — *"An engineer cannot implement order history status indicators or state transition logic without knowing the actual list of allowed order statuses."*) and downgraded it `confirmed -> unclear`, emitting `md-2`/`cq-2`.
    - In **6D.1 (`v6`)**, Stage B left `req-5` in `confirmedRequirements` (`transition: "confirmed -> confirmed"`, `lines 252–270`, `658–685`), with `unresolvedImplementationDetails` (`lines 121–132`) containing only `req-4` (payment provider) and `req-7` (shipping rules/regions). Even `req-5.factorRationales.dependencyImpact` (`line 672`) brushed past status definitions as `"Depends on successful order placement and status updates."`

- **Exact Prompt Change Causing the Regression:**
  - `classify-requirements-v6` inserted the **`NON-TRIVIAL MATERIALITY FILTER`** twice (System Instruction `line 105` + User Prompt `line 209`): *"Downgrade a requirement to 'unclear' only when missing information materially blocks engineers or QA testers from implementing core behavior... Do NOT over-downgrade an explicit, sufficiently testable requirement simply because an optional styling preference, minor UI flourish, or internal implementation detail is omitted."*
  - Because `req-5` (`"showing their past orders and current order statuses"`) uses read/display wording rather than an undefined qualifier like `'standard statuses'`, Gemini Stage B over-applied the materiality filter—treating the missing order status enum/lifecycle states on an order-history view as a non-blocking downstream/internal detail.
  - Stage C (`analyze-missing-info-v5`) did not recover the decision independently because `req-5` arrived marked `[confirmed]` with `0` entries in `<unresolved_implementation_details>`, and `analyze-missing-info-v5` Rule 2 only explicitly instructed auditing `[confirmed]` items for upload constraints/policies, not unenumerated status/state lists.

- **Can Deterministic Code Prevent This Without Brittle Heuristics?**
  - **No (`Decision against keyword heuristics`):** Hardcoding deterministic rules such as `if text contains "status" and not known enum list -> downgrade` would be brittle across valid specs: e.g., `Brief B Item 2` (`"enrollment status"`, a field name in Student Record CRUD) vs `Brief B Item 3` (`"(present, absent, or late)"`, explicitly enumerated) vs `Brief A Paragraph 5` (`"current order statuses"`, missing lifecycle enum). Semantic classification of missing domain enums vs explicit attribute names belongs in calibrated Stage B + Stage C prompts, not regex rules.

---

### Priority 2 — Freelancer Workflow Omissions & Stage C Self-Omission (`brief-c-freelancer`) [High]

- **Affected Items & Excerpts (`brief-c-freelancer.ts`):**
  - `Paragraph 1` (Line 10, **0 requirements extracted**): `"Founder: We need a clean project portal where our clients collaborate directly with assigned freelancers."`
  - `Paragraph 5` (`req-4` Task Management and Deadlines, `lines 3135–3162`): `"Founder: Tasks inside each project must support explicit deadlines and display upcoming or overdue due dates."`
  - `Paragraph 6` (`req-5` Task Progress Updates and Submission, `lines 3164–3191`): `"Founder: Freelancers must be able to update their assigned task progress across standard statuses and submit work for client review."`
  - `Paragraph 7` (`req-6` Deliverable Revision Cycle, `lines 3193–3220`): `"Founder: For revisions, clients should get a fair revision cycle on deliverables before final sign-off, though what counts as a normal revision versus out-of-scope rework still feels fuzzy."`

- **Root Cause 2A — Why Stage A (`v3`) Still Skipped Line 10 (`Paragraph 1`):**
  - Stage A (`extract-requirements-v3`) numbered Paragraphs 2–7 as `"Paragraph 2"`–`"Paragraph 7"` (`lines 3070–3215`), proving Gemini parsed `Paragraph 1` as Paragraph 1 and intentionally omitted it!
  - Why? Two compounding prompt signals in `extract-requirements-v3`:
    1. `REQUIREMENT_CATEGORY_DEFINITIONS` (`src/prompts/classify-requirements.ts#L15`, embedded inside `EXTRACTION_SYSTEM_INSTRUCTION`) highlights `"clean portal"` inside `"Do NOT classify vague aesthetic adjectives (e.g., 'clean portal', 'modern look', 'nice UI') as ux requirements"`. Seeing `"We need a clean project portal..."` in Line 10 triggers suppression of the entire sentence instead of just dropping `"clean"`.
    2. Stage A interprets an opening thesis sentence (`"clients collaborate directly with assigned freelancers"`) as already realized by later file/discussion/task/review bullets rather than an explicit scoped-access capability (`clients and their assigned freelancers collaborate directly inside projects`).

- **Root Cause 2B — Why Stage C Mentioned Assignment Ownership in Prose (`line 3512`) Yet Emitted Zero `missingDecisions` / `clarificationQuestions` (`lines 3513–3592`):**
  - Look at `AI_MISSING_INFO_STAGE_JSON_SCHEMA` in [`src/lib/ai/analyze-requirements.ts`](../../src/lib/ai/analyze-requirements.ts#L314-L327):
    - Unlike Stage B (`createClassificationStageJsonSchema` which uses `propertyOrdering` to place `unresolvedImplementationDetails` first and `analysisSummary` **last**), `AI_MISSING_INFO_STAGE_JSON_SCHEMA` declares `properties` with **`analysisSummary` FIRST** and has **no `propertyOrdering`**.
    - Consequently, Gemini generated `stageCRawOutput.analysisSummary` (`line 3512`) first—echoing `"Additionally, workflow ownership gaps regarding who assigns freelancers to projects and tasks need clarification."`—and then populated `missingDecisions` (`md-1..md-4`) solely from `<unresolved_implementation_details>` (`req-2`, `req-5`, `req-6`) plus explicit file retention (`md-2`), stopping without emitting the ownership decision (`md-5`) or client review/sign-off decision (`md-6`)!
    - Adding `req-0`/`req-1` (`Client-Freelancer Collaboration` from Paragraph 1) also gives Stage C an explicit requirement `tempKey` to link `"who assigns freelancers"` cleanly alongside task (`req-4`/`req-5`) and revision/sign-off (`req-6`).

- **Strict Capability vs Missing Ownership vs Unsupported Assumption Boundary (Priority 2):**

| Source Clue | Explicitly Requested Capability (`requirements`) | Missing Ownership / Policy Decision (`missingDecisions` & `clarificationQuestions`) | Unsupported Assumption (**NEVER Extract**) |
| --- | --- | --- | --- |
| `"clients collaborate directly with assigned freelancers"` (`Paragraph 1`) | **Extract (`confirmed`):** Direct project workspace collaboration between clients and assigned freelancers (ignore `"clean"` aesthetic adjective). | Who assigns freelancers to a project, whether clients can assign/invite freelancers or only admins/founders do, and collaborator visibility rules. | Assumed `"Founder admin dashboard"` for assigning staff, or real-time 1:1 DM chat. |
| `"Tasks inside each project..."` / `"assigned task progress"` (`Paragraphs 5–6`) | **Extract:** Task deadlines + upcoming/overdue display (`confirmed`); Task progress status updates (`unclear` due to `'standard statuses'`); Deliverable submission for client review (`confirmed`). | Who creates, edits, and assigns tasks inside each project (founder, client, or freelancer). | Assumed Kanban board, subtasks, or self-assignment permissions. |
| `"submit work for client review"` / `"before final sign-off"` (`Paragraphs 6–7`) | **Extract:** Deliverable submission for client review (`Paragraph 6`); Deliverable revision cycle (`unclear` due to fuzzy `'fair revision cycle'` / rework boundary in `Paragraph 7`). | What concrete client review actions/permissions apply (approve, request changes, final sign-off trigger/state). | Assumed multi-stage approval chain, automatic invoicing on sign-off, or e-signature integration. |

---

### Priority 3 — Requirement Atomicity Regression & Scoping Criteria

- **Case-by-Case Engineering Assessment (No Mechanical Splitting):**

| Case & Source | Current 6D.1 Behavior | Milestone Trend | Verdict: Split or Keep Cohesive? | Root Cause & Engineering Rationale |
| --- | --- | --- | --- | --- |
| **1. Brief A `req-2` (`Product Browsing and Keyword Search`)** — *"browse products by category and search the catalog by product name or keyword"* | Bundled as `req-2` (`confirmed`) | Split in **6D**, Re-bundled in **6D.1** (**Regressed**) | **SPLIT (`2` atomic requirements)** | **Independently implementable:** Category tree navigation/filtering (`category` taxonomy routes/filters) vs keyword catalog search (text query/indexing/matching) have distinct APIs, UI controls, and acceptance tests. **Root cause:** `extract-requirements-v3` bloated Rule 1 (`108` words) by inserting a second `"keep unified"` clause (`credential/profile actions`) before the `"while splitting..."` clause, weakening split salience vs `v2`. |
| **2. Brief B `req-1` (`RBAC + campus-wide settings + student view`)** — *"enforce role-based permissions across Admins, Faculty, and Students. Admins manage campus-wide settings, faculty can access only the course sections assigned to them, and students can view only their own profile and attendance."* | Bundled as `req-1` (`confirmed`) | Unsplit across **6C, 6D, 6D.1** | **PARTIAL SPLIT (`2` items, keep RBAC matrix cohesive)** | Keep Admins/Faculty/Students role boundaries (faculty assigned course-section scoping, student own-record scoping) **unified inside Core RBAC (`confirmed`)** rather than splitting mechanically. Isolate ONLY **`Admin Campus-Wide Settings Management`** (`unclear` if left undefined) because configuring campus-wide settings is a distinct admin module whose configurable entities/options are unstated. |
| **3. Brief B `req-4` (`Attendance Reports Generation and Export`)** — *"Faculty and department coordinators must be able to view and export attendance percentage reports filtered by course section, date range, or student."* | Bundled as `req-4` (`unclear`) | Unsplit across **6C, 6D, 6D.1** | **SPLIT (`2` requirements)** | **Independently implementable + mixed clarity:** Report viewing/filtering (`view attendance percentage reports filtered by course section, date range, or student`) is an in-app query view (`unclear` only due to `department coordinators` unmapped role scope), whereas file export adds file generation/formats (`CSV`, `PDF`, `Excel`). Splitting keeps query/UI rendering clear separately from serialization formats. |
| **4. Brief C `req-5` (`Task Progress Updates and Submission`)** — *"Freelancers must be able to update their assigned task progress across standard statuses and submit work for client review."* | Bundled as `req-5` (`unclear`) | Unsplit across **6C, 6D, 6D.1** | **SPLIT (`2` requirements)** | **Independently implementable + mixed clarity:** Updating task statuses (`unclear` due to undefined `'standard statuses'`) is distinct from deliverable submission for client review (`confirmed` handoff trigger, linked in Stage C to sign-off ownership questions). |
| **Cohesive Single-Entity CRUD Baseline (`Brief A req-1, req-3, req-6`; `Brief B req-2, req-3`; `Brief C req-1`)** | Unified | Preserved cleanly | **KEEP COHESIVE** | Cart add/update/remove (`req-3`), Admin product create/edit/archive (`req-6`), Student create/update/search (`req-2`), Faculty login/open/mark attendance (`req-3`), and Auth/profile login (`req-1`) must NOT be mechanically fragmented. |

---

### Priority 4 — Structural & Deterministic vs Prompt Responsibility Summary

1. **Pure Deterministic Schema Ordering Opportunity (`analyze-requirements.ts`):** Adding `propertyOrdering: ["missingDecisions", "clarificationQuestions", "analysisSummary"]` to `AI_MISSING_INFO_STAGE_JSON_SCHEMA` is completely non-brittle (no heuristics, no Zod schema change), aligning Stage C with Stage B's proven item-before-summary ordering (`AI_CLASSIFICATION_STAGE_JSON_SCHEMA`) so Stage C emits structured `missingDecisions` and `clarificationQuestions` before writing prose summaries.
2. **Where Deterministic Code MUST NOT Intervene:** Order-status classification (`Order History and Status Tracking`) and semantic atomicity splitting remain prompt/LLM responsibilities; deterministic keyword rules (`"status"`, `"browse"`, `"search"`, `"export"`) are brittle and cause false positives on valid phrases like `"enrollment status"` or `"student record create/update/search"`.
3. **Why Prompt Regressions Occurred:** Comparing `6C → 6D → 6D.1` shows an instruction-interference pattern: whenever a prompt adds a broad negative guardrail (`"Do NOT over-downgrade..."` in `classify-requirements-v6`, `"keep closely coupled... unified"` in `extract-requirements-v3`, `"clean portal"` in `REQUIREMENT_CATEGORY_DEFINITIONS`) near competing positive triggers without an explicit scope boundary example (`current order statuses` ≠ styling polish; `"clean"` adjective ≠ skip collaboration verb; single-sentence `browse by category and search` still splits), `gemini-3.5-flash-lite` over-generalizes the guardrail.

---

## 3. Exact Proposed Files and Functions to Change

| File | Symbol / Function | Planned Change |
| --- | --- | --- |
| [`src/prompts/extract-requirements.ts`](../../src/prompts/extract-requirements.ts) | `EXTRACTION_PROMPT_VERSION`, `EXTRACTION_SYSTEM_INSTRUCTION` | Break dense Rule 1 into clean short sub-bullets: keep single-entity CRUD unified while explicitly splitting `Browse vs Search`, `Report View/Filter vs Export`, `RBAC Enforcement vs Admin Campus-Wide Settings`, and `Task Progress Status Updates vs Deliverable Submission`; tighten Rule 4 so opening thesis sentences describing functional actor access/collaboration (`clients collaborate directly with assigned freelancers`) MUST be extracted with verbatim evidence (stripping only adjectives like `"clean"`), while keeping unstated assignment/sign-off ownership out of requirements. |
| [`src/prompts/classify-requirements.ts`](../../src/prompts/classify-requirements.ts) | `CLASSIFICATION_PROMPT_VERSION`, `CLASSIFICATION_SYSTEM_INSTRUCTION`, `REQUIREMENT_CATEGORY_DEFINITIONS`, `buildClassificationPromptParts` | (1) Narrow `REQUIREMENT_CATEGORY_DEFINITIONS` `- "ux"` note so it forbids *standalone* `ux` requirements for `"clean portal"`, without implying the sentence's functional collaboration must be ignored. (2) Clarify inside `NON-TRIVIAL MATERIALITY FILTER` + `Unclear` triggers that **missing status lists/enums/lifecycle states (even on display/tracking views like `"current order statuses"` or `"standard statuses"` unless explicitly enumerated in source text like `"present, absent, or late"`) and undefined `"campus-wide settings"` are material blockers (`unclear`), never minor internal/UI details**. Preserve explicit materiality carve-outs, upload constraints, and surgical role boundaries. |
| [`src/prompts/analyze-missing-info.ts`](../../src/prompts/analyze-missing-info.ts) | `MISSING_INFO_PROMPT_VERSION`, `MISSING_INFO_SYSTEM_INSTRUCTION`, `buildMissingInfoPromptParts` | (1) Extend Rule 2 independent scan to catch unenumerated status/lifecycle state values (e.g., order statuses) alongside upload constraints and workflow ownership even if an adjacent requirement is `[confirmed]`. (2) Require Rule 2 + Rule 3 to **emit structured `missingDecisions` and linked `clarificationQuestions` FIRST** for concrete workflow-ownership gaps (`who assigns freelancers to projects`, `who creates/assigns tasks`, `client review/sign-off acceptance actions`), and forbid mentioning any gap in `analysisSummary` without an emitted `missingDecision`. (3) Keep Stage C Decision 2 anti-bundling and shared root-cause consolidation intact. |
| [`src/lib/ai/analyze-requirements.ts`](../../src/lib/ai/analyze-requirements.ts) | `AI_MISSING_INFO_STAGE_JSON_SCHEMA` | Add `propertyOrdering: ["missingDecisions", "clarificationQuestions", "analysisSummary"]` so Stage C emits all structured `missingDecisions` and `clarificationQuestions` before writing `analysisSummary` (mirroring `AI_CLASSIFICATION_STAGE_JSON_SCHEMA`). Update its doc comment concisely. |
| [`tests/unit/ai-prompts.test.ts`](../../tests/unit/ai-prompts.test.ts) | Prompt version assertions + 6D.2 assertions | Update expected prompt versions (`extract-requirements-v4`, `classify-requirements-v7`, `analyze-missing-info-v6`) and assert the sharpened order-status, materiality-boundary, collaboration extraction, and Stage C structured-before-summary rules. |
| [`tests/unit/ai-analysis-service.test.ts`](../../tests/unit/ai-analysis-service.test.ts) | Stage C schema test + `Milestone 6D.2` regression suite | Assert `AI_MISSING_INFO_STAGE_JSON_SCHEMA.propertyOrdering` ends with `"analysisSummary"`, and add mocked end-to-end tests covering all Milestone 6D.2 targets below. |

*Note: `src/lib/ai/classification-consistency.ts` and `src/lib/ai/missing-decisions.ts` already verified cleanly in Milestone 6D.1 (`3/3` reconciled `finalAnalysisSummary`, `8/9` clean `ambiguityNotes`, `10/10` separate MDs) and require zero changes in Milestone 6D.2.*

---

## 4. Proposed Prompt Version Increments

| Stage | Current Version (6D.1) | Proposed Version (6D.2) | Constant |
| --- | --- | --- | --- |
| Stage A Extraction | `extract-requirements-v3` | **`extract-requirements-v4`** | `EXTRACTION_PROMPT_VERSION` |
| Stage B Classification | `classify-requirements-v6` | **`classify-requirements-v7`** | `CLASSIFICATION_PROMPT_VERSION` |
| Stage C Missing Info | `analyze-missing-info-v5` | **`analyze-missing-info-v6`** | `MISSING_INFO_PROMPT_VERSION` |

---

## 5. Offline Regression Tests (`tests/unit/*`, Mocked)

1. **`AI_MISSING_INFO_STAGE_JSON_SCHEMA` Structural Ordering:** Verify `AI_MISSING_INFO_STAGE_JSON_SCHEMA.propertyOrdering` equals `["missingDecisions", "clarificationQuestions", "analysisSummary"]` with zero changes to `aiMissingInfoStageOutputSchema` fields or strictness.
2. **E-Commerce Order-Status & Browse/Search Non-Regression (`BRIEF_A_ECOMMERCE`):**
   - `req-2` (`Browse Products by Category`) and `req-3` (`Search Catalog by Product Name or Keyword`) cleanly split with identical valid verbatim evidence (`"On the storefront, shoppers need to browse products by category..."`).
   - `Order History and Status Tracking` (`unclear` due to undefined order status list/lifecycle states) emits `md` + `cq` alongside payment (`req-5`, full deferral sentence excerpt) and delivery (`req-8`), while cohesive cart (`req-4`), customer login (`req-1`), and admin catalog CRUD (`req-7`) remain `confirmed`.
3. **Materiality Filter Contrast Check:** Verify explicit enumerated states (`Faculty Daily Attendance Entry`: `(present, absent, or late)`) remain `confirmed`, whereas unenumerated status references (`"current order statuses"`, `"standard statuses"`) downgrade cleanly via Stage B normalization or Stage B classification.
4. **Freelancer Collaboration, Ownership Emission, & Atomic Workflow Split (`BRIEF_C_FREELANCER`):**
   - Direct client–freelancer collaboration (`Paragraph 1` exact verbatim excerpt `"Founder: We need a clean project portal where our clients collaborate directly with assigned freelancers."`) extracted as `confirmed` `functional` requirement (`0` fabrication of unstated chat/admin features).
   - Task progress updates (`unclear` due to `'standard statuses'`) split from deliverable submission (`confirmed`).
   - Upload constraints (`md-1`/`cq-1` on `req-2`) stay separate from file retention (`md-2`/`cq-2` on `req-2`), while emitted workflow-ownership decisions cover `freelancer assignment`, `task creation/assignment`, and `client deliverable review/sign-off` with valid requirement/missing-decision keys and reflected in `result.analysisSummary`.
5. **College Cohesive RBAC vs Settings Isolation & Report Split (`BRIEF_B_COLLEGE`):**
   - Core RBAC (`Admins, Faculty assigned sections, Students own profile/attendance`) remains `confirmed`, while isolated `"campus-wide settings"` (`unclear`) and split `Report Viewing/Filtering` vs `Report Export` preserve valid verbatim excerpts, surgical role boundaries (`Office staff`, `department coordinators`), and separate `md`/`cq` targeting for export formats vs low-attendance alerts.
6. **Prompt Contract & Version Assertions (`ai-prompts.test.ts`):** Verify `extract-requirements-v4`, `classify-requirements-v7`, `analyze-missing-info-v6` and presence of narrowed `REQUIREMENT_CATEGORY_DEFINITIONS`, status-enum non-optional rule, and Stage C structured-before-summary instructions.

---

## 6. Risks of Changing Existing Behavior

1. **Over-Downgrading Requirements Mentioning `"Status"` or CRUD Attributes:**
   - *Risk:* Tightening status-list rules in `classify-requirements-v7` might cause Gemini to downgrade explicit status workflows like `Faculty Daily Attendance Entry` (`"(present, absent, or late)"`) or simple metadata fields (`"enrollment status"` in `Student Records`).
   - *Mitigation:* Include an explicit contrast right inside the rule: keep `"confirmed"` when status values are explicitly enumerated in the source (`e.g., present, absent, late`) or when referencing a stored profile attribute in record CRUD (`e.g., enrollment status field`); mark `"unclear"` only when a capability displays, tracks, filters, or transitions domain/workflow statuses without defining the allowed status values.
2. **Prompt Instruction Dilution Between Stage A Splitting & CRUD Cohesion:**
   - *Risk:* Stronger splitting instructions for `Browse vs Search`, `View vs Export`, `RBAC vs Campus-Wide Settings`, and `Progress vs Submission` might cause Stage A to fragment `Shopping Cart` (`add`/`update`/`remove`) or `Admin Product Management` (`create`/`edit`/`archive`).
   - *Mitigation:* Replace the single 108-word Rule 1 block with two short scannable lines—one short **Keep Cohesive** list (single-entity CRUD & login/profile) and one short **Always Split** list (exact 4 split pairs), preserving `extract-requirements-v2`'s clarity that cleanly split Browse vs Search.
3. **Fabricating Unrequested Assign/Approval Features When Extracting Line 10 Collaboration:**
   - *Risk:* Pushing Stage A harder on Paragraph 1 and implied workflow ownership might tempt Stage A to invent `"Admin assigns freelancers"` or `"Client approves deliverables"` as extracted requirements.
   - *Mitigation:* Explicitly enforce the Section 2 boundary table rule in `extract-requirements-v4`: extract ONLY stated `"clients collaborate directly with assigned freelancers"` and `"submit work for client review"`, placing `"who assigns freelancers/tasks"` and `"sign-off approval criteria"` strictly in `missingDecisions`/`clarificationQuestions`.
4. **Gemini JSON Schema `propertyOrdering` Compatibility:**
   - *Risk:* `AI_MISSING_INFO_STAGE_JSON_SCHEMA` adding `propertyOrdering` could fail if unsupported in structured output.
   - *Mitigation:* `createClassificationStageJsonSchema()` in [`src/lib/ai/classification-consistency.ts`](../../src/lib/ai/classification-consistency.ts#L140-L147) already uses `propertyOrdering` cleanly in live Gemini `gemini-3.5-flash-lite` runs with identical SDK configuration.

---

## 7. Acceptance Criteria for Focused Milestone 6D.2 Live Evaluation

Running `node scripts/run-full-pipeline-eval.mjs --out=docs/ai-evaluation/milestone-6d2-full-pipeline-results.json` (`9` live Gemini calls, `0` retries) must pass:

1. **All Hard Invariants (`100%`):** `3/3` briefs pass schema, exact verbatim grounding (`100%`), metadata attribution, `pending` approval, deterministic `40/25/25/10` scoring/bands, clean factor-based `importance.rationale` (`0` `ambiguityNotes` leakage), zero-evidence `missingDecisions`, and zero orphaned clarification questions.
2. **Priority 1 Fixed (`brief-a-ecommerce`):** `Order History and Status Tracking` classified **`unclear`** (with `unresolvedImplementationDetails` noting unstated order status values/transitions), paired with a `missingDecision` and targeted `clarificationQuestion`, while explicit payment deferral (`req-4`/`req-5`) preserves full sentence citation.
3. **Priority 2 Fixed (`brief-c-freelancer`):**
   - `Paragraph 1` client–freelancer direct collaboration extracted as a grounded requirement with exact verbatim evidence (not ignored due to `"clean portal"`).
   - Stage C structured `missingDecisions` and `clarificationQuestions` capture **upload constraints** (`req-2`), **file retention** (`req-2`, separate), **task status states**, **revision cycle rules**, AND **workflow ownership** (`freelancer assignment`, `task creation/assignment`, and `client review/sign-off`) with zero prose-only self-omissions between `stageC.analysisSummary` and `missingDecisions`.
   - Zero fabricated requirements (`who assigns...` not invented as requirements).
4. **Priority 3 Fixed (`Brief A`, `Brief B`, `Brief C`):**
   - `Brief A`: `Browse Products by Category` and `Search Catalog` extracted as distinct atomic requirements (`8+` total Brief A items), while Cart & Admin CRUD stay unified.
   - `Brief B`: Core RBAC (`Admins, Faculty, Students`) stays `confirmed`, `"campus-wide settings"` is cleanly isolated (`unclear` or separated without downgrading core RBAC), and report viewing/filtering is cleanly separated from unclear report export while preserving `md` separation between export formats and attendance alerts (`req-6`).
   - `Brief C`: Task progress updates (`unclear`) cleanly split from deliverable submission for client review (`confirmed`).
5. **Summary Reconciliation Preserved (`3/3` briefs):** Every brief's `finalAnalysisSummary` reflects all final confirmed/unclear requirements, `missingDecisions`, and `clarificationQuestions` accurately.

---

## 8. Defects Deliberately Out of Scope (Plus Protected Files)

### Deliberately Out of Scope for Milestone 6D.2
1. **Deterministic keyword heuristics in application code:** No regex/string rules to auto-downgrade `"status"`, `"browse/search"`, or `"export"` inside `classification-consistency.ts` or `analyze-requirements.ts`.
2. **`Brief A` `req-1` (`Customer Registration, Login, and Profile Management`) micro-splitting:** Keeping tightly coupled customer auth + profile management together avoids over-splitting uniform-clarity account features.
3. **`Brief A` implicit admin authentication & guest-vs-logged-in checkout (`Defect 4` in 6D.1 audit):** Secondary discovery implications not tied to the 4 regression/workflow priorities; avoid adding prompt bloat that risks diluting Stage A/B precision.
4. **`Brief A req-7` `ambiguityNotes` minor qualifier overlap (`line 1082`) & `Brief C` `Paragraph N` vs `Turn N` label text:** Cosmetic formatting differences where `8/9` unclear notes are already clean and `19/19` evidence excerpts cite verbatim substrings with `100%` `locationHint` coverage.
5. **Deterministic weighting (`40/25/25/10`), confirmed-before-unclear `REQ-00x` ordering, and `clarificationIds: []` pre-persistence representation:** Expected system contracts.

### Files That Must NOT Be Modified
- `src/types/*`, `src/lib/validation/*`
- `src/services/*`, `src/lib/api/*`, `src/app/api/*`, `src/lib/domain-guards.ts`, `supabase/*`
- `src/lib/scoring/importance.ts`, `src/lib/gemini/grounding.ts`
- `src/lib/ai/classification-consistency.ts`, `src/lib/ai/missing-decisions.ts` *(unless testing uncovers an unexpected edge bug)*
- `tests/fixtures/ai-evaluation/*`, `scripts/*`, historical evaluation reports/JSONs (`milestone-6a-*` through `milestone-6d1-*`)

---

## 9. Recommended Implementation Sequence (Post-Approval)

1. **Step 1 — Stage C Structural Ordering (`src/lib/ai/analyze-requirements.ts`):** Add `propertyOrdering: ["missingDecisions", "clarificationQuestions", "analysisSummary"]` to `AI_MISSING_INFO_STAGE_JSON_SCHEMA`.
2. **Step 2 — Targeted Prompt Updates (`v4` / `v7` / `v6`):** Update `src/prompts/extract-requirements.ts`, `src/prompts/classify-requirements.ts`, and `src/prompts/analyze-missing-info.ts` keeping instructions concise and non-conflicting.
3. **Step 3 — Offline Unit & Mock Pipeline Tests (`tests/unit/ai-prompts.test.ts`, `tests/unit/ai-analysis-service.test.ts`):** Add structural schema ordering + prompt + mocked E-commerce/Freelancer/College regression tests.
4. **Step 4 — Full Offline Verification Gate (No Gemini Calls):** Run `npm run verify` (`typecheck`, `lint`, `vitest run`) and `npm run build`, inspect `git diff` against Section 3/8 boundaries, and await authorization before running live evaluation (`--out=docs/ai-evaluation/milestone-6d2-full-pipeline-results.json`).

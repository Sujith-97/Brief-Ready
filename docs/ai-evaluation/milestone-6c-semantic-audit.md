# Milestone 6C — Final Semantic Quality Audit Report

**Audit Target:** [`docs/ai-evaluation/milestone-6c-full-pipeline-results.json`](./milestone-6c-full-pipeline-results.json)  
**Executed Run Timestamp:** `2026-12-06T16:53:05.519Z`  
**Model & Prompt Versions:** `gemini-3.5-flash-lite` (`extract-requirements-v1` + `classify-requirements-v4` + `analyze-missing-info-v3`)  
**Source Fixtures Compared:**
- Brief A: [`tests/fixtures/ai-evaluation/brief-a-ecommerce.ts`](../../tests/fixtures/ai-evaluation/brief-a-ecommerce.ts) (`Northstar Goods Online Store`, `email`, `989` chars)
- Brief B: [`tests/fixtures/ai-evaluation/brief-b-college.ts`](../../tests/fixtures/ai-evaluation/brief-b-college.ts) (`Greenfield College Academic Portal`, `note`, `1252` chars)
- Brief C: [`tests/fixtures/ai-evaluation/brief-c-freelancer.ts`](../../tests/fixtures/ai-evaluation/brief-c-freelancer.ts) (`StudioBridge Freelancer Portal`, `transcript`, `1085` chars)

---

## 1. Executive Summary

### Observed Run Totals vs Baseline Notes

> [!NOTE]
> The Milestone 6C live evaluation JSON ([`milestone-6c-full-pipeline-results.json`](./milestone-6c-full-pipeline-results.json)) records **19 total extracted requirements** (**10 Confirmed**, **9 Unclear**), **7 Missing Decisions**, and **10 Clarification Questions** across **9 live Gemini calls** (3 briefs × 3 stages). Every metric, requirement, score, and classification in this audit reflects the exact data observed in that JSON file.

| Metric | Brief A (`brief-a-ecommerce`) | Brief B (`brief-b-college`) | Brief C (`brief-c-freelancer`) | Total / Overall |
| --- | ---: | ---: | ---: | ---: |
| Live Gemini Requests | 3 | 3 | 3 | **9** |
| Stage A Extracted (Confirmed / Unclear) | 7 (5 / 2) | 6 (4 / 2) | 6 (5 / 1) | **19 (14 / 5)** |
| Stage B Transitions (`confirmed -> unclear`) | 1 (`req-4`) | 1 (`req-4`) | 2 (`req-2`, `req-5`) | **4** |
| Final Requirements (Confirmed / Unclear) | 7 (4 / 3) | 6 (3 / 3) | 6 (3 / 3) | **19 (10 / 9)** |
| Application Normalization Downgrades | 0 | 0 | 0 | **0** |
| Final Missing Decisions | 3 | 3 | 1 | **7** |
| Final Clarification Questions | 3 | 3 | 4 | **10** |
| Evidence Grounded / Source Metadata Match | 7/7 (100%) | 6/6 (100%) | 6/6 (100%) | **19/19 (100%)** |
| Developer Approval Status `pending` | 7/7 | 6/6 | 6/6 | **19/19 (100%)** |
| Deterministic Weighted Score Verified | 7/7 | 6/6 | 6/6 | **19/19 (100%)** |
| Pipeline Latency (`totalPipelineLatencyMs`) | 21,404 ms | 17,404 ms | 16,589 ms | **55,397 ms** |
| Total Tokens (`prompt` + `candidates`) | 11,873 (5,148 + 6,725) | 11,634 (5,294 + 6,340) | 10,628 (5,057 + 5,571) | **34,135** |

### High-Level Semantic Assessment

The Milestone 6C production pipeline (`analyzeRequirements()`) demonstrates strong structural integrity and a decisive improvement in classification discipline over Milestone 6A/6B baselines:

- **Targeted Milestone 6B failures are resolved:** `Brief B req-4` (attendance report export formats) and `Brief C req-5` (freelancer undefined `"standard statuses"`) were both independently caught in Stage B and downgraded from `confirmed` to `unclear`. `Brief A req-4` (order history & undefined order statuses) and `Brief C req-2` (workspace uploads missing file format/size/storage constraints) were also proactively downgraded to `unclear`.
- **Zero fabricated evidence or hallucinated requirements:** All 19 extracted requirements trace verbatim to contiguous substrings in their original sources, all 7 `missingDecisions` have zero invented evidence, and no requirement received automatic developer approval.
- **Key semantic & cross-stage quality gaps remain:**
  1. **Brief C Missing-Decision Under-Reporting:** Stage C generated only `1` missing decision (`md-1`: file-retention policy) despite `3` `unclear` requirements (`req-2`, `req-5`, `req-6`) and `4` clarification questions, leaving `cq-1`, `cq-3`, and `cq-4` with `targetMissingDecisionTempKey: null`.
  2. **Role & Workflow Omissions:** In Brief B, undefined RBAC boundaries for `Office staff` (Item 2) and `department coordinators` (Item 4) vs the 3-role list in Item 1 (`Admins, Faculty, Students`) went completely unflagged. In Brief C, line 10 (client–freelancer collaboration portal, freelancer assignment, collaboration permissions) and implied workflows (task creation/assignment, client review/sign-off action rules) were omitted.
  3. **Categorization Collapse & Downstream Rationale Formatting:** All 19/19 requirements collapsed to `functional`. In `finalRequirements`, `importance.rationale` is `null` for all 10 `confirmed` items (discarding Stage B `factorRationales`), while all 9 `unclear` items populate `importance.rationale` with duplicate two-sentence `ambiguityNotes` rather than importance scoring justification.

**Verdict:** **Accept with limitations** (0 Critical defects, 3 High, 4 Medium, 3 Low).

---

## 2. Requirement-by-Requirement Audit Table

### Extracted Requirements (All 19 Items)

| Brief | `tempKey` / Code | Requirement Title | Stage A → Stage B → Final | Category | Score (Band) | Verbatim Evidence | Semantic Audit Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **A** | `req-1` / `REQ-001` | Customer Account Registration and Login | `confirmed` → `confirmed` → **`confirmed`** | `functional` | `7.00` (`high`) | Exact | **Mostly Sound (Mild Bundling):** Accurately extracts email/password registration, login, and profile management; minor bundling of auth + profile management (profile fields unspecified). |
| **A** | `req-2` / `REQ-002` | Product Browsing and Keyword Search | `confirmed` → `confirmed` → **`confirmed`** | `functional` | `7.25` (`high`) | Exact | **Sound Classification, Bundled Extraction:** Clearly specified in source, but bundles two independent capabilities (category browsing + name/keyword search). |
| **A** | `req-3` / `REQ-003` | Shopping Cart Management | `confirmed` → `confirmed` → **`confirmed`** | `functional` | `7.25` (`high`) | Exact | **Clean / Accurate:** Cohesive cart actions (add, update quantity, remove before checkout) directly backed by source text. |
| **A** | `req-5` / `REQ-004` | Admin Product Management | `confirmed` → `confirmed` → **`confirmed`** | `functional` | `6.50` (`high`) | Exact | **Mostly Sound:** Clean admin catalog CRUD (`create`, `edit`, `archive`). Implies admin authorization/RBAC boundary, which is not separated as a security/access requirement. |
| **A** | `req-4` / `REQ-005` | Order History and Status Tracking | `confirmed` → `unclear` → **`unclear`** | `functional` | `5.00` (`medium`) | Exact | **Defensible Strict Downgrade:** Source explicitly requests `"past orders and current order statuses"` without enumerating allowed status values/state transitions. Mildly stricter than fixture's `explicitFunctionalItems`, but sound engineering judgment. |
| **A** | `req-6` / `REQ-006` | Online Payment Processing | `unclear` → `unclear` → **`unclear`** | `functional` | `8.50` (`critical`) | Exact | **Clean / Accurate:** Payment before order confirmation explicitly lacks a chosen payment provider. |
| **A** | `req-7` / `REQ-007` | Shipping and Delivery Options | `unclear` → `unclear` → **`unclear`** | `functional` | `6.75` (`high`) | Exact | **Clean / Accurate:** Vague terms (`"fast shipping"`, `"reasonable delivery options"`) and explicitly deferred delivery rules and regions. |
| **B** | `req-1` / `REQ-001` | Role-Based Permissions | `confirmed` → `confirmed` → **`confirmed`** | `functional` | `8.40` (`critical`) | Exact | **Partial Defect (Bundled + Unflagged Conflicts):** Accurately captures 3-role RBAC, but hides unspecified `"campus-wide settings"` inside a `confirmed` item, omits standalone student self-service profile/attendance view, and fails to flag `Office staff` / `department coordinators` from Items 2 & 4. Security control also spans `non_functional` / `constraint`. |
| **B** | `req-2` / `REQ-002` | Student Records Management | `confirmed` → `confirmed` → **`confirmed`** | `functional` | `7.50` (`high`) | Exact | **Role Consistency Gap:** CRUD/search fields (`student ID`, `full name`, `department`, `enrollment status`) are explicitly clear, but `Office staff` role is ungrounded in Item 1 RBAC. |
| **B** | `req-3` / `REQ-003` | Faculty Attendance Entry | `confirmed` → `confirmed` → **`confirmed`** | `functional` | `7.25` (`high`) | Exact | **Clean / Accurate:** Explicit role, assigned-class access, and enumerated statuses (`present`, `absent`, `late`). |
| **B** | `req-4` / `REQ-004` | Attendance Reports Export | `confirmed` → `unclear` → **`unclear`** | `functional` | `5.50` (`medium`) | Exact | **Key Win / Slight Bundling:** Correctly downgraded because export file formats are unspecified (filters and percentage metric are explicit). Bundles view + export; ignores undefined `department coordinators` role vs Item 1. |
| **B** | `req-5` / `REQ-005` | Attendance Corrections | `unclear` → `unclear` → **`unclear`** | `functional` | `5.50` (`medium`) | Exact | **Clean / Accurate:** Accurately flags both missing correction approval authority and missing late-edit cutoff window. |
| **B** | `req-6` / `REQ-006` | Attendance Alerts | `unclear` → `unclear` → **`unclear`** | `functional` | `5.50` (`medium`) | Exact | **Excellent Catch:** Accurately flags both missing notification channel/mechanism AND missing numerical attendance threshold (`"below expected standing"`). |
| **C** | `req-1` / `REQ-001` | Client Project Creation | `confirmed` → `confirmed` → **`confirmed`** | `functional` | `7.25` (`high`) | Exact | **Clean / Accurate:** Atomic, clear inputs (`project title`, `brief description`, `overall target deadline`). |
| **C** | `req-3` / `REQ-002` | Project Discussion Area | `confirmed` → `confirmed` → **`confirmed`** | `functional` | `5.25` (`medium`) | Exact | **Clean / Accurate:** Atomic, explicit (`threaded comments` and `reply to questions`). |
| **C** | `req-4` / `REQ-003` | Task Deadlines and Display | `confirmed` → `confirmed` → **`confirmed`** | `functional` | `6.00` (`high`) | Exact | **Mostly Sound:** Explicit deadline support and upcoming/overdue display, though exact `"upcoming"` lead-time threshold is unstated and task creation/assignment capability is missing elsewhere. |
| **C** | `req-2` / `REQ-004` | Project Workspace File Uploads | `confirmed` → `unclear` → **`unclear`** | `functional` | `6.25` (`high`) | Exact | **Defensible Downgrade, Stage C Gap:** Correctly flags unspecified accepted formats, max file size, and storage limits; however, Stage C omitted a corresponding `missingDecisions` entry (`cq-1` has `targetMissingDecisionTempKey: null`). |
| **C** | `req-5` / `REQ-005` | Freelancer Task Progress and Submission | `confirmed` → `unclear` → **`unclear`** | `functional` | `7.50` (`high`) | Exact | **Key Win, Stage C Gap & Bundled:** Correctly downgraded due to undefined `"standard statuses"`. Slightly bundles progress updates + submission for review; Stage C omitted a `missingDecisions` entry (`cq-3` has `targetMissingDecisionTempKey: null`). |
| **C** | `req-6` / `REQ-006` | Revision Cycle Boundaries | `unclear` → `unclear` → **`unclear`** | `functional` | `5.50` (`medium`) | Exact | **Sound Classification, Stage C Gap:** Correctly `unclear` on `"fair revision cycle"` and normal revision vs out-of-scope rework, but Stage C dropped this from `missingDecisions` (`cq-4` has `targetMissingDecisionTempKey: null`). |

### Source Coverage vs Omissions / Unmapped Clauses

| Brief | Source Statement / Clause | Pipeline Handling | Semantic Finding |
| --- | --- | --- | --- |
| **A** | `"Store administrators also need an admin product management screen..."` | Mapped into `req-5` (`functional`, `confirmed`) | Admin role authorization/login is implied rather than extracted or verified against customer auth (`req-1`). |
| **B** | `"Admins manage campus-wide settings"` (Item 1) | Absorbed inside `req-1` (`confirmed`) | No standalone requirement or clarification for what `"campus-wide settings"` actually comprise. |
| **B** | `"students can view only their own profile and attendance"` (Item 1) | Absorbed inside `req-1` (`confirmed`) | Conflated with RBAC enforcement instead of extracting student self-service view cleanly. |
| **B** | `"Office staff"` (Item 2) & `"department coordinators"` (Item 4) | Absorbed inside `req-2` and `req-4` | **Omitted RBAC ambiguity:** Neither role appears in Item 1 (`Admins, Faculty, Students`); permissions and boundaries remain unclarified. |
| **C** | Line 10: `"Founder: We need a clean project portal where our clients collaborate directly with assigned freelancers."` | **Completely unextracted (`0` requirements)** | **Omitted:** Freelancer assignment workflow, cross-role collaboration permissions (client vs assigned freelancer access scope), and `"clean"` UX expectation are all missing. |
| **C** | Lines 14–15 implied: task creation & assignment (`"Tasks inside each project"`, `"their assigned task progress"`) | **Not extracted** | No requirement specifies who creates tasks, edits them, or assigns them to freelancers. |
| **C** | Lines 15–16 implied: client deliverable review & `"final sign-off"` | Mentioned only inside `req-5` / `req-6` descriptions | No explicit requirement defines the client review/approval/rejection/sign-off workflow. |
| **C** | Line 17: `"file-retention policy for how long uploads are kept after a project finishes."` | Handled solely via Stage C `md-1` & `cq-2` | **Correct:** Properly kept out of `requirements` (policy gap, not a grounded feature) and recovered cleanly in `missingDecisions`. |

---

## 3. Classification Findings (`Confirmed` vs `Unclear`)

### Specific Cases Verification

| Domain | Specific Case | Observed Final State | Semantic Verdict |
| --- | --- | --- | --- |
| **E-commerce (A)** | Payment provider (`req-6`) | `unclear` (`unclear -> unclear`) | **Pass:** Explicitly unchosen in source text. |
| **E-commerce (A)** | Order status transitions (`req-4`) | `unclear` (`confirmed -> unclear`) | **Pass:** Stage B caught that exact status values and transition state machine are absent. |
| **E-commerce (A)** | Delivery regions & shipping rules (`req-7`) | `unclear` (`unclear -> unclear`) | **Pass:** Caught vague terms (`"fast shipping"`, `"reasonable delivery options"`) and deferred rules/regions. |
| **College (B)** | Attendance report export formats (`req-4`) | `unclear` (`confirmed -> unclear`) | **Pass:** Stage B overcame Stage A's `confirmed` echo and flagged missing formats (`CSV/PDF/Excel`). |
| **College (B)** | Correction approval workflow (`req-5`) | `unclear` (`unclear -> unclear`) | **Pass:** Unresolved approval authority explicitly preserved. |
| **College (B)** | Late-edit window (`req-5`) | `unclear` (`unclear -> unclear`) | **Pass:** Unresolved late-edit cutoff window explicitly preserved. |
| **College (B)** | Alert notification channel (`req-6`) | `unclear` (`unclear -> unclear`) | **Pass:** Undecided channel/mechanism explicitly preserved. |
| **College (B)** | Attendance standing threshold (`req-6`) | `unclear` (`unclear -> unclear`) | **Pass:** Unquantified `"below expected standing"` threshold independently surfaced in `unresolvedImplementationDetails` & `md-3`. |
| **Freelancer (C)** | Collaboration permissions (Line 10) | **Omitted** | **Fail (Omission):** Neither extracted as a requirement nor flagged for permission/assignment clarification. |
| **Freelancer (C)** | File upload constraints (`req-2`) | `unclear` (`confirmed -> unclear`) | **Pass on classification / Gap in Stage C:** Stage B caught missing formats, max file size, and storage limits; Stage C omitted a matching `missingDecision`. |
| **Freelancer (C)** | Task statuses (`req-5`) | `unclear` (`confirmed -> unclear`) | **Pass on classification / Gap in Stage C:** Stage B caught `"standard statuses"` ambiguity; Stage C omitted a matching `missingDecision`. |
| **Freelancer (C)** | Revision-cycle rules (`req-6`) | `unclear` (`unclear -> unclear`) | **Pass on classification / Gap in Stage C:** Caught `"fair revision cycle"` and rework boundary; Stage C omitted a matching `missingDecision`. |
| **Freelancer (C)** | File-retention policy (Line 17) | Captured in `md-1` + `cq-2` (not a requirement) | **Pass:** Correctly separated from extracted requirements and recovered by Stage C without fabricated evidence. |

### Architecture & Consistency Observations

1. **Stage B (`classify-requirements-v4`) consistency gate worked cleanly:** All 4 `confirmed -> unclear` transitions (`Brief A req-4`, `Brief B req-4`, `Brief C req-2`, `Brief C req-5`) were correctly placed directly into `unclearRequirements` by the model alongside `unresolvedImplementationDetails`, requiring `0` forced application-layer normalization downgrades.
2. **Confirmed items generally have solid grounding, with two caveats:**
   - `Brief A req-1`, `req-2`, `req-3`, `req-5` and `Brief C req-1`, `req-3`, `req-4` and `Brief B req-2`, `req-3` are clearly specified behaviors in discovery-level briefs.
   - However, **`Brief B req-1` (`Role-Based Permissions`) remained `confirmed`** despite containing the undefined phrase `"campus-wide settings"` (bundled from Item 1) and colliding with unstated `Office staff` and `department coordinators` roles in Items 2 & 4.
   - Similarly, `Brief C req-4` (`Task Deadlines and Display`) remained `confirmed` even though `"upcoming"` threshold rules (e.g., 24h vs 7 days) are left undefined. (At discovery level, `confirmed` is reasonable for core date display, whereas `Brief B req-1` role mismatch is a genuine ambiguity.)

---

## 4. Extraction Omissions, Bundling, and Categorization Findings

### Extraction Omissions

1. **Brief C Line 10 (`"We need a clean project portal where our clients collaborate directly with assigned freelancers"`) — completely dropped:** Zero extracted requirements cite Line 10. Consequently, the platform's **freelancer-to-project assignment workflow**, **client vs assigned-freelancer collaboration permissions**, and `"clean"` UX goal are unrepresented.
2. **Brief C Implied Task Creation/Assignment & Deliverable Review/Sign-off Workflows:** Line 14 references `"Tasks inside each project"`, Line 15 references `"assigned task progress"` and `"submit work for client review"`, and Line 16 mentions `"final sign-off"`. Extraction captured deadline display (`req-4`), freelancer status/submission (`req-5`), and revision rules (`req-6`), but omitted **who creates/assigns tasks** and **how clients review, approve, reject, or sign off deliverables**.
3. **Brief B Role Definitions (`Office staff`, `department coordinators`) & Student Self-Service Portal View:** `Office staff` (Item 2) and `department coordinators` (Item 4) have no RBAC definition in Item 1, and students viewing their own profile and attendance (Item 1) is buried inside RBAC rather than extracted cleanly.
4. **Brief A Implicit Admin Access Control & Guest Checkout Question:** `req-5` assumes `"Store administrators"` permissions/authentication without an admin access requirement, and `"shoppers"` (`req-2`, `req-3`) vs `"Logged-in customers"` (`req-4`) leaves unclarified whether guest checkout is allowed.

### Bundling Violations (Stage A Atomicity Rule)

Extraction prompt rule 1 (`extract-requirements-v1`) instructs: *"Extract atomic, independently understandable requirements. Never bundle multiple independent behaviors or constraints into one requirement."* Several single-sentence extractions stayed bundled:
- **`Brief A req-2` (`Product Browsing and Keyword Search`):** Bundles category navigation/browsing with keyword/name search.
- **`Brief A req-1` (`Customer Account Registration and Login`):** Bundles account registration/authentication with profile management.
- **`Brief B req-1` (`Role-Based Permissions`):** Bundles RBAC enforcement across 3 roles, Admin `"campus-wide settings"` management, Faculty section scoping, and Student self-service view of profile/attendance.
- **`Brief B req-4` (`Attendance Reports Export`):** Bundles report viewing/filtering (which is explicitly specified) with file export (which is unclear due to unspecified format), causing the entire requirement to be marked `unclear`.
- **`Brief C req-5` (`Freelancer Task Progress and Submission`):** Bundles task status updates across `"standard statuses"` (unclear) with submitting deliverables for client review.

### Functional vs Non-Functional Requirement Categorization

- **Complete `functional` collapse (`19/19` = `100%`):** Although `REQUIREMENT_CATEGORIES` supports `functional`, `non_functional`, `technical`, `constraint`, and `ux`, Stage A never selected any non-functional category and Stage B preserved `category` verbatim.
- While the synthetic briefs primarily focus on functional scope, at least three items cross category boundaries:
  - `Brief B req-1` (`Role-Based Permissions` — strict data isolation `"can access only..."` is a security/access-control policy spanning `functional` and `non_functional` / `constraint`).
  - `Brief C` Line 10 (`"clean project portal"`) carries an unextracted `ux` signal.
  - Cross-cutting NFR needs implied by domain context (e.g., upload security/quotas in Brief C `req-2`, attendance edit audit trail in Brief B `req-5`, payment/PCI security in Brief A `req-6`) were surfaced only in `ambiguityNotes` or Stage C `impactSummary`, never categorized as `non_functional` or `constraint`.

---

## 5. Missing-Decision and Clarification Quality

### Structural & Cross-Brief Consistency Comparison

| Brief | Unclear Reqs | Final Missing Decisions | Final Clarification Questions | Unclear Reqs Covered by an MD | Questions Linked to an MD (`targetMissingDecisionTempKey != null`) | Duplicate / Overlapping Items |
| --- | --- | --- | --- | --- | --- | --- |
| **A** (`ecommerce`) | 3 (`req-4`, `req-6`, `req-7`) | 3 (`md-1`, `md-2`, `md-3`) | 3 (`cq-1`, `cq-2`, `cq-3`) | **3/3 (100%)** | **3/3 (100%)** | 0 |
| **B** (`college`) | 3 (`req-4`, `req-5`, `req-6`) | 3 (`md-1`, `md-2`, `md-3`) | 3 (`cq-1`, `cq-2`, `cq-3`) | **3/3 (100%)** | **3/3 (100%)** | 0 |
| **C** (`freelancer`) | 3 (`req-2`, `req-5`, `req-6`) + 1 external (`retention`) | **1 (`md-1` only)** | **4 (`cq-1`..`cq-4`)** | **1/4 (`req-2` retention only)** | **1/4 (`cq-2` only)** | 0 |

### Detailed Findings

1. **Major Brief C Regression / Inconsistency in Stage C Missing Decisions:**
   - In Brief A and Brief B, Stage C treated every unresolved policy backing an `unclear` requirement as a distinct `missingDecision` (`3/3` in A, `3/3` in B) and linked every `clarificationQuestions[]` item to both `targetMissingDecisionTempKey` and `targetRequirementTempKey`.
   - In Brief C, Stage C generated `md-1` (`Post-Completion File Retention Policy`, recovered accurately from Line 17), **but failed to generate `missingDecisions` for:**
     - Upload constraints (`req-2`: allowed file formats, max file size, storage limits — asked in `cq-1` with `targetMissingDecisionTempKey: null`),
     - Undefined task statuses (`req-5`: `"standard statuses"` — asked in `cq-3` with `targetMissingDecisionTempKey: null`),
     - Revision-cycle scope rules (`req-6`: normal revision vs out-of-scope rework — **even though Stage A originally captured it as `gap-2` (`high`)**, dropped in Stage B/C and asked only in `cq-4` with `targetMissingDecisionTempKey: null`).
   - Meanwhile, Brief C's `finalAnalysisSummary` states *"Additionally, a missing decision regarding file retention policies has been identified and recorded."* Any downstream workflow or readiness check that reads `missingDecisions` (`1` item) undercounts Brief C's unresolved product decisions (`4` distinct gaps).

2. **Brief C File Retention Policy Quality (`md-1` + `cq-2`):**
   - Cleanly distinct from requirements (`req-2` covers workspace upload capability + upload limits; `md-1` covers post-completion retention).
   - Non-leading question phrasing (`"How long should files uploaded to project workspaces be retained after a project is completed or archived?"`) — avoids fabricating retention periods. Minor gap: does not explicitly ask what action occurs when retention expires (permanent deletion vs cold archive vs export grace period).

3. **Brief A & B Missing Decisions and Questions Quality:**
   - **High clarity and consolidation:** Brief B `md-2` consolidates correction approval + edit window; `md-3` consolidates alert threshold + notification channel. No duplicate missing decisions or duplicate clarification questions appeared in final output (`deduplicateMissingDecisions` was not even stressed by duplicates).
   - **Omitted policy questions:**
     - Brief B missed asking about `Office staff` (Item 2) and `department coordinators` (Item 4) role permissions relative to Item 1, and missed `"campus-wide settings"` scope. Note also `cq-1` targets `recipientRole: "Department Coordinator"` despite that role lacking RBAC definition.
     - Brief A missed asking about guest checkout vs mandatory registration (`req-1`/`req-3`/`req-4`), while `cq-1`..`cq-3` assign `"Product Owner"` / `"Operations Manager"` rather than client/stakeholder `"Maya"` (`Stage B` used `"Store Administrator / Project Stakeholder"`).
     - Brief C missed asking about freelancer assignment permissions, collaboration visibility rules, task creation ownership, and client deliverable sign-off triggers.

4. **Pre-Persistence `clarificationIds: []` Contract Note:**
   - All 19 `finalRequirements[].requirement.clarificationIds` arrays are `[]` because `analyze-requirements.ts` leaves UUID assignment for post-analysis DB persistence while linking via `clarificationQuestions[].targetRequirementTempKey`. This is expected pipeline design, not a bug.

---

## 6. Evidence Integrity

| Check | Brief A | Brief B | Brief C | Total |
| --- | --- | --- | --- | --- |
| Requirements with ≥ 1 evidence item | 7/7 | 6/6 | 6/6 | **19/19 (100%)** |
| Exact contiguous verbatim substring of `sourceText` | 7/7 | 6/6 | 6/6 | **19/19 (100%)** |
| `sourceType` matches `sourceMetadata.sourceType` | 7/7 | 6/6 | 6/6 | **19/19 (100%)** |
| `sourceLabel` matches `sourceMetadata.sourceLabel` | 7/7 | 6/6 | 6/6 | **19/19 (100%)** |
| Evidence unchanged between Stage A & Stage B | 7/7 | 6/6 | 6/6 | **19/19 (100%)** |
| `locationHint` populated | 0/7 (`null`) | 6/6 (`"Item 1"`–`"Item 6"`) | 0/6 (`null`) | **6/19 (31.6%)** |
| `missingDecisions` free of fabricated evidence | 3/3 | 3/3 | 1/1 | **7/7 (100%)** |

### Semantic Grounding Findings

- **Strong semantic alignment:** Every evidence excerpt genuinely backs the requirement it is attached to; zero stitched sentences, zero paraphrases, zero misattributed sources.
- **Root cause of bundling in excerpts:** Because each requirement copied one full source sentence/bullet intact, bundled source sentences produced bundled requirements (`Brief A req-2`, `Brief B req-1`, `Brief B req-4`, `Brief C req-5`). Multiple atomic requirements can legitimately cite the same source sentence verbatim without breaking substring grounding.
- **`locationHint` inconsistency (minor):** Brief B cleanly extracts `"Item 1"` through `"Item 6"` from its numbered list, while Brief A (paragraphs) and Brief C (`Founder:` transcript turns) leave `locationHint: null`.

---

## 7. Importance Scoring and Rationales

### Deterministic Computation Verification

All 19 requirements match [`src/lib/scoring/importance.ts`](../../src/lib/scoring/importance.ts) weights (`0.40 * scopeImpact + 0.25 * timeCostImpact + 0.25 * dependencyImpact + 0.10 * urgency`) and band cutoffs (`>= 8.0` `critical`, `>= 6.0` `high`, `>= 4.0` `medium`, `< 4.0` `low`) with **0 mismatches**.

### Factor Scoring & Relative Priority Audit

- **Band distribution across 19 items:** `2` `critical` (`10.5%`), `11` `high` (`57.9%`), `6` `medium` (`31.6%`), `0` `low` (`0%`). Score range: `5.00` to `8.50`.
- **Stage B independent reassessment verified:** Stage B actively re-scored requirements instead of echoing Stage A defaults (e.g., Brief A `req-6` `8.25 -> 8.50`; Brief B `req-1` `8.15 -> 8.40`, `req-2` `6.65 -> 7.50`, `req-4` `6.20 -> 5.50`; Brief C `req-4` `6.35 -> 6.00`).
- **Sensible high-level rankings:**
  - Brief A: Online Payment (`8.50 critical`) > Browsing/Cart (`7.25`) > Auth (`7.00`) > Shipping (`6.75`) > Admin Products (`6.50`) > Order History (`5.00 medium`).
  - Brief B: RBAC (`8.40 critical`) > Student Records (`7.50`) > Attendance Entry (`7.25`) > Reports / Corrections / Alerts (`5.50 medium`).
  - Brief C: Task Progress (`7.50`) > Project Creation (`7.25`) > File Uploads (`6.25`) > Task Deadlines (`6.00`) > Revision Boundaries (`5.50 medium`) > Discussion Area (`5.25 medium`).
- **Nuances & Limitations in Scoring:**
  1. **Brief B three-way tie at `5.50` (`req-4`, `req-5`, `req-6`):** Reports export, attendance corrections, and attendance alerts all compress to `5.50` (`medium`), limiting triage ordering among unclear Brief B items.
  2. **Effort-weight inversion in Brief C (`req-5` `7.50` > `req-1` `7.25`):** Because `timeCostImpact` has weight `0.25`, `req-5` (`timeCostImpact: 6`) outscores `req-1` (`timeCostImpact: 4`) even though `req-1` has higher foundational `dependencyImpact` (`9` vs `8`).
  3. **Critical defect in `finalRequirements[].requirement.importance.rationale`:**
     - [`src/lib/ai/analyze-requirements.ts`](../../src/lib/ai/analyze-requirements.ts#L541-L544) passes `candidate.ambiguityNotes` as `rationale` to `buildImportanceAssessment()`, dropping Stage B's four structured `factorRationales` (`scopeImpact`, `timeCostImpact`, `dependencyImpact`, `urgency`).
     - As a result, **all 10 `confirmed` requirements have `importance.rationale: null`** in `finalRequirements`.
     - **All 9 `unclear` requirements have ambiguity notes inside `importance.rationale` instead of an importance rationale**, AND because `mergeAmbiguityNotes()` in [`classification-consistency.ts`](../../src/lib/ai/classification-consistency.ts#L235-L276) only deduplicates exact case-insensitive substrings, **every single unclear requirement (`9/9`) has duplicate concatenated phrasing** in both `finalStructuredOutput.unclearRequirements[].ambiguityNotes` and `finalRequirements[].requirement.importance.rationale` (for example, Brief B `req-4`: `"Export file formats (e.g., CSV, PDF, Excel) are unspecified. The specific export file format(s) (e.g., CSV, PDF, Excel) are not specified."`).

---

## 8. Defects Ranked by Severity

### Critical (0)
- None observed. No hallucinated requirements, no ungrounded evidence excerpts, no auto-approved requirements, and no false `confirmed` classifications on the target Milestone 6B failure cases.

### High (3)
1. **[H-1] Brief C Stage C Missing-Decision Under-Reporting & Orphaned Clarification Questions (`md-1` only vs `4` CQs):**  
   Stage C recorded only `md-1` (file retention) and omitted `missingDecisions` entries for `req-2` upload constraints (`cq-1`), `req-5` task progress statuses (`cq-3`), and `req-6` revision boundaries (`cq-4`, previously `gap-2` in Stage A), leaving `3/4` clarification questions with `targetMissingDecisionTempKey: null` — directly inconsistent with Briefs A & B (`3` unclear reqs → `3` MDs each).
2. **[H-2] Brief B Unflagged Role Conflict (`Office staff` & `department coordinators` vs Item 1 RBAC):**  
   Item 1 defines RBAC across strictly `Admins`, `Faculty`, and `Students`, while Item 2 introduces `Office staff` and Item 4 introduces `department coordinators`. Neither extraction, classification, nor Stage C flagged this conflicting/undefined role model.
3. **[H-3] Brief C Omitted Workflows & Collaboration Permissions:**  
   Line 10 (`clients collaborate directly with assigned freelancers` / `clean project portal`) went completely unextracted (`0` citations), omitting freelancer-to-project assignment and client/freelancer collaboration permissions. Implied task creation/assignment and client deliverable review/sign-off workflows were also omitted from both requirements and clarification questions.

### Medium (4)
1. **[M-1] `importance.rationale` Null on All Confirmed Items & Duplicated Ambiguity Text on All Unclear Items (9/9):**  
   `finalRequirements` drops Stage B's structured `factorRationales` (`null` for all 10 `confirmed` items) and writes concatenated near-duplicate `ambiguityNotes` strings into `importance.rationale` for all 9 `unclear` items.
2. **[M-2] Complete `functional` Category Collapse (`19/19` = `100%`):**  
   Zero requirements used `non_functional`, `technical`, `constraint`, or `ux`, despite security/access-control rules (`Brief B req-1`) and unextracted UX/constraint cues (`Brief C` `"clean project portal"`, file upload limits).
3. **[M-3] Extraction Atomicity / Requirement Bundling:**  
   `Brief A req-1` (auth + profile), `Brief A req-2` (category browsing + keyword search), `Brief B req-1` (3-role RBAC + undefined `"campus-wide settings"` + student view — hiding unspecified settings inside a `confirmed` item), `Brief B req-4` (report viewing/filtering + unspecified export), and `Brief C req-5` (task statuses + submission) bundle distinct behaviors.
4. **[M-4] Brief A Implicit Admin Access & Guest Checkout Gaps Unflagged:**  
   Admin authentication/authorization (`req-5`) and whether guest checkout is allowed (`req-2`/`req-3` shoppers vs `req-1`/`req-4` logged-in customers) were not surfaced as explicit requirements or clarification questions.

### Low (3)
1. **[L-1] Importance Score Clustering & Brief B 3-Way Tie (`5.50`):**  
   `11/19` requirements fall in `high` (`6.00–7.50`), `0/19` in `low`, and Brief B `req-4`, `req-5`, `req-6` tie identically at `5.50` (`medium`).
2. **[L-2] Missing `locationHint` on Brief A & Brief C Evidence (`13/19` `null`):**  
   Paragraph/turn markers (`locationHint`) are populated for Brief B (`Item 1`–`Item 6`) but left `null` across all Brief A and Brief C evidence entries.
3. **[L-3] Out-of-Order `REQ-00x` Re-indexing & Recipient Role Assumptions:**  
   Final requirements sort `confirmed` before `unclear` (`req-5 -> REQ-004`, `req-4 -> REQ-005` in Brief A; `req-2 -> REQ-004` in Brief C), and Brief A/B/C assign roles like `"Product Owner"` / `"Department Coordinator"` rather than explicitly named stakeholders (`"Maya"` / `"Founder"`).

---

## 9. Final Recommendation

### Recommendation: **Accept with limitations**

The Milestone 6C live pipeline evaluation is **not a rejection**: extraction grounding (`19/19`), metadata preservation (`19/19`), pending-approval safety (`19/19`), deterministic importance math (`19/19`), Stage C missing-decision recovery for Brief C file retention (`md-1`), and Stage B classification accuracy across **all previously failing Milestone 6A/6B targets** (order statuses, payment provider, delivery rules/regions, report export formats, correction approvals/late-edit cutoff, alert channels/thresholds, upload limits, task statuses, revision boundaries) meet production safety and integrity bars.

However, before removing evaluation caveats or treating Milestone 6C as unrestricted production quality, address these concrete limitations in follow-up work:

1. **Enforce Stage C Missing-Decision Parity Across Briefs:** Ensure every `unclear` requirement's unresolved policy decision (especially Brief C's revision boundaries, task statuses, and upload limits) maps cleanly to a `missingDecisions` entry—not only orphaned `clarificationQuestions` with `targetMissingDecisionTempKey: null`.
2. **Audit Cross-Item Role & Implicit Workflow Completeness:** Extend Stage B/C prompts to cross-check role names introduced across items (catching `Office staff` / `department coordinators` vs Item 1 RBAC in Brief B, and omitted freelancer assignment, collaboration permissions, task creation, and sign-off roles in Brief C).
3. **Fix Downstream `importance.rationale` & Deduplicate `ambiguityNotes`:** Preserve Stage B's `factorRationales` summary on `requirement.importance.rationale` (for both `confirmed` and `unclear` items) instead of reusing `ambiguityNotes`, and improve semantic deduplication in `mergeAmbiguityNotes()` so near-identical Stage B `ambiguityNotes` and `unresolvedDetail` strings do not duplicate.
4. **Tighten Extraction Atomicity & Non-Functional Categorization:** Split compound clauses (e.g., `"campus-wide settings"` out of RBAC; report viewing out of export; category browsing out of keyword search) and apply `non_functional` / `constraint` / `ux` categories where appropriate.

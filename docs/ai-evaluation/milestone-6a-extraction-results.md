# BriefReady — Milestone 6A: Live Requirement Extraction Evaluation

**Model Evaluated:** `gemini-3.5-flash-lite` (configured via `GEMINI_MODEL` in `.env.local`)  
**Prompt Version:** `extract-requirements-v1` ([`src/prompts/extract-requirements.ts`](../../src/prompts/extract-requirements.ts))  
**Execution Timestamp:** `2026-12-05T17:49:04.012Z`  
**Evaluation Mode:** Single-pass Stage A extraction via [`buildRequirementExtractionPromptParts`](../../src/prompts/extract-requirements.ts#L50-L78), [`requireGeminiClient`](../../src/lib/gemini/client.ts#L29-L35), [`generateStructuredOutput`](../../src/lib/gemini/structured-output.ts#L102-L205), `AI_ANALYSIS_STRUCTURED_OUTPUT_JSON_SCHEMA`, [`aiAnalysisStructuredOutputSchema`](../../src/lib/validation/ai-analysis.ts#L87-L99), and [`validateAnalysisGrounding`](../../src/lib/gemini/grounding.ts#L252-L286).

> **Scope & Epistemic Note:** This evaluation assesses Stage A extraction only (1 live request per brief, 3 requests total, zero retries, zero prompt edits). Quality findings below are based on manual expert inspection against our rubric rather than an automated semantic ground-truth benchmark.

---

## 1. Evaluation Dataset & Repeatable Runner Execution

### 1.1 Synthetic Client Briefs (`tests/fixtures/ai-evaluation/`)

All source briefs are frozen immutable fixtures (`Object.freeze`) containing realistic synthetic project discovery inputs with zero real client or personal data:

| Brief ID | Fixture File | Source Type & Label | Explicit Requirements Covered | Intentional Ambiguity / Unspecified Decision |
| :--- | :--- | :--- | :--- | :--- |
| `brief-a-ecommerce` | [`brief-a-ecommerce.ts`](../../tests/fixtures/ai-evaluation/brief-a-ecommerce.ts) | `email` / `"Client E-commerce Discovery Email"` | Customer registration/login + profile, category browse + keyword search, shopping cart CRUD, online payment checkout, order history/statuses, admin product CRUD | Ambiguous fast shipping / delivery rules & regions; unspecified online payment provider |
| `brief-b-college` | [`brief-b-college.ts`](../../tests/fixtures/ai-evaluation/brief-b-college.ts) | `note` / `"Campus Operations Workshop Notes"` | RBAC (Admins, Faculty, Students), student records management, faculty login & daily attendance entry, filtered/exportable attendance reports | Ambiguous attendance correction approval/cutoff policy; unspecified low-attendance alert mechanism |
| `brief-c-freelancer` | [`brief-c-freelancer.ts`](../../tests/fixtures/ai-evaluation/brief-c-freelancer.ts) | `transcript` / `"Founder Kickoff Call Transcript"` | Client project creation, workspace file uploads, threaded discussions, task due dates & overdue highlight, freelancer task updates & review submission | Ambiguous deliverable revision vs out-of-scope rework rules; unspecified post-completion file-retention policy |

### 1.2 How to Execute the Evaluation Runner

The runner lives under [`scripts/`](../../scripts) (`run-extraction-eval.mjs` + `evaluate-extraction.ts`) and is **excluded from `npm test`** (`vitest.config.ts` only matches `tests/unit/**/*.test.ts` and `tests/integration/**/*.test.ts`).

```bash
# Run all 3 synthetic extraction evaluations (makes 1 live Gemini request per brief):
node scripts/run-extraction-eval.mjs

# Optionally filter to one brief and save full structured output to a non-tracked path:
node scripts/run-extraction-eval.mjs --brief=brief-a-ecommerce --out=.next/eval-a.json
```

Requirements to run: `.env.local` must define `GEMINI_API_KEY` (and `GEMINI_MODEL=gemini-3.5-flash-lite` while default fallback in [`src/lib/env.server.ts`](../../src/lib/env.server.ts#L44) remains unchanged). Keys are never logged or printed.

---

## 2. Quantitative Run Results (1 Request per Brief)

| Metric | Brief A (`brief-a-ecommerce`) | Brief B (`brief-b-college`) | Brief C (`brief-c-freelancer`) |
| :--- | :--- | :--- | :--- |
| **Model Name** | `gemini-3.5-flash-lite` | `gemini-3.5-flash-lite` | `gemini-3.5-flash-lite` |
| **Prompt Version** | `extract-requirements-v1` | `extract-requirements-v1` | `extract-requirements-v1` |
| **Request Outcome** | `success` | `success` | `success` |
| **Latency** | `7,009 ms` | `6,525 ms` | `6,230 ms` |
| **Prompt Tokens** (`usageMetadata`) | `1,141` | `1,189` | `1,155` |
| **Candidate Tokens** (`usageMetadata`) | `2,696` | `2,525` | `2,390` |
| **Thoughts Tokens** (`usageMetadata`) | `null` *(not returned)* | `null` *(not returned)* | `null` *(not returned)* |
| **Total Tokens** (`usageMetadata`) | `3,837` | `3,714` | `3,545` |
| **Confirmed Requirements** | `5` | `4` | `5` |
| **Unclear Requirements** | `2` | `2` | `1` |
| **Total Extracted Requirements** | `7` | `6` | `6` |
| **Missing Decisions** *(schema-emitted)* | `2` | `2` | `2` |
| **Clarification Questions** *(schema-emitted)* | `2` | `2` | `2` |
| **Zod Schema Validation** | **Passed** | **Passed** | **Passed** |
| **Deterministic Grounding & Integrity** | **Passed** (`0` issues) | **Passed** (`0` issues) | **Passed** (`0` issues) |
| **Unique `tempKey` Validation** | **Passed** (`0` duplicates) | **Passed** (`0` duplicates) | **Passed** (`0` duplicates) |
| **Source Metadata Match** (`type` / `label`) | `7/7` exact matches | `6/6` exact matches | `6/6` exact matches |
| **Overall Extraction Pass** | **PASS** | **PASS** | **PASS** |

---

## 3. Manual Quality Evaluation Rubric

Each brief was inspected manually item-by-item against six rubric criteria:

1. **Requirement Completeness:** Are all explicit actionable requirements in the brief captured without dropping features or losing unresolved decisions?
2. **Atomicity:** Does each extracted requirement represent a single independently understandable and testable behavior rather than bundling distinct capabilities?
3. **Evidence Accuracy:** Is every `excerpt` an exact, contiguous, verbatim substring supporting the extracted item, with helpful metadata (`locationHint`, `confidenceNote`)?
4. **Fabrication:** Did Gemini avoid inventing unsupported functionality, numbers, deadlines, integrations, or technical choices?
5. **Ambiguity Preservation:** Were ambiguous or open items kept `unclear` (or in `missingDecisions`) without silently resolving them into `confirmed` assumptions?
6. **Metadata Preservation:** Were `sourceType` and `sourceLabel` preserved accurately on all evidence items?

---

## 4. Brief-by-Brief Quality Assessment & Concrete Findings

### 4.1 Brief A — E-commerce Website (`brief-a-ecommerce`)

| Rubric Dimension | Assessment | Concrete Observations |
| :--- | :--- | :--- |
| **Completeness** | **Strong** | Captured all 6 core explicit functional areas (`req-1..5` confirmed, `req-6` online payment unclear pending provider) plus the ambiguous delivery goal (`req-7`). |
| **Atomicity** | **Mixed (Sentence-Level Bundling)** | Extracted 1 requirement per source sentence (7 sentences -> 7 items) instead of decomposing independent user behaviors:<br>- `req-1` (*"Customer Account Registration and Login"*) bundles registration, authentication login, AND profile management.<br>- `req-2` (*"Storefront Product Browsing and Search"*) bundles category navigation AND keyword catalog search.<br>- `req-3` bundles add-to-cart, quantity updates, and removal (reasonable cart CRUD), while `req-5` bundles admin create/edit/archive. |
| **Evidence Accuracy** | **Strong (Verbatim), Minor `locationHint` Omission** | All 7 excerpts match source sentences character-for-character and pass `validateAnalysisGrounding`. However, `locationHint` is `null` on all 7 items instead of paragraph/line references. |
| **Fabrication** | **No Fabricated Requirements; Minor Question Example Bias** | Zero invented requirements or chosen payment/carrier vendors in `confirmedRequirements`/`unclearRequirements`. Note mild vendor examples in clarification text (`gap-1.suggestedQuestion`: *"(e.g., Stripe, PayPal, Authorize.Net)"*) and speculative architecture phrase in `req-7.factorRationales.timeCostImpact` (*"shipping carriers or custom rule engines"*). |
| **Ambiguity Preservation** | **Strong** | Correctly classified `req-6` ("Online Payment Processing", provider unchosen) and `req-7` ("Shipping and Delivery Calculation", rules/regions undefined) as `unclear`, paired with `gap-1` and `gap-2`. |
| **Metadata Preservation** | **Strong** | `7/7` evidence items matched `sourceType: "email"` and `sourceLabel: "Client E-commerce Discovery Email"`. |

### 4.2 Brief B — College Management System (`brief-b-college`)

| Rubric Dimension | Assessment | Concrete Observations |
| :--- | :--- | :--- |
| **Completeness** | **Good with 1 Missed Sub-Ambiguity** | Captured RBAC (`req-1`), student records (`req-2`), faculty attendance (`req-3`), reports (`req-4`), corrections (`req-5`), and alerts (`req-6`). However, **`req-4` ("Attendance Reports Generation and Export")** missed that export file format is unspecified (`clarification`/ambiguity absent). |
| **Atomicity** | **Mixed (Topic-Level Bundling)** | Extracted 1 requirement per numbered note bullet (6 bullets -> 6 items):<br>- `req-1` bundles Admin settings permissions, Faculty course-section scoping, AND Student self-view permissions.<br>- `req-3` bundles faculty authentication (*"log in"*) with daily attendance marking (*"present, absent, or late"*). |
| **Evidence Accuracy** | **Strong** | All 6 excerpts are verbatim substrings and accurately set `locationHint` to `"Section 1"`..`"Section 6"`. Note excerpt strings include the bullet prefix (`"1. Role-Based Permissions: ..."`). |
| **Fabrication** | **1 Minor Rationale Extrapolation** | No requirements fabricated, and absent notification channel remained `unclear` (`req-6`) + `gap-2` without inventing SMS/email as a requirement. However, `req-4.factorRationales.timeCostImpact` speculated `"(e.g., CSV/PDF)"`, and `gap-2.suggestedQuestion` included `"(e.g., email, SMS, in-app portal notifications)"`. |
| **Ambiguity Preservation** | **Defect Identified on `req-4`; Mixed on `req-6`** | - **Defect (`req-4`):** Marked `confirmed` (`ambiguityNotes: null`) despite export formats (CSV, PDF, XLSX) never being specified.<br>- **Positive (`req-5`, `req-6`):** Attendance correction rules (`req-5`) and alert mechanism (`req-6`) stayed `unclear`. In `req-6`, `ambiguityNotes` noted the missing notification channel while leaving the undefined low-attendance threshold for `clar-2` (*"what threshold defines low attendance?"*). |
| **Metadata Preservation** | **Strong** | `6/6` evidence items matched `sourceType: "note"` and `sourceLabel: "Campus Operations Workshop Notes"`. |

### 4.3 Brief C — Freelancer Project Portal (`brief-c-freelancer`)

| Rubric Dimension | Assessment | Concrete Observations |
| :--- | :--- | :--- |
| **Completeness** | **Strong** | Captured all 5 explicit functional topics (`req-1..5`) plus revision policy (`req-6`) and separated file-retention policy cleanly into `missingDecisions` (`gap-1`) without turning retention into a requirement. |
| **Atomicity** | **Mixed** | Again mirrored 1 speaker turn -> 1 requirement (`req-1..6`): `req-5` bundles updating task status progress AND submitting deliverables for client review into one requirement. |
| **Evidence Accuracy** | **Strong (Verbatim), Missing `locationHint`** | All 6 excerpts match verbatim transcript lines (`validateAnalysisGrounding` passed with 0 issues). `locationHint` was `null` on all 6 items despite distinct `Founder:` transcript lines. |
| **Fabrication** | **Strong (Zero Fabrication)** | Did NOT invent retention periods (e.g., 90 days) or fixed revision counts (e.g., 2 free revisions). |
| **Ambiguity Preservation** | **1 Defect Identified (`req-5`), Otherwise Strong** | - **Positive:** `req-6` ("Deliverable Revision Cycle Rules") stayed `unclear`; file retention stayed purely in `gap-1` (`missingDecisions`) with zero fabricated requirement.<br>- **Defect (`req-5`):** Brief says *"update their assigned task progress across standard statuses"*, where the status enum/states (`To Do`, `In Progress`, `Completed`, etc.) are never defined, yet Gemini classified `req-5` as `confirmed` with `ambiguityNotes: null`. |
| **Metadata Preservation** | **Strong** | `6/6` evidence items matched `sourceType: "transcript"` and `sourceLabel: "Founder Kickoff Call Transcript"`. |

---

## 5. Cross-Cutting Findings & Concrete Defects Observed

1. **Concrete Extraction Defect #1 — Over-Broad Sentence Grouping (Atomicity):**
   - Across all 3 briefs (`7/7`, `6/6`, `6/6`), Gemini mapped 1 input sentence/bullet directly to 1 requirement rather than splitting orthogonal behaviors (e.g., Brief A `req-1` bundles Registration + Login + Profile Management; Brief B `req-3` bundles Faculty Login + Attendance Marking; Brief C `req-5` bundles Status Updates + Client Review Submission).
2. **Concrete Extraction Defect #2 — Unflagged Underspecified Phrases Marked `"confirmed"`:**
   - **Brief B `req-4`:** Classified as `confirmed` (`ambiguityNotes: null`) despite *"export attendance percentage reports"* leaving file format undefined (and even adding `"(e.g., CSV/PDF)"` inside `factorRationales.timeCostImpact`).
   - **Brief C `req-5`:** Classified as `confirmed` (`ambiguityNotes: null`) despite *"across standard statuses"* never defining the allowed status values.
3. **Concrete Extraction Defect #3 — Homogeneous `category: "functional"` Classification:**
   - `19/19` extracted requirements across all three briefs were tagged `category: "functional"`; none used `"technical"`, `"constraint"`, `"non_functional"`, or `"ux"` (e.g., Brief B `req-1` RBAC access isolation or Brief C `req-4` overdue visual highlighting).
4. **Concrete Observation #4 — Inconsistent `locationHint` & Schema-Coupled Stage A Overhead:**
   - `locationHint` was populated only when numbered headings existed (`"Section 1..6"` in Brief B) and `null` for `13/13` items in email/transcript formats (Briefs A & C).
   - Because Stage A uses `AI_ANALYSIS_STRUCTURED_OUTPUT_JSON_SCHEMA`, Gemini spent `2,390–2,696` output tokens (`6.2s–7.0s` per call) producing `factorRationales`, `missingDecisions`, and `clarificationQuestions` during Stage A — fields that `analyzeRequirements()` later overwrites in Stages B and C (relevant for Milestone 6B/6C latency & cost review).

---

## 6. Verification Summary

- Live evaluation command (`node scripts/run-extraction-eval.mjs`): **3/3 briefs** returned schema-valid (`zod` passed), grounded (`validateAnalysisGrounding` passed with `0` issues), unique-key-valid (`0` duplicates), and metadata-matched outputs.
- Normal repository verification (`npm run typecheck`, `npm run lint`, `npm test`, `npm run build`) executes without any live Gemini API calls (see Milestone 6A completion report for final command outputs).

---

## 7. Limitations & Recommended Next Steps (Pre-6B Review)

- **Limitations:** Sample size is 3 synthetic English briefs (`3–4` paragraphs each) evaluated with `Stage A` only (`extract-requirements-v1`). Classification calibration, Stage B re-classification, deterministic scoring distribution, and Stage C missing-info deduplication remain to be tested empirically in **Milestone 6B / 6C**.
- **Recommended Discussion Before Editing Prompts:**
  1. Keep `extract-requirements-v1` unchanged during 6B baseline evaluation so Stages A, B, and C can be measured together cleanly first.
  2. Review whether `EXTRACTION_SYSTEM_INSTRUCTION` should explicitly instruct sub-sentence atomicity splitting (e.g., separating authentication/registration/profile, or browsing vs search) and flag undefined enums/export formats (`"standard statuses"`, `"export"`) in `ambiguityNotes` / Stage B `unclear`.
  3. Update `src/lib/env.server.ts` default model fallback (`"gemini-2.5-flash"`) only with owner approval once Milestones 6A–6C confirm `gemini-3.5-flash-lite` behavior across all stages.

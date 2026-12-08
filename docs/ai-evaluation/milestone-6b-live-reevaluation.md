# Milestone 6B — Live Re-evaluation After Architecture Correction

**Model Evaluated:** `gemini-3.5-flash-lite` (configured via `GEMINI_MODEL` in `.env.local`)  
**Prompt Versions Evaluated:**  
- **Stage A Baseline Input (Frozen 6A):** `extract-requirements-v1` ([`milestone-6a-extractions.json`](../../tests/fixtures/ai-evaluation/milestone-6a-extractions.json), zero Stage A requests made)  
- **Stage B Classification (Live):** `classify-requirements-v2` ([`src/prompts/classify-requirements.ts`](../../src/prompts/classify-requirements.ts))  
- **Stage C Missing Information (Live):** `analyze-missing-info-v2` ([`src/prompts/analyze-missing-info.ts`](../../src/prompts/analyze-missing-info.ts))  
**Orchestration Pipeline:** [`analyzeRequirements`](../../src/lib/ai/analyze-requirements.ts#L469-L622) (Stages B -> C -> Combine -> Stage E Grounding -> Stage D Deterministic Scoring)  
**Execution Timestamp:** `2026-12-05T18:11:07.356Z`

> **Evaluation Scope Note:** Each of the three frozen evaluation briefs was run once through corrected Stages B and C (6 live Gemini calls total, 0 Stage A calls, 0 automatic retries). Original Milestone 6A and 6B baseline reports remain untouched.

---

## 1. Executive Summary Against Acceptance Criteria

| Acceptance Criterion | Expected Outcome | Observed Live Result (`gemini-3.5-flash-lite`) | Status |
| :--- | :--- | :--- | :--- |
| College attendance report export formats (`Brief B req-4`) | Classified as `unclear` | Remained **`confirmed`** (`ambiguityNotes: null`) | **FAIL (False Confirmed)** |
| Freelancer undefined task statuses (`Brief C req-5`) | Classified as `unclear` | Remained **`confirmed`** (`ambiguityNotes: null`) | **FAIL (False Confirmed)** |
| Freelancer file-retention policy (`Brief C`) | Present in `missingDecisions` | Present in both Stage B (`md-1: "File Retention Policy"`) and Stage C (`md-1: "File Retention and Storage Policy"`) | **PASS (Fixed!)** |
| Explicit requirements | Remain `confirmed` | `12/12` genuinely explicit requirements stayed `confirmed` (`0` false downgrades) | **PASS** |
| Original evidence excerpts & source attribution | Verbatim & attributed | `19/19` excerpts unchanged; `0` grounding issues; `0` metadata mismatches | **PASS** |
| Temporary-key & reference integrity | Valid & unique | `0` duplicate `tempKey`s; `0` invalid cross-entity refs | **PASS** |
| Developer approval separation | Always `"pending"` | `19/19` drafts returned `approvalStatus: "pending"`, `approvedBy: null`, `approvedAt: null` | **PASS** |
| Deterministic importance scoring | Authoritative app math | `19/19` weighted scores & priority bands matched `buildImportanceAssessment()` independently | **PASS** |

---

## 2. How to Reproduce This Re-evaluation

[`scripts/run-stage-bc-reeval.mjs`](../../scripts/run-stage-bc-reeval.mjs) + [`scripts/evaluate-stage-bc-reeval.ts`](../../scripts/evaluate-stage-bc-reeval.ts) run Stage B (`classify-requirements-v2`) and Stage C (`analyze-missing-info-v2`) through `analyzeRequirements()` while injecting frozen Milestone 6A outputs for Stage A:

```bash
node scripts/run-stage-bc-reeval.mjs --out=.next/eval-6b-reeval.json
```

---

## 3. Latency, Token Usage & Pipeline Validation Results

*(Token counts captured directly from SDK `response.usageMetadata` per live call; `thoughtsTokenCount` was not returned by SDK for this model/endpoint.)*

| Metric | Brief A (`brief-a-ecommerce`) | Brief B (`brief-b-college`) | Brief C (`brief-c-freelancer`) |
| :--- | :--- | :--- | :--- |
| **Stage B (`classify-requirements-v2`) Outcome** | `success` | `success` | `success` |
| **Stage B Latency** | `7,801 ms` | `7,689 ms` | `5,698 ms` |
| **Stage B Tokens** (`prompt / candidate / total`) | `2,141 / 2,839 / 4,980` | `2,203 / 2,592 / 4,795` | `2,027 / 2,210 / 4,237` |
| **Stage C (`analyze-missing-info-v2`) Outcome** | `success` | `success` | `success` |
| **Stage C Latency** | `7,204 ms` | `6,065 ms` | `6,813 ms` |
| **Stage C Tokens** (`prompt / candidate / total`) | `1,047 / 2,834 / 3,881` | `1,104 / 2,573 / 3,677` | `996 / 2,467 / 3,463` |
| **Combined Live Requests (B + C)** | `2` (`15,005 ms`, `8,861` tok) | `2` (`13,754 ms`, `8,472` tok) | `2` (`12,511 ms`, `7,700` tok) |
| **Combined Zod Schema Check (`finalSchemaCheck`)** | **Passed** | **Passed** | **Passed** |
| **Stage E Grounding & Reference Integrity** | **Passed** (`0` issues) | **Passed** (`0` issues) | **Passed** (`0` issues) |
| **Source Metadata Mismatches** (`type` / `label`) | `0 / 7` items | `0 / 6` items | `0 / 6` items |
| **Rewritten Titles / Descriptions / Excerpts** | `0 / 0 / 0` | `0 / 0 / 0` | `0 / 0 / 0` |
| **All Requirements `approvalStatus: "pending"`** | **Yes** (`7/7`) | **Yes** (`6/6`) | **Yes** (`6/6`) |
| **Deterministic Scoring Verified (`Stage D`)** | **Yes** (`7/7`) | **Yes** (`6/6`) | **Yes** (`6/6`) |

---

## 4. Stage B Classification Changes vs Milestone 6A & 6B Baseline

### 4.1 Classification Transitions & Scoring Refresh (`extract-requirements-v1` -> `classify-requirements-v2`)

Across all 3 briefs, **status transitions were still `0/19`** (`confirmedToUnclear = 0`, `unclearToConfirmed = 0`). However, unlike the `v1` baseline run (which echoed identical Stage A importance scores and `ambiguityNotes` strings verbatim), **`v2` independently re-evaluated factors and rewrote `ambiguityNotes` from the source text** after candidate sanitization:

| Brief | `tempKey` & Title | Status (6A -> `v2` 6B) | 6B Baseline (`v1`) Score | Re-eval (`v2`) Score / Band | Notable Observed `v2` Audit Behavior |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **A** | `req-1` Customer Account Registration and Login | `confirmed -> confirmed` | `6.6` (`high`) | `6.1` (`high`) | Re-scored `dependencyImpact` (`8 -> 6`) |
| **A** | `req-2` Storefront Product Browsing and Search | `confirmed -> confirmed` | `6.75` (`high`) | `7.1` (`high`) | Re-scored `dependencyImpact` (`6 -> 7`), `urgency` (`8 -> 9`) |
| **A** | `req-3` Shopping Cart Management | `confirmed -> confirmed` | `6.35` (`high`) | `7.35` (`high`) | Re-scored independently; explicit behavior preserved |
| **A** | `req-4` Order History and Status Tracking | `confirmed -> confirmed` | `4.25` (`medium`) | `5` (`medium`) | Explicit behavior preserved |
| **A** | `req-5` Admin Product Management Screen | `confirmed -> confirmed` | `6.25` (`high`) | `6.85` (`high`) | Explicit behavior preserved |
| **A** | `req-6` Online Payment Processing | `unclear -> unclear` | `8.25` (`critical`) | `8.5` (`critical`) | Fresh `ambiguityNotes` (*"leaving API integration details and compliance scope undefined"*) |
| **A** | `req-7` Shipping and Delivery Calculation | `unclear -> unclear` | `6.5` (`high`) | `6.75` (`high`) | Fresh `ambiguityNotes`; delivery ambiguity preserved |
| **B** | `req-1` Role-Based Permissions Enforcement | `confirmed -> confirmed` | `8.15` (`critical`) | `7.75` (`high`) | Re-scored `scopeImpact` (`9 -> 8`); explicit permissions preserved |
| **B** | `req-2` Student Record Management and Search | `confirmed -> confirmed` | `6.5` (`high`) | `6.5` (`high`) | Explicit fields preserved |
| **B** | `req-3` Faculty Daily Attendance Entry | `confirmed -> confirmed` | `6.75` (`high`) | `8` (`critical`) | Re-scored (`scopeImpact` 9, `dependency` 8, `urgency` 9) |
| **B** | **`req-4` Attendance Reports Generation and Export** | **`confirmed -> confirmed`** | `6.15` (`high`) | `5.9` (`medium`) | **FAILED Target Check:** Export file formats omitted from source, yet left `confirmed` (`ambiguityNotes: null`); Stage B rationale wrote `"standard export formatting"` |
| **B** | `req-5` Attendance Corrections Workflow | `unclear -> unclear` | `4.5` (`medium`) | `5.4` (`medium`) | Correction approval & window ambiguity preserved |
| **B** | `req-6` Attendance Low-Standing Student Alerts | `unclear -> unclear` | `5.15` (`medium`) | `5.15` (`medium`) | Improved `ambiguityNotes`: added `"exact low-standing threshold percentage"` alongside channel ambiguity |
| **C** | `req-1` Client Project Creation | `confirmed -> confirmed` | `7.4` (`high`) | `7.35` (`high`) | Explicit fields preserved |
| **C** | `req-2` Project File Uploads | `confirmed -> confirmed` | `6.5` (`high`) | `6.5` (`high`) | Explicit upload need preserved (`file retention` kept out of requirements) |
| **C** | `req-3` Threaded Project Discussions | `confirmed -> confirmed` | `5.5` (`medium`) | `5.25` (`medium`) | Explicit feature preserved |
| **C** | `req-4` Task Deadlines and Tracking | `confirmed -> confirmed` | `7` (`high`) | `6.6` (`high`) | Explicit deadline behavior preserved |
| **C** | **`req-5` Freelancer Task Status Updates and Submission** | **`confirmed -> confirmed`** | `7.25` (`high`) | `7.5` (`high`) | **FAILED Target Check:** Source phrase `"across standard statuses"` defines zero status values, yet left `confirmed` (`ambiguityNotes: null`) |
| **C** | `req-6` Deliverable Revision Cycle Rules | `unclear -> unclear` | `6.15` (`high`) | `5.9` (`medium`) | Revision vs rework ambiguity preserved |

---

## 5. Stage C Missing-Information & Clarification Results (`analyze-missing-info-v2`)

Providing attributed original source text and Stage B's classified requirements enabled Stage C (and even Stage B!) to recover and cleanly link every intended missing decision without fabricating fake requirements or evidence:

| Brief | Stage C Missing Decisions (`tempKey`, `title`, `severity`, linked reqs) | Stage C Clarification Questions (`tempKey` -> `missingDecision` / `req`) | Validation Verdict |
| :--- | :--- | :--- | :--- |
| **Brief A** | - `md-1`: *Selection of Online Payment Provider* (`high`, `["req-6"]`)<br>- `md-2`: *Shipping Calculation Rules and Supported Regions* (`medium`, `["req-7"]`) | - `cq-1` -> `md-1` + `req-6`<br>- `cq-2` -> `md-2` + `req-7` | All payment & shipping gaps preserved accurately; valid refs |
| **Brief B** | - `md-1`: *Attendance Correction Approval Policy and Time Windows* (`high`, `["req-5"]`)<br>- `md-2`: *Low-Standing Attendance Threshold and Communication Channels* (`medium`, `["req-6"]`) | - `cq-1` -> `md-1` + `req-5`<br>- `cq-2` -> `md-2` + `req-6` | Both college gaps preserved; `md-2` captured percentage threshold too |
| **Brief C** | - `md-1`: **File Retention and Storage Policy** (`medium`, `["req-2"]`)<br>- `md-2`: *Deliverable Revision Limits and Scope Policy* (`high`, `["req-5", "req-6"]`) | - `cq-1` -> `md-1` + `req-2`<br>- `cq-2` -> `md-2` + `req-6` | **Recovered `File Retention and Storage Policy`** cleanly in both Stage B (`md-1`) and Stage C (`md-1`); zero fabricated requirement |

---

## 6. Observed Additions, Omissions, Speculations & Pipeline Quirks

1. **Two Persistent False Confirmed Misses (`Brief B req-4`, `Brief C req-5`):**
   - Even after stripping Stage A `classification`, `importanceFactors`, `factorRationales`, and `ambiguityNotes` and supplying full source text plus explicit prompt guidance on export formats and `"standard statuses"`, `gemini-3.5-flash-lite` still rationalized *"export attendance percentage reports"* as `"standard export formatting"` and *"across standard statuses"* as clear enough for `"confirmed"`.
   - Unlike explicit hedge statements (`"have not chosen"`, `"we still need to work out"`, `"feels fuzzy"`), implicit unspecified nouns (`"export"`, `"standard statuses"`) were NOT downgraded without either (a) a stronger few-shot/checklist audit pattern or (b) a more capable reasoning model / explicit confirmation-criteria verification step.
2. **Illustrative Vendor/Numeric Examples in Clarification Copy (Mild Speculation):**
   - `Brief A req-6.ambiguityNotes`, `md-1`, and `cq-1` inserted illustrative gateway names `"(e.g., Stripe, PayPal, etc.)"`.
   - `Brief C cq-1` added unstated retention examples: *"For example, should files be kept indefinitely, deleted after 90 days, or moved to cold storage?"*
   - Note: Neither became a fabricated requirement, though client-facing questions with concrete numeric anchors (`90 days`) could nudge stakeholders if stricter neutrality is desired.
3. **Stage C Side-Output Mutation & Cost Overhead:**
   - Because Stage C uses `AI_ANALYSIS_STRUCTURED_OUTPUT_JSON_SCHEMA`, Gemini regenerated `confirmedRequirements` and `unclearRequirements` (`2,467–2,834` output tokens per Stage C call). Inside `stageCRawOutput` (which `analyzeRequirements()` intentionally discards in favor of Stage B's requirements), Gemini even shifted `Brief A req-6.category` to `"technical"` and truncated `Brief B req-1.evidence[0].excerpt`! Stage B->E->D preservation prevented that drift from reaching final output, while highlighting future Stage C schema-splitting savings.
4. **Category Uniformity Remaining in Stage B:**
   - Stage B kept `category: "functional"` on `19/19` requirements (`0` `"technical"`, `"constraint"`, or `"ux"` tags).
5. **Cross-Linking Addition in `Brief C md-2`:**
   - Stage C linked `md-2` (*Deliverable Revision Limits and Scope Policy*) to `["req-5", "req-6"]` (linking both freelancer submission and revision rules), which remained valid under Stage E reference integrity checks.

---

## 7. Next-Step Conclusion (Stopped for Review)

The Stage B + Stage C architectural correction **resolved the `File Retention` omission completely**, broke Stage A factor/ambiguity copying, preserved 100% verbatim grounding/metadata integrity, and proved deterministic Stage D scoring and `"pending"` developer approval enforcement live. However, `gemini-3.5-flash-lite` under `classify-requirements-v2` still left **implicit underspecifications (`Brief B req-4` export format, `Brief C req-5` undefined status enum)** in `confirmedRequirements`.

Stopped here for owner review before making any further prompt edits, model changes, or Milestone 6C work.

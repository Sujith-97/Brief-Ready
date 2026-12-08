# BriefReady — Milestone 6C Pre-Live Integrity & Metadata Corrections

## 1. Strict Stage C Runtime Validation & Shared Contract Coordination

### Root Cause
Previously, `aiMissingInfoStageOutputSchema` in [`src/lib/ai/analyze-requirements.ts`](../../src/lib/ai/analyze-requirements.ts) used non-strict Zod objects (`aiMissingDecisionSchema`, `aiClarificationQuestionSchema`, and an un-strict outer `z.object(...)`). As a result:
- Unexpected top-level Stage C properties (such as regenerated requirement arrays) or unexpected properties on `missingDecisions[]` / `clarificationQuestions[]` could be silently stripped instead of rejected when parsed.
- Running `aiAnalysisStructuredOutputSchema.parse(combinedOutput)` before Stage E grounding silently stripped runtime unexpected properties like `missingDecisions[].evidence`, masking `FABRICATED_MISSING_DECISION_EVIDENCE` when Stage C payloads bypassed Gemini JSON Schema (`additionalProperties: false`).

### Contract Inspection & Null Handling
- Backend-owned [`AiMissingDecision`](../../src/types/ai.ts#L34-L42), [`aiMissingDecisionSchema`](../../src/lib/validation/ai-analysis.ts#L63-L71), and AI JSON Schema `MISSING_DECISIONS_ARRAY_JSON_SCHEMA` (`additionalProperties: false`) do **not** declare any `evidence` property (neither array nor `null`).
- Defensive runtime check [`validateMissingDecisionsIntegrity`](../../src/lib/gemini/grounding.ts#L135-L153) remains untouched for standalone grounding validation (where explicit `evidence: null` is tolerated as covered in [`ai-grounding.test.ts`](../../tests/unit/ai-grounding.test.ts#L375-L383)).
- In Stage C production validation (`aiStageCMissingDecisionSchema`, `aiStageCClarificationQuestionSchema`, `aiMissingInfoStageOutputSchema`, all `.strict()`), any unexpected property—including `evidence: null` and non-null `evidence`—fails closed cleanly rather than being silently stripped. Within [`analyzeRequirements`](../../src/lib/ai/analyze-requirements.ts), `validateMissingDecisionsIntegrity` also runs on raw Stage C `missingDecisions` before Zod parsing so non-null fabricated evidence injected through custom mocks still throws `GeminiGroundingError` (`FABRICATED_MISSING_DECISION_EVIDENCE`) fail-closed.

### Backend Contract Coordination Note
Backend-owned [`src/lib/validation/ai-analysis.ts`](../../src/lib/validation/ai-analysis.ts) was preserved untouched. For symmetric runtime strictness in canonical schema re-validation outside the AI service, coordinate with the backend owner to evaluate adding `.strict()` to `aiMissingDecisionSchema`, `aiClarificationQuestionSchema`, and `aiAnalysisStructuredOutputSchema` (taking care only if backend callers pass stripped wrapper fields).

---

## 2. Model Reporting Correction (`resolvedModel`)

Previously, [`analyzeRequirements`](../../src/lib/ai/analyze-requirements.ts#L668-L671) fell back to hardcoded `"gemini-2.5-flash"` when `stageBOutput.modelMetadata?.model` and `dependencies.model` were omitted—even though [`generateStructuredOutput`](../../src/lib/gemini/structured-output.ts#L106-L107) resolves the active model via [`requireGeminiClient`](../../src/lib/gemini/client.ts#L29-L35) -> `getServerEnv().geminiModel`.

Updated `resolvedModel` fallback to `getServerEnv().geminiModel` so `result.modelMetadata.model` and `result.structuredOutput.modelMetadata?.model` accurately report `GEMINI_MODEL` (e.g., `gemini-3.5-flash-lite`) or default `"gemini-2.5-flash"` when unset, while preserving explicit `dependencies.model` overrides (including evaluation runner configuration).

---

## 3. Multi-Source Temporary-Key Collision (Follow-Up Task)

### Exact Collision Scenario
In [`analyzeRequirements`](../../src/lib/ai/analyze-requirements.ts#L571-L619):
1. When `sources.length >= 2` (for example, Source 1 `"Kickoff Discovery Call"` and Source 2 `"Client Follow-up Email"`), Stage A runs `buildRequirementExtractionPromptParts` per source independently.
2. Under `extract-requirements-v1` (*"Assign unique deterministic temporary keys (e.g., req-1, req-2...)"*), Source 1 and Source 2 will typically both assign `req-1`, `req-2`, etc.
3. Stage A appends all items verbatim (`[...stageAConfirmed, ...stageAUnclear]`), passing duplicate `tempKey` strings into Stage B's `<untrusted_candidates>`.
4. Stage B (`classify-requirements-v4`) instructs *"Preserve every candidate's original tempKey"*. Either Stage B preserves both `req-1` keys (triggering fail-closed `DUPLICATE_REQUIREMENT_TEMP_KEY` in `validateClassificationStageReferences` / Stage E grounding) or Stage B drops/renumbers one candidate, breaking `req-1` provenance alignment.

### Scope Confirmation & Separate Follow-Up Task
- **Milestone 6C fixtures unaffected:** `brief-a-ecommerce`, `brief-b-college`, and `brief-c-freelancer` are all single-source briefs (`sources.length === 1`), so Stage A executes once per brief and zero cross-source `tempKey` collision can occur.
- **Follow-up task (deferred from this correction):** Implement deterministic source-aware key normalization right after the Stage A extraction loop (e.g., scoping or sequentially renumbering multi-source Stage A keys `req-1..req-N` before Stage B serialization when `sources.length > 1`), without weakening downstream reference integrity checks.

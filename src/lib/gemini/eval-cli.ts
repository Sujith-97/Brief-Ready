import { GoogleGenAI } from "@google/genai";
import { buildRequirementExtractionPrompt } from "@/prompts";
import {
  evaluateScenarioOutput,
  runOfflineEvaluationSuite,
  type EvaluationSuiteSummary,
} from "./evaluation";
import { SYNTHETIC_SCENARIO_FIXTURES } from "./fixtures/synthetic-scenarios";

function formatPercent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function printSummary(summary: EvaluationSuiteSummary): void {
  console.log(`\n=== BriefReady AI Evaluation Harness (${summary.mode}) ===`);
  console.log(`Evaluated at: ${summary.evaluatedAt}`);
  console.log(`Scenarios: ${summary.scenarioCount} (all SYNTHETIC)`);
  console.log(`Zod Schema-Valid Rate:       ${formatPercent(summary.schemaValidRate)}`);
  console.log(`Extraction Completeness:     ${formatPercent(summary.avgExtractionCompleteness)}`);
  console.log(`Evidence Correctness:        ${formatPercent(summary.avgEvidenceCorrectness)}`);
  console.log(`Unsupported/Invented Items:  ${summary.totalUnsupportedItems}`);
  console.log(`Classification Quality:      ${formatPercent(summary.avgClassificationQuality)}`);
  console.log(`Missing-Decision Relevance:  ${formatPercent(summary.avgMissingDecisionRelevance)}`);
  console.log(`Question Usefulness:         ${formatPercent(summary.avgQuestionUsefulness)}`);
  console.log(
    `Adversarial Cases Rejected:  ${summary.adversarialRejectedCount}/${summary.adversarialTotalCount}`,
  );
  console.log("\nPer-scenario breakdown:");
  for (const s of summary.scenarios) {
    const flags = s.humanReviewFlags.map((f) => f.type).join(", ") || "none";
    console.log(
      `  - ${s.scenarioId} [${s.scenarioType}]: schema=${s.schemaValid} consistency=${s.consistencyValid} completeness=${formatPercent(s.extractionCompleteness)} evidence=${formatPercent(s.evidenceCorrectness)} unsupported=${s.unsupportedItemCount} classification=${formatPercent(s.classificationQuality)} missing=${formatPercent(s.missingDecisionRelevance)} questions=${formatPercent(s.questionUsefulness)} flags=[${flags}]`,
    );
  }
}

async function runLiveEvaluation(): Promise<number> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey.startsWith("your-")) {
    console.log(
      "LIVE_EVAL_SKIPPED: GEMINI_API_KEY is not configured. Set GEMINI_API_KEY in .env.local to run live Gemini schema evaluation.",
    );
    return process.argv.includes("--require-live") ? 1 : 0;
  }

  const model = process.env.GEMINI_MODEL?.trim() || "gemini-2.5-flash";
  const ai = new GoogleGenAI({ apiKey });

  const results = [];
  for (const fixture of SYNTHETIC_SCENARIO_FIXTURES) {
    const prompt = [
      buildRequirementExtractionPrompt({
        projectName: fixture.projectName,
        sourceLabel: fixture.sourceLabel,
        sourceType: fixture.sourceType,
        sourceText: fixture.sourceText,
      }),
      "",
      "Return valid JSON matching AiAnalysisStructuredOutput with keys: analysisSummary, confirmedRequirements, unclearRequirements, missingDecisions, clarificationQuestions.",
    ].join("\n");

    const response = await ai.models.generateContent({
      model,
      contents: prompt,
      config: { responseMimeType: "application/json" },
    });

    let parsedJson: unknown = response.text ?? "";
    if (typeof parsedJson === "string") {
      try {
        parsedJson = JSON.parse(parsedJson);
      } catch {
        // Keep raw string so evaluateScenarioOutput records Zod schema failure honestly.
      }
    }
    results.push(evaluateScenarioOutput(fixture, parsedJson));
  }

  const avg = (vals: number[]) =>
    vals.length === 0
      ? 0
      : Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 100) / 100;

  const summary: EvaluationSuiteSummary = {
    mode: "live-gemini",
    evaluatedAt: new Date().toISOString(),
    scenarioCount: results.length,
    schemaValidRate: avg(results.map((r) => (r.schemaValid ? 1 : 0))),
    avgExtractionCompleteness: avg(results.map((r) => r.extractionCompleteness)),
    avgEvidenceCorrectness: avg(results.map((r) => r.evidenceCorrectness)),
    totalUnsupportedItems: results.reduce((s, r) => s + r.unsupportedItemCount, 0),
    avgClassificationQuality: avg(results.map((r) => r.classificationQuality)),
    avgMissingDecisionRelevance: avg(
      results.map((r) => r.missingDecisionRelevance),
    ),
    avgQuestionUsefulness: avg(results.map((r) => r.questionUsefulness)),
    adversarialRejectedCount: 0,
    adversarialTotalCount: 0,
    scenarios: results,
  };

  printSummary(summary);
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify(summary, null, 2));
  }
  return summary.schemaValidRate === 1 ? 0 : 1;
}

async function main(): Promise<void> {
  if (process.argv.includes("--live")) {
    const code = await runLiveEvaluation();
    process.exit(code);
  }

  const summary = runOfflineEvaluationSuite();
  printSummary(summary);
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify(summary, null, 2));
  }

  const passed =
    summary.schemaValidRate === 1 &&
    summary.avgExtractionCompleteness === 1 &&
    summary.avgEvidenceCorrectness === 1 &&
    summary.totalUnsupportedItems === 0 &&
    summary.avgClassificationQuality === 1 &&
    summary.avgMissingDecisionRelevance === 1 &&
    summary.avgQuestionUsefulness === 1 &&
    summary.adversarialRejectedCount === summary.adversarialTotalCount &&
    summary.scenarios.every((s) => s.consistencyValid);

  process.exit(passed ? 0 : 1);
}

void main();

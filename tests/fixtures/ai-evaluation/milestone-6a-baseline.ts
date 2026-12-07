import type { AiAnalysisStructuredOutput } from "@/types";
import baselineJson from "./milestone-6a-extractions.json";

export interface Milestone6ABaselineEntry {
  readonly briefId: string;
  readonly modelName: string;
  readonly promptVersion: string;
  readonly executedAt: string;
  readonly extractedOutput: AiAnalysisStructuredOutput;
}

const typedBaseline = baselineJson as Record<string, Milestone6ABaselineEntry>;

export const MILESTONE_6A_EXTRACTION_BASELINE: Readonly<
  Record<string, Milestone6ABaselineEntry>
> = Object.freeze(typedBaseline);

import type { SourceType } from "@/types";

export interface EvaluationBriefFixture {
  readonly briefId: string;
  readonly projectName: string;
  readonly briefTitle: string;
  readonly sourceLabel: string;
  readonly sourceType: SourceType;
  readonly sourceText: string;
  readonly expectedSignals: {
    readonly explicitFunctionalItems: readonly string[];
    readonly intentionalAmbiguities: readonly string[];
    readonly unspecifiedDecisions: readonly string[];
  };
}

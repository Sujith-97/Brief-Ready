import { BRIEF_A_ECOMMERCE } from "./brief-a-ecommerce";
import { BRIEF_B_COLLEGE } from "./brief-b-college";
import { BRIEF_C_FREELANCER } from "./brief-c-freelancer";
import type { EvaluationBriefFixture } from "./types";

export * from "./types";
export * from "./milestone-6a-baseline";
export { BRIEF_A_ECOMMERCE, BRIEF_B_COLLEGE, BRIEF_C_FREELANCER };

export const EVALUATION_BRIEFS: readonly EvaluationBriefFixture[] = Object.freeze(
  [BRIEF_A_ECOMMERCE, BRIEF_B_COLLEGE, BRIEF_C_FREELANCER],
);

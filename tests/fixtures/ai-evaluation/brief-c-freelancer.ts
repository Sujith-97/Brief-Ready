import type { EvaluationBriefFixture } from "./types";

export const BRIEF_C_FREELANCER: EvaluationBriefFixture = Object.freeze({
  briefId: "brief-c-freelancer",
  projectName: "StudioBridge Freelancer Portal",
  briefTitle: "Brief C — Freelancer Project Portal",
  sourceLabel: "Founder Kickoff Call Transcript",
  sourceType: "transcript",
  sourceText: [
    "Founder: We need a clean project portal where our clients collaborate directly with assigned freelancers.",
    "Founder: Clients must be able to create a new project with a project title, brief description, and overall target deadline.",
    "Founder: Inside a project workspace, both clients and freelancers need to upload files such as design assets and project documents.",
    "Founder: Each project also needs a project discussion area where participants can post threaded comments and reply to questions.",
    "Founder: Tasks inside each project must support explicit deadlines and display upcoming or overdue due dates.",
    "Founder: Freelancers must be able to update their assigned task progress across standard statuses and submit work for client review.",
    "Founder: For revisions, clients should get a fair revision cycle on deliverables before final sign-off, though what counts as a normal revision versus out-of-scope rework still feels fuzzy.",
    "Founder: We also know files will accumulate over time, and we have not decided on a file-retention policy for how long uploads are kept after a project finishes.",
  ].join("\n"),
  expectedSignals: Object.freeze({
    explicitFunctionalItems: [
      "Client project creation (title, brief description, target deadline)",
      "Client and freelancer file uploads in project workspace",
      "Threaded project discussions with comments and replies",
      "Task deadlines displaying upcoming and overdue due dates",
      "Freelancer task progress updates and submission for review",
    ],
    intentionalAmbiguities: [
      "Ambiguous revision policy ('fair revision cycle', fuzzy boundary between normal revision and out-of-scope rework)",
    ],
    unspecifiedDecisions: [
      "Post-completion file-retention policy",
    ],
  }),
});

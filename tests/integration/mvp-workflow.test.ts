import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  apiConfigurationError,
  apiForbidden,
  apiUnauthorized,
} from "@/lib/api/response";
import { assertResourceOwnership } from "@/lib/auth/session";
import { SYNTHETIC_SCENARIO_FIXTURES } from "@/lib/gemini/fixtures/synthetic-scenarios";
import { evaluateStarterReadiness } from "@/lib/scoring/readiness";
import { POST as runAnalysis } from "@/app/api/analysis/route";
import {
  GET as getBrief,
  PATCH as updateBriefSection,
  POST as generateBrief,
} from "@/app/api/brief/route";
import {
  GET as listClarifications,
  PATCH as reviewClarification,
  POST as postClarification,
} from "@/app/api/clarifications/route";
import {
  GET as getProjectById,
  PATCH as updateProjectById,
} from "@/app/api/projects/[projectId]/route";
import {
  GET as listProjects,
  POST as createProject,
} from "@/app/api/projects/route";
import {
  GET as getReadiness,
  POST as postReadiness,
} from "@/app/api/readiness/route";
import {
  GET as listRequirements,
  PATCH as updateRequirementApproval,
} from "@/app/api/requirements/route";
import {
  GET as listTasks,
  PATCH as updateTask,
  POST as createTask,
} from "@/app/api/tasks/route";
import { DomainInvariantError } from "@/services";

const mockRequireAuthenticatedUser = vi.fn();

const mockProjectService = {
  listProjects: vi.fn(),
  getProjectById: vi.fn(),
  createProject: vi.fn(),
  updateProject: vi.fn(),
};
const mockExtractionService = {
  extract: vi.fn(),
};
const mockRequirementService = {
  listByProject: vi.fn(),
  listMissingInfoByProject: vi.fn(),
  updateApprovalStatus: vi.fn(),
};
const mockClarificationService = {
  listByProject: vi.fn(),
  createQuestion: vi.fn(),
  submitResponse: vi.fn(),
  reviewResponse: vi.fn(),
};
const mockBriefService = {
  getLatestBrief: vi.fn(),
  generateBrief: vi.fn(),
  updateSection: vi.fn(),
};
const mockChecklistService = {
  listByProject: vi.fn(),
  createTask: vi.fn(),
  updateTask: vi.fn(),
};
const mockReadinessService = {
  assessProject: vi.fn(),
};

vi.mock("@/lib/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/session")>();
  return {
    ...actual,
    requireAuthenticatedUser: () => mockRequireAuthenticatedUser(),
  };
});

vi.mock("@/services", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services")>();
  return {
    ...actual,
    projectService: mockProjectService,
    requirementExtractionService: mockExtractionService,
    requirementService: mockRequirementService,
    clarificationService: mockClarificationService,
    briefService: mockBriefService,
    checklistService: mockChecklistService,
    readinessService: mockReadinessService,
  };
});

const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const REQ_ID = "22222222-2222-4222-8222-222222222222";
const QUESTION_ID = "33333333-3333-4333-8333-333333333333";
const RESPONSE_ID = "44444444-4444-4444-8444-444444444444";
const BRIEF_ID = "55555555-5555-4555-8555-555555555555";
const SECTION_ID = "66666666-6666-4666-8666-666666666666";
const TASK_ID = "77777777-7777-4777-8777-777777777777";
const NOW = "2026-12-06T12:00:00.000Z";

function jsonReq(url: string, method: string, body?: unknown): Request {
  return new Request(url, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

describe("MVP API routes end-to-end integration (mocked services)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireAuthenticatedUser.mockResolvedValue({
      ok: true,
      user: { id: USER_A },
    });
  });

  it("handles Project CRUD: POST, GET list, GET by ID, PATCH by ID, and 404", async () => {
    const syntheticProject = {
      id: PROJECT_ID,
      ownerId: USER_A,
      name: "[SYNTHETIC] Acme Portal",
      clientName: "Acme Synthetic Corp",
      summary: "Synthetic test project",
      rawInputText: SYNTHETIC_SCENARIO_FIXTURES[0]!.sourceText,
      status: "draft" as const,
      readinessScore: null,
      createdAt: NOW,
      updatedAt: NOW,
    };

    mockProjectService.createProject.mockResolvedValue(syntheticProject);
    mockProjectService.listProjects.mockResolvedValue([syntheticProject]);
    mockProjectService.getProjectById
      .mockResolvedValueOnce(syntheticProject)
      .mockResolvedValueOnce(null);
    mockProjectService.updateProject.mockResolvedValue({
      ...syntheticProject,
      status: "in_review",
    });

    const createRes = await createProject(
      jsonReq("http://localhost/api/projects", "POST", {
        name: "[SYNTHETIC] Acme Portal",
        clientName: "Acme Synthetic Corp",
        summary: "Synthetic test project",
        rawInputText: SYNTHETIC_SCENARIO_FIXTURES[0]!.sourceText,
      }),
    );
    expect(createRes.status).toBe(201);
    const createdJson = (await createRes.json()) as {
      ok: boolean;
      data: { project: typeof syntheticProject };
    };
    expect(createdJson.ok).toBe(true);
    expect(createdJson.data.project.id).toBe(PROJECT_ID);

    const listRes = await listProjects(new Request("http://localhost/api/projects"));
    expect(listRes.status).toBe(200);
    expect(mockProjectService.listProjects).toHaveBeenCalledWith({
      userId: USER_A,
    });

    const getRes = await getProjectById(
      new Request(`http://localhost/api/projects/${PROJECT_ID}`),
      { params: Promise.resolve({ projectId: PROJECT_ID }) },
    );
    expect(getRes.status).toBe(200);

    const notFoundRes = await getProjectById(
      new Request(`http://localhost/api/projects/${PROJECT_ID}`),
      { params: Promise.resolve({ projectId: PROJECT_ID }) },
    );
    expect(notFoundRes.status).toBe(404);

    const patchRes = await updateProjectById(
      jsonReq(`http://localhost/api/projects/${PROJECT_ID}`, "PATCH", {
        status: "in_review",
      }),
      { params: Promise.resolve({ projectId: PROJECT_ID }) },
    );
    expect(patchRes.status).toBe(200);
    const patchJson = (await patchRes.json()) as {
      data: { project: { status: string } };
    };
    expect(patchJson.data.project.status).toBe("in_review");
  });

  it("executes analysis, requirement review actions, clarification lifecycle, brief updates, checklist transitions, and readiness", async () => {
    const fixture = SYNTHETIC_SCENARIO_FIXTURES[1]!;
    mockExtractionService.extract.mockResolvedValue(fixture.mockAiOutput);

    const analysisRes = await runAnalysis(
      jsonReq("http://localhost/api/analysis", "POST", {
        projectId: PROJECT_ID,
        sourceText: fixture.sourceText,
        sourceLabel: fixture.sourceLabel,
        sourceType: fixture.sourceType,
      }),
    );
    expect(analysisRes.status).toBe(200);
    const analysisJson = (await analysisRes.json()) as {
      ok: boolean;
      data: { analysis: typeof fixture.mockAiOutput; triggeredBy: string };
    };
    expect(analysisJson.data.triggeredBy).toBe(USER_A);
    expect(analysisJson.data.analysis.missingDecisions).toHaveLength(2);

    mockRequirementService.listByProject.mockResolvedValue([
      { id: REQ_ID, approvalStatus: "pending" },
    ]);
    mockRequirementService.listMissingInfoByProject.mockResolvedValue([
      { id: "88888888-8888-4888-8888-888888888888", status: "open" },
    ]);

    const reqListRes = await listRequirements(
      new Request(`http://localhost/api/requirements?projectId=${PROJECT_ID}`),
    );
    expect(reqListRes.status).toBe(200);

    for (const status of ["approved", "needs_revision", "rejected"] as const) {
      mockRequirementService.updateApprovalStatus.mockResolvedValueOnce({
        id: REQ_ID,
        approvalStatus: status,
        reviewerNotes: `Developer marked ${status}`,
      });
      const reviewRes = await updateRequirementApproval(
        jsonReq("http://localhost/api/requirements", "PATCH", {
          requirementId: REQ_ID,
          approvalStatus: status,
          reviewerNotes: `Developer marked ${status}`,
        }),
      );
      expect(reviewRes.status).toBe(200);
      const reviewJson = (await reviewRes.json()) as {
        data: { requirement: { approvalStatus: string } };
      };
      expect(reviewJson.data.requirement.approvalStatus).toBe(status);
    }

    // Clarification lifecycle: create -> submit_response (pending_review) -> developer review
    mockClarificationService.createQuestion.mockResolvedValue({
      id: QUESTION_ID,
      projectId: PROJECT_ID,
      status: "draft",
      question: "Which payment gateway is required?",
      responses: [],
    });
    const qRes = await postClarification(
      jsonReq("http://localhost/api/clarifications", "POST", {
        action: "create_question",
        projectId: PROJECT_ID,
        question: "Which payment gateway is required?",
      }),
    );
    expect(qRes.status).toBe(201);

    mockClarificationService.submitResponse.mockResolvedValue({
      id: RESPONSE_ID,
      questionId: QUESTION_ID,
      responseText: "Use Stripe with absorbed fees.",
      reviewStatus: "pending_review",
    });
    const submitRespRes = await postClarification(
      jsonReq("http://localhost/api/clarifications", "POST", {
        action: "submit_response",
        questionId: QUESTION_ID,
        responderName: "Synthetic Client",
        responseText: "Use Stripe with absorbed fees.",
      }),
    );
    expect(submitRespRes.status).toBe(201);
    const submitRespJson = (await submitRespRes.json()) as {
      data: { response: { reviewStatus: string } };
    };
    expect(submitRespJson.data.response.reviewStatus).toBe("pending_review");

    mockClarificationService.reviewResponse.mockResolvedValue({
      id: RESPONSE_ID,
      questionId: QUESTION_ID,
      reviewStatus: "approved",
      reviewedBy: USER_A,
    });
    const reviewClarRes = await reviewClarification(
      jsonReq("http://localhost/api/clarifications", "PATCH", {
        responseId: RESPONSE_ID,
        reviewStatus: "approved",
        reviewNotes: "Verified Stripe choice.",
      }),
    );
    expect(reviewClarRes.status).toBe(200);

    mockClarificationService.listByProject.mockResolvedValue([]);
    const listClarRes = await listClarifications(
      new Request(`http://localhost/api/clarifications?projectId=${PROJECT_ID}`),
    );
    expect(listClarRes.status).toBe(200);

    // Brief generation, read, and To be confirmed section update
    const mockBrief = {
      id: BRIEF_ID,
      projectId: PROJECT_ID,
      version: 1,
      status: "draft",
      title: "Synthetic Brief",
      summary: "Summary",
      sections: [
        {
          id: SECTION_ID,
          key: "open_questions",
          title: "To be confirmed",
          content: "- Hosting region compliance",
          order: 1,
          sourceRequirementIds: [],
        },
      ],
      approvedRequirementIds: [REQ_ID],
      unresolvedMissingInfoIds: ["88888888-8888-4888-8888-888888888888"],
      generatedAt: NOW,
      updatedAt: NOW,
    };
    mockBriefService.generateBrief.mockResolvedValue(mockBrief);
    mockBriefService.getLatestBrief.mockResolvedValue(mockBrief);
    mockBriefService.updateSection.mockResolvedValue(mockBrief);

    expect(
      (
        await generateBrief(
          jsonReq("http://localhost/api/brief", "POST", {
            projectId: PROJECT_ID,
          }),
        )
      ).status,
    ).toBe(201);
    expect(
      (
        await getBrief(
          new Request(`http://localhost/api/brief?projectId=${PROJECT_ID}`),
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await updateBriefSection(
          jsonReq("http://localhost/api/brief", "PATCH", {
            briefId: BRIEF_ID,
            sectionId: SECTION_ID,
            title: "To be confirmed",
            content: "- Hosting region: EU vs US pending confirmation",
          }),
        )
      ).status,
    ).toBe(200);

    // Checklist tasks: create, transition todo -> in_progress -> done, and reject unapproved req (422)
    mockChecklistService.createTask.mockResolvedValueOnce({
      id: TASK_ID,
      projectId: PROJECT_ID,
      requirementId: REQ_ID,
      status: "todo",
    });
    const taskCreateRes = await createTask(
      jsonReq("http://localhost/api/tasks", "POST", {
        projectId: PROJECT_ID,
        requirementId: REQ_ID,
        title: "Implement Stripe billing guard",
      }),
    );
    expect(taskCreateRes.status).toBe(201);

    for (const status of ["in_progress", "done"] as const) {
      mockChecklistService.updateTask.mockResolvedValueOnce({
        id: TASK_ID,
        status,
      });
      const taskPatchRes = await updateTask(
        jsonReq("http://localhost/api/tasks", "PATCH", {
          taskId: TASK_ID,
          status,
        }),
      );
      expect(taskPatchRes.status).toBe(200);
    }

    mockChecklistService.listByProject.mockResolvedValue([]);
    expect(
      (
        await listTasks(
          new Request(`http://localhost/api/tasks?projectId=${PROJECT_ID}`),
        )
      ).status,
    ).toBe(200);

    // Readiness GET and POST
    const readiness = evaluateStarterReadiness({
      projectId: PROJECT_ID,
      metrics: {
        totalRequirements: 1,
        confirmedRequirements: 1,
        unclearRequirements: 0,
        approvedRequirements: 1,
        openMissingInfoCount: 0,
        pendingClarificationReviewCount: 0,
        checklistTaskCount: 1,
      },
    });
    mockReadinessService.assessProject.mockResolvedValue(readiness);
    expect(
      (
        await getReadiness(
          new Request(`http://localhost/api/readiness?projectId=${PROJECT_ID}`),
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await postReadiness(
          jsonReq("http://localhost/api/readiness", "POST", {
            projectId: PROJECT_ID,
          }),
        )
      ).status,
    ).toBe(200);
  });

  it("enforces negative & security paths: 401 unauthenticated, 403 cross-user, 422 domain invariant, 400 validation, 503 config, 500 safe error", async () => {
    // 1. Unauthenticated access denied across routes
    mockRequireAuthenticatedUser.mockResolvedValue({
      ok: false,
      response: apiUnauthorized(),
    });
    expect(
      (await listProjects(new Request("http://localhost/api/projects"))).status,
    ).toBe(401);
    expect(
      (
        await getProjectById(
          new Request(`http://localhost/api/projects/${PROJECT_ID}`),
          { params: Promise.resolve({ projectId: PROJECT_ID }) },
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await updateBriefSection(
          jsonReq("http://localhost/api/brief", "PATCH", {
            briefId: BRIEF_ID,
            sectionId: SECTION_ID,
            content: "Unauthorized edit",
          }),
        )
      ).status,
    ).toBe(401);

    // 2. Configuration error (503) when Supabase env is missing
    mockRequireAuthenticatedUser.mockResolvedValue({
      ok: false,
      response: apiConfigurationError("Supabase env missing"),
    });
    expect(
      (
        await getReadiness(
          new Request(`http://localhost/api/readiness?projectId=${PROJECT_ID}`),
        )
      ).status,
    ).toBe(503);

    // 3. Cross-user ownership denial (403)
    const ownershipCheck = assertResourceOwnership(USER_B, USER_A);
    expect(ownershipCheck.ok).toBe(false);
    if (!ownershipCheck.ok) {
      expect(ownershipCheck.response.status).toBe(403);
    }

    mockRequireAuthenticatedUser.mockResolvedValue({
      ok: true,
      user: { id: USER_A },
    });
    mockProjectService.getProjectById.mockImplementationOnce(() => {
      const check = assertResourceOwnership(USER_B, USER_A);
      if (!check.ok) return Promise.resolve(null);
      return Promise.resolve({ id: PROJECT_ID });
    });
    expect(
      (
        await getProjectById(
          new Request(`http://localhost/api/projects/${PROJECT_ID}`),
          { params: Promise.resolve({ projectId: PROJECT_ID }) },
        )
      ).status,
    ).toBe(404);
    expect(apiForbidden().status).toBe(403);

    // 4. 422 UNPROCESSABLE_ENTITY when creating checklist task from unapproved requirement
    mockChecklistService.createTask.mockRejectedValueOnce(
      new DomainInvariantError(
        `Requirement ${REQ_ID} has approvalStatus "pending". Only developer-approved requirements can create checklist tasks.`,
      ),
    );
    const unapprovedTaskRes = await createTask(
      jsonReq("http://localhost/api/tasks", "POST", {
        projectId: PROJECT_ID,
        requirementId: REQ_ID,
        title: "Forbidden task from unapproved req",
      }),
    );
    expect(unapprovedTaskRes.status).toBe(422);
    const unapprovedJson = (await unapprovedTaskRes.json()) as {
      error: { code: string };
    };
    expect(unapprovedJson.error.code).toBe("UNPROCESSABLE_ENTITY");

    // 5. Invalid payloads, invalid JSON, invalid UUID, invalid state transitions -> 400
    expect(
      (
        await createProject(
          new Request("http://localhost/api/projects", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: "{not-json",
          }),
        )
      ).status,
    ).toBe(400);

    expect(
      (
        await getProjectById(
          new Request("http://localhost/api/projects/not-a-uuid"),
          { params: Promise.resolve({ projectId: "not-a-uuid" }) },
        )
      ).status,
    ).toBe(400);

    expect(
      (
        await runAnalysis(
          jsonReq("http://localhost/api/analysis", "POST", {
            projectId: PROJECT_ID,
            sourceText: "too short",
          }),
        )
      ).status,
    ).toBe(400);

    expect(
      (
        await updateTask(
          jsonReq("http://localhost/api/tasks", "PATCH", {
            taskId: TASK_ID,
            status: "Completed",
          }),
        )
      ).status,
    ).toBe(400);

    expect(
      (
        await reviewClarification(
          jsonReq("http://localhost/api/clarifications", "PATCH", {
            responseId: RESPONSE_ID,
            reviewStatus: "pending_review",
          }),
        )
      ).status,
    ).toBe(400);

    // 6. Unexpected internal error returns safe generic 500 without leaking secrets/stack
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockProjectService.listProjects.mockRejectedValueOnce(
      new Error("DB connection failed with secret=super_secret_token_123"),
    );
    const internalRes = await listProjects(
      new Request("http://localhost/api/projects"),
    );
    expect(internalRes.status).toBe(500);
    const internalJson = (await internalRes.json()) as {
      error: { code: string; message: string };
    };
    expect(internalJson.error.code).toBe("INTERNAL_ERROR");
    expect(internalJson.error.message).toBe(
      "An unexpected server error occurred.",
    );
    expect(JSON.stringify(internalJson)).not.toContain("super_secret_token_123");
    consoleSpy.mockRestore();
  });
});

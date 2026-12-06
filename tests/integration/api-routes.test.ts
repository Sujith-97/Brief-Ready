import { beforeEach, describe, expect, it, vi } from "vitest";
import { NotFoundError } from "@/backend/errors";
import { apiUnauthorized } from "@/lib/api/response";
import { uuidSchema } from "@/lib/validation";
import { DomainInvariantError } from "@/services";
import {
  GET as getAnalysisRuns,
  PATCH as patchAnalysisVerification,
  POST as runAnalysis,
} from "@/app/api/analysis/route";
import {
  GET as getBrief,
  PATCH as patchBrief,
  POST as generateBrief,
} from "@/app/api/brief/route";
import {
  GET as listClarifications,
  PATCH as reviewClarification,
  POST as postClarification,
} from "@/app/api/clarifications/route";
import {
  DELETE as deleteProjectById,
  GET as getProjectById,
  PATCH as patchProjectById,
} from "@/app/api/projects/[projectId]/route";
import { GET as listProjects, POST as createProject } from "@/app/api/projects/route";
import {
  GET as getReadiness,
  POST as assessReadiness,
} from "@/app/api/readiness/route";
import {
  GET as listRequirements,
  PATCH as patchRequirement,
} from "@/app/api/requirements/route";
import {
  DELETE as deleteTask,
  GET as listTasks,
  PATCH as patchTask,
  POST as postTask,
} from "@/app/api/tasks/route";

const {
  mockRequireAuthenticatedUser,
  mockProjectService,
  mockRequirementService,
  mockClarificationService,
  mockBriefService,
  mockChecklistService,
  mockReadinessService,
  mockAnalysisService,
} = vi.hoisted(() => ({
  mockRequireAuthenticatedUser: vi.fn(),
  mockProjectService: {
    listProjectsPage: vi.fn(),
    getProjectById: vi.fn(),
    createProject: vi.fn(),
    updateProject: vi.fn(),
    deleteProject: vi.fn(),
  },
  mockRequirementService: {
    listPageByProject: vi.fn(),
    listMissingInfoPageByProject: vi.fn(),
    updateApprovalStatus: vi.fn(),
    updateDetails: vi.fn(),
    addEvidence: vi.fn(),
    updateMissingInfoStatus: vi.fn(),
  },
  mockClarificationService: {
    listPageByProject: vi.fn(),
    createQuestion: vi.fn(),
    submitResponse: vi.fn(),
    reviewResponse: vi.fn(),
  },
  mockBriefService: {
    getLatestBrief: vi.fn(),
    getBriefByVersion: vi.fn(),
    getBriefById: vi.fn(),
    listBriefVersions: vi.fn(),
    generateBrief: vi.fn(),
    updateSection: vi.fn(),
    updateBrief: vi.fn(),
  },
  mockChecklistService: {
    listPageByProject: vi.fn(),
    createTask: vi.fn(),
    generateFromApproved: vi.fn(),
    updateTask: vi.fn(),
    deleteTask: vi.fn(),
  },
  mockReadinessService: {
    evaluateReadOnly: vi.fn(),
    assessProject: vi.fn(),
    listHistory: vi.fn(),
  },
  mockAnalysisService: {
    runProjectAnalysis: vi.fn(),
    listAnalysisRuns: vi.fn(),
    acceptMissedRequirement: vi.fn(),
    dismissVerificationFinding: vi.fn(),
  },
}));

vi.mock("@/lib/auth/session", () => ({
  requireAuthenticatedUser: (requestOrId?: Request | string) =>
    mockRequireAuthenticatedUser(requestOrId),
}));

vi.mock("@/services", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services")>();
  return {
    ...actual,
    projectService: mockProjectService,
    requirementService: mockRequirementService,
    clarificationService: mockClarificationService,
    briefService: mockBriefService,
    checklistService: mockChecklistService,
    readinessService: mockReadinessService,
    analysisService: mockAnalysisService,
  };
});

const VALID_UUID = "11111111-1111-4111-8111-111111111111";
const REQ_UUID = "22222222-2222-4222-8222-222222222222";
const REQ_ID_HEADER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("domain API route handlers", () => {
  beforeEach(() => {
    mockRequireAuthenticatedUser.mockReset();
    mockRequireAuthenticatedUser.mockResolvedValue({
      ok: true,
      user: { id: "user-123" },
    });

    vi.clearAllMocks();

    mockProjectService.listProjectsPage.mockResolvedValue({
      items: [{ id: VALID_UUID, name: "Portal" }],
      pagination: { page: 1, limit: 20, total: 1, totalPages: 1, hasMore: false },
    });
    mockProjectService.createProject.mockResolvedValue({ id: VALID_UUID, name: "Portal" });
    mockProjectService.getProjectById.mockResolvedValue({ id: VALID_UUID, name: "Portal" });
    mockProjectService.updateProject.mockResolvedValue({ id: VALID_UUID, name: "Updated" });
    mockProjectService.deleteProject.mockResolvedValue(undefined);

    mockRequirementService.listPageByProject.mockResolvedValue({
      items: [],
      pagination: { page: 1, limit: 20, total: 0, totalPages: 0, hasMore: false },
    });
    mockRequirementService.listMissingInfoPageByProject.mockResolvedValue({
      items: [],
      pagination: { page: 1, limit: 20, total: 0, totalPages: 0, hasMore: false },
    });
    mockRequirementService.updateApprovalStatus.mockResolvedValue({
      id: REQ_UUID,
      approvalStatus: "approved",
    });
    mockRequirementService.updateDetails.mockResolvedValue({
      id: REQ_UUID,
      title: "Edited Req",
    });
    mockRequirementService.addEvidence.mockResolvedValue([{ id: "ev-1" }]);
    mockRequirementService.updateMissingInfoStatus.mockResolvedValue({
      id: REQ_UUID,
      status: "resolved",
    });

    mockClarificationService.listPageByProject.mockResolvedValue({
      items: [],
      pagination: { page: 1, limit: 20, total: 0, totalPages: 0, hasMore: false },
    });
    mockClarificationService.createQuestion.mockResolvedValue({ id: REQ_UUID });
    mockClarificationService.submitResponse.mockResolvedValue({
      id: REQ_UUID,
      reviewStatus: "pending_review",
    });
    mockClarificationService.reviewResponse.mockResolvedValue({
      id: REQ_UUID,
      reviewStatus: "approved",
    });

    mockBriefService.getLatestBrief.mockResolvedValue(null);
    mockBriefService.getBriefByVersion.mockResolvedValue({
      id: REQ_UUID,
      projectId: VALID_UUID,
      version: 1,
    });
    mockBriefService.getBriefById.mockResolvedValue({
      id: REQ_UUID,
      projectId: VALID_UUID,
      version: 1,
    });
    mockBriefService.listBriefVersions.mockResolvedValue({
      items: [],
      pagination: { page: 1, limit: 20, total: 0, totalPages: 0, hasMore: false },
    });
    mockBriefService.generateBrief.mockResolvedValue({ id: REQ_UUID, version: 1 });
    mockBriefService.updateSection.mockResolvedValue({ id: REQ_UUID, version: 1 });
    mockBriefService.updateBrief.mockResolvedValue({
      id: REQ_UUID,
      version: 1,
      status: "finalized",
    });

    mockChecklistService.listPageByProject.mockResolvedValue({
      items: [],
      pagination: { page: 1, limit: 20, total: 0, totalPages: 0, hasMore: false },
    });
    mockChecklistService.createTask.mockResolvedValue({ id: REQ_UUID });
    mockChecklistService.generateFromApproved.mockResolvedValue([{ id: REQ_UUID }]);
    mockChecklistService.updateTask.mockResolvedValue({ id: REQ_UUID, status: "done" });
    mockChecklistService.deleteTask.mockResolvedValue(undefined);

    mockReadinessService.evaluateReadOnly.mockResolvedValue({
      projectId: VALID_UUID,
      score: 100,
      status: "ready",
      isBriefReady: true,
    });
    mockReadinessService.assessProject.mockResolvedValue({
      projectId: VALID_UUID,
      score: 100,
      status: "ready",
      isBriefReady: true,
    });
    mockReadinessService.listHistory.mockResolvedValue({
      items: [],
      pagination: { page: 1, limit: 20, total: 0, totalPages: 0, hasMore: false },
    });

    mockAnalysisService.runProjectAnalysis.mockResolvedValue({
      analysisRunId: REQ_UUID,
      analysis: { analysisSummary: "Summary" },
      verification: { verificationSummary: "Verified" },
      grounding: {
        downgradedRequirementTempKeys: [],
        droppedInvalidLinksCount: 0,
        ungroundedEvidenceItems: [],
      },
      persisted: {
        requirements: [],
        missingInformation: [],
        clarificationQuestions: [],
      },
    });
    mockAnalysisService.listAnalysisRuns.mockResolvedValue({
      items: [],
      pagination: { page: 1, limit: 20, total: 0, totalPages: 0, hasMore: false },
    });
    mockAnalysisService.acceptMissedRequirement.mockResolvedValue({
      requirement: { id: REQ_UUID, approvalStatus: "pending" },
      review: { id: VALID_UUID, action: "promoted" },
    });
    mockAnalysisService.dismissVerificationFinding.mockResolvedValue({
      id: VALID_UUID,
      action: "dismissed",
      reason: "Confirmed false positive",
    });
  });

  it("returns 400 VALIDATION_ERROR on invalid payloads, impossible due dates, and missing IDs", async () => {
    const badProjectRes = await createProject(
      new Request("http://localhost/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "" }),
      }),
    );
    expect(badProjectRes.status).toBe(400);

    const badReqQueryRes = await listRequirements(
      new Request("http://localhost/api/requirements"),
    );
    expect(badReqQueryRes.status).toBe(400);

    const badDueDateRes = await postTask(
      new Request("http://localhost/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: VALID_UUID,
          requirementId: REQ_UUID,
          title: "Task",
          dueDate: "2026-02-30",
        }),
      }),
    );
    expect(badDueDateRes.status).toBe(400);

    const badDeleteTaskRes = await deleteTask(
      new Request("http://localhost/api/tasks?taskId=not-a-uuid", {
        method: "DELETE",
      }),
    );
    expect(badDeleteTaskRes.status).toBe(400);
  });

  it("returns 401 UNAUTHORIZED when auth check fails", async () => {
    mockRequireAuthenticatedUser.mockResolvedValue({
      ok: false,
      response: apiUnauthorized(),
    });

    const res = await listProjects(new Request("http://localhost/api/projects"));
    const body = (await res.json()) as {
      ok: boolean;
      error: { code: string };
    };

    expect(res.status).toBe(401);
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("UNAUTHORIZED");
  });

  it("executes all domain route handlers and forwards filters, actions, and error codes", async () => {
    const getProjRes = await listProjects(
      new Request(`http://localhost/api/projects?status=draft&page=2&limit=5`),
    );
    expect(getProjRes.status).toBe(200);
    expect(mockProjectService.listProjectsPage).toHaveBeenCalledWith(
      { userId: "user-123" },
      { projectId: undefined, status: "draft" },
      { page: 2, limit: 5 },
    );

    const delProjRes = await deleteProjectById(
      new Request(`http://localhost/api/projects/${VALID_UUID}`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ projectId: VALID_UUID }) },
    );
    expect(delProjRes.status).toBe(200);

    mockProjectService.getProjectById.mockResolvedValueOnce(null);
    const missingProjRes = await getProjectById(
      new Request(`http://localhost/api/projects/${VALID_UUID}`),
      { params: Promise.resolve({ projectId: VALID_UUID }) },
    );
    expect(missingProjRes.status).toBe(404);

    const analysisGetRes = await getAnalysisRuns(
      new Request(`http://localhost/api/analysis?projectId=${VALID_UUID}&page=1&limit=10`),
    );
    expect(analysisGetRes.status).toBe(200);
    expect(mockAnalysisService.listAnalysisRuns).toHaveBeenCalledWith(
      { userId: "user-123" },
      VALID_UUID,
      { page: 1, limit: 10 },
    );

    const analysisRes = await runAnalysis(
      new Request("http://localhost/api/analysis", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: VALID_UUID,
          sourceText: "Client requires role-based access and audit logs.",
        }),
      }),
    );
    expect(analysisRes.status).toBe(200);
    const analysisJson = (await analysisRes.json()) as {
      data: { analysisRunId: string | null };
    };
    expect(analysisJson.data.analysisRunId).toBe(REQ_UUID);

    const acceptMissedRes = await patchAnalysisVerification(
      new Request("http://localhost/api/analysis", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "x-request-id": REQ_ID_HEADER,
        },
        body: JSON.stringify({
          action: "accept_missed_requirement",
          analysisRunId: VALID_UUID,
          findingIndex: 0,
        }),
      }),
    );
    expect(acceptMissedRes.status).toBe(201);
    expect(acceptMissedRes.headers.get("x-request-id")).toBe(REQ_ID_HEADER);

    const dismissFindingRes = await patchAnalysisVerification(
      new Request("http://localhost/api/analysis", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "dismiss_verification_finding",
          analysisRunId: VALID_UUID,
          findingKind: "contradiction",
          findingIndex: 0,
          reason: "Confirmed false positive",
        }),
      }),
    );
    expect(dismissFindingRes.status).toBe(200);

    const badDismissRes = await patchAnalysisVerification(
      new Request("http://localhost/api/analysis", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "dismiss_verification_finding",
          analysisRunId: VALID_UUID,
          findingKind: "contradiction",
          findingIndex: 0,
          reason: "",
        }),
      }),
    );
    expect(badDismissRes.status).toBe(400);

    const badKindDismissRes = await patchAnalysisVerification(
      new Request("http://localhost/api/analysis", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "dismiss_verification_finding",
          analysisRunId: VALID_UUID,
          findingKind: "invalid_kind",
          findingIndex: 0,
          reason: "Valid reason",
        }),
      }),
    );
    expect(badKindDismissRes.status).toBe(400);

    const reqGetRes = await listRequirements(
      new Request(
        `http://localhost/api/requirements?projectId=${VALID_UUID}&approvalStatus=approved`,
      ),
    );
    expect(reqGetRes.status).toBe(200);

    const reqApproveRes = await patchRequirement(
      new Request("http://localhost/api/requirements", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requirementId: REQ_UUID,
          approvalStatus: "approved",
        }),
      }),
    );
    expect(reqApproveRes.status).toBe(200);

    const reqEditRes = await patchRequirement(
      new Request("http://localhost/api/requirements", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_details",
          requirementId: REQ_UUID,
          title: "Edited Req",
        }),
      }),
    );
    expect(reqEditRes.status).toBe(200);

    const reqEvRes = await patchRequirement(
      new Request("http://localhost/api/requirements", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "add_evidence",
          projectId: VALID_UUID,
          requirementId: REQ_UUID,
          evidence: [
            {
              sourceType: "note",
              sourceLabel: "Note",
              excerpt: "Must support audit logs.",
              locationHint: null,
              confidenceNote: null,
            },
          ],
        }),
      }),
    );
    expect(reqEvRes.status).toBe(200);

    const missingStatusRes = await patchRequirement(
      new Request("http://localhost/api/requirements", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_missing_info_status",
          missingInfoId: REQ_UUID,
          status: "resolved",
        }),
      }),
    );
    expect(missingStatusRes.status).toBe(200);
    expect(mockRequirementService.updateMissingInfoStatus).toHaveBeenCalledWith(
      { userId: "user-123" },
      {
        action: "update_missing_info_status",
        missingInfoId: REQ_UUID,
        status: "resolved",
      },
    );

    const clarListRes = await listClarifications(
      new Request(`http://localhost/api/clarifications?projectId=${VALID_UUID}`),
    );
    expect(clarListRes.status).toBe(200);

    const clarCreateRes = await postClarification(
      new Request("http://localhost/api/clarifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_question",
          projectId: VALID_UUID,
          question: "Which identity provider protocol is required?",
        }),
      }),
    );
    expect(clarCreateRes.status).toBe(201);

    const clarReviewRes = await reviewClarification(
      new Request("http://localhost/api/clarifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          responseId: REQ_UUID,
          reviewStatus: "approved",
        }),
      }),
    );
    expect(clarReviewRes.status).toBe(200);

    const briefGetRes = await getBrief(
      new Request(`http://localhost/api/brief?projectId=${VALID_UUID}&page=2&limit=5`),
    );
    expect(briefGetRes.status).toBe(200);
    expect(mockBriefService.listBriefVersions).toHaveBeenCalledWith(
      { userId: "user-123" },
      VALID_UUID,
      { page: 2, limit: 5 },
    );

    const briefByVersionRes = await getBrief(
      new Request(`http://localhost/api/brief?projectId=${VALID_UUID}&version=1`),
    );
    expect(briefByVersionRes.status).toBe(200);
    expect(mockBriefService.getBriefByVersion).toHaveBeenCalledWith(
      { userId: "user-123" },
      VALID_UUID,
      1,
    );

    const briefByIdRes = await getBrief(
      new Request(`http://localhost/api/brief?projectId=${VALID_UUID}&briefId=${REQ_UUID}`),
    );
    expect(briefByIdRes.status).toBe(200);
    expect(mockBriefService.getBriefById).toHaveBeenCalledWith(
      { userId: "user-123" },
      VALID_UUID,
      REQ_UUID,
    );

    // Oversized JSON payload rejected with 413
    const hugeBodyRes = await runAnalysis(
      new Request("http://localhost/api/analysis", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: VALID_UUID,
          sourceText: "x".repeat(300_000),
        }),
      }),
    );
    expect(hugeBodyRes.status).toBe(413);

    const briefPostRes = await generateBrief(
      new Request("http://localhost/api/brief", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: VALID_UUID,
          includeUnresolvedBlockers: false,
        }),
      }),
    );
    expect(briefPostRes.status).toBe(201);
    expect(mockBriefService.generateBrief).toHaveBeenCalledWith(
      { userId: "user-123" },
      VALID_UUID,
      { title: undefined, includeUnresolvedBlockers: false },
    );

    const briefMetaPatchRes = await patchBrief(
      new Request("http://localhost/api/brief", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_brief",
          briefId: VALID_UUID,
          status: "finalized",
          title: "Final Spec",
        }),
      }),
    );
    expect(briefMetaPatchRes.status).toBe(200);
    expect(mockBriefService.updateBrief).toHaveBeenCalledWith(
      { userId: "user-123" },
      {
        action: "update_brief",
        briefId: VALID_UUID,
        status: "finalized",
        title: "Final Spec",
      },
    );

    const briefPatchRes = await patchBrief(
      new Request("http://localhost/api/brief", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          briefId: VALID_UUID,
          sectionId: REQ_UUID,
          content: "Updated brief text",
        }),
      }),
    );
    expect(briefPatchRes.status).toBe(200);

    const tasksListRes = await listTasks(
      new Request(`http://localhost/api/tasks?projectId=${VALID_UUID}`),
    );
    expect(tasksListRes.status).toBe(200);

    const tasksGenRes = await postTask(
      new Request("http://localhost/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "generate_from_approved",
          projectId: VALID_UUID,
        }),
      }),
    );
    expect(tasksGenRes.status).toBe(201);

    const taskPatchRes = await patchTask(
      new Request("http://localhost/api/tasks", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ taskId: REQ_UUID, status: "done" }),
      }),
    );
    expect(taskPatchRes.status).toBe(200);

    const taskDelRes = await deleteTask(
      new Request(`http://localhost/api/tasks?taskId=${REQ_UUID}`, {
        method: "DELETE",
      }),
    );
    expect(taskDelRes.status).toBe(200);

    const readinessGetRes = await getReadiness(
      new Request(`http://localhost/api/readiness?projectId=${VALID_UUID}&page=2&limit=5`),
    );
    expect(readinessGetRes.status).toBe(200);
    expect(mockReadinessService.evaluateReadOnly).toHaveBeenCalledWith(
      { userId: "user-123" },
      VALID_UUID,
    );
    expect(mockReadinessService.assessProject).not.toHaveBeenCalled();
    expect(mockReadinessService.listHistory).toHaveBeenCalledWith(
      { userId: "user-123" },
      VALID_UUID,
      { page: 2, limit: 5 },
    );

    const readinessPostRes = await assessReadiness(
      new Request("http://localhost/api/readiness", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: VALID_UUID }),
      }),
    );
    expect(readinessPostRes.status).toBe(200);

    // Maps DomainInvariantError -> 422 and NotFoundError -> 404
    mockChecklistService.createTask.mockRejectedValueOnce(
      new DomainInvariantError("Only developer-approved requirements."),
    );
    const invariantRes = await postTask(
      new Request("http://localhost/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: VALID_UUID,
          requirementId: REQ_UUID,
          title: "Task",
        }),
      }),
    );
    expect(invariantRes.status).toBe(422);

    mockProjectService.deleteProject.mockRejectedValueOnce(
      new NotFoundError("Project not found."),
    );
    const notFoundDeleteRes = await deleteProjectById(
      new Request(`http://localhost/api/projects/${VALID_UUID}`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ projectId: VALID_UUID }) },
    );
    expect(notFoundDeleteRes.status).toBe(404);
  });

  it("preserves valid x-request-id and replaces invalid ones across domain routes", async () => {
    const routedCases: Array<() => Promise<Response>> = [
      () =>
        listProjects(
          new Request("http://localhost/api/projects", {
            headers: { "x-request-id": REQ_ID_HEADER },
          }),
        ),
      () =>
        createProject(
          new Request("http://localhost/api/projects", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-request-id": REQ_ID_HEADER,
            },
            body: JSON.stringify({ name: "" }),
          }),
        ),
      () =>
        getProjectById(
          new Request(`http://localhost/api/projects/${VALID_UUID}`, {
            headers: { "x-request-id": REQ_ID_HEADER },
          }),
          { params: Promise.resolve({ projectId: VALID_UUID }) },
        ),
      () =>
        patchProjectById(
          new Request("http://localhost/api/projects/not-a-uuid", {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              "x-request-id": REQ_ID_HEADER,
            },
            body: JSON.stringify({ name: "Updated" }),
          }),
          { params: Promise.resolve({ projectId: "not-a-uuid" }) },
        ),
      () =>
        runAnalysis(
          new Request("http://localhost/api/analysis", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-request-id": REQ_ID_HEADER,
            },
            body: JSON.stringify({
              projectId: VALID_UUID,
              sourceText:
                "Client requires single-tenant onboarding with role-based permissions.",
            }),
          }),
        ),
      () =>
        listRequirements(
          new Request("http://localhost/api/requirements", {
            headers: { "x-request-id": REQ_ID_HEADER },
          }),
        ),
      () =>
        postClarification(
          new Request("http://localhost/api/clarifications", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-request-id": REQ_ID_HEADER,
            },
            body: JSON.stringify({
              action: "create_question",
              projectId: VALID_UUID,
              question: "Which identity provider protocol is required?",
            }),
          }),
        ),
      () =>
        getBrief(
          new Request(`http://localhost/api/brief?projectId=${VALID_UUID}`, {
            headers: { "x-request-id": REQ_ID_HEADER },
          }),
        ),
      () =>
        postTask(
          new Request("http://localhost/api/tasks", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-request-id": REQ_ID_HEADER,
            },
            body: JSON.stringify({
              projectId: VALID_UUID,
              requirementId: REQ_UUID,
              title: "Implement role permissions guard",
            }),
          }),
        ),
      () =>
        getReadiness(
          new Request(`http://localhost/api/readiness?projectId=${VALID_UUID}`, {
            headers: { "x-request-id": REQ_ID_HEADER },
          }),
        ),
    ];

    for (const invoke of routedCases) {
      const res = await invoke();
      const body = (await res.json()) as {
        meta: { requestId?: string };
      };
      expect(body.meta.requestId).toBe(REQ_ID_HEADER);
      expect(res.headers.get("x-request-id")).toBe(REQ_ID_HEADER);
    }

    const badIdRes = await getReadiness(
      new Request(`http://localhost/api/readiness?projectId=${VALID_UUID}`, {
        headers: { "x-request-id": "invalid-request-id" },
      }),
    );
    const badIdBody = (await badIdRes.json()) as {
      meta: { requestId?: string };
    };
    expect(badIdBody.meta.requestId).not.toBe("invalid-request-id");
    expect(uuidSchema.safeParse(badIdBody.meta.requestId).success).toBe(true);
    expect(badIdRes.headers.get("x-request-id")).toBe(badIdBody.meta.requestId);

    // Even when x-request-id is absent and a service throws into the catch block,
    // requireAuthenticatedUser and handleRouteError must receive and emit the SAME requestId.
    mockProjectService.listProjectsPage.mockRejectedValueOnce(new Error("boom"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const noHeaderCatchRes = await listProjects(
      new Request("http://localhost/api/projects"),
    );
    const noHeaderCatchBody = (await noHeaderCatchRes.json()) as {
      meta: { requestId?: string };
    };
    const authPassedId = mockRequireAuthenticatedUser.mock.calls.at(-1)?.[0] as string;
    expect(uuidSchema.safeParse(authPassedId).success).toBe(true);
    expect(noHeaderCatchRes.status).toBe(500);
    expect(noHeaderCatchBody.meta.requestId).toBe(authPassedId);
    expect(noHeaderCatchRes.headers.get("x-request-id")).toBe(authPassedId);
  });
});

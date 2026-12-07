import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as runAnalysis } from "@/app/api/analysis/route";
import { GET as listProjects } from "@/app/api/projects/route";
import { GET as getProjectById } from "@/app/api/projects/[projectId]/route";
import { assertResourceOwnership } from "@/lib/auth/session";
import { SAMPLE_AI_ANALYSIS_FIXTURE } from "@/lib/gemini/fixtures/sample-analysis";

const mockRequireAuthenticatedUser = vi.fn();
const mockGetProjectById = vi.fn();
const mockListProjects = vi.fn();
const mockExtract = vi.fn();

vi.mock("@/lib/auth/session", async () => {
  const actual = await vi.importActual<typeof import("@/lib/auth/session")>(
    "@/lib/auth/session",
  );
  return {
    ...actual,
    requireAuthenticatedUser: () => mockRequireAuthenticatedUser(),
  };
});

vi.mock("@/services", async () => {
  const actual = await vi.importActual<typeof import("@/services")>(
    "@/services",
  );
  return {
    ...actual,
    projectService: {
      ...actual.projectService,
      getProjectById: (...args: unknown[]) => mockGetProjectById(...args),
      listProjects: (...args: unknown[]) => mockListProjects(...args),
    },
    requirementExtractionService: {
      extract: (...args: unknown[]) => mockExtract(...args),
    },
  };
});

const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PROJECT_A = "11111111-1111-4111-8111-111111111111";

describe("API ownership, authorization, and filter security", () => {
  beforeEach(() => {
    mockRequireAuthenticatedUser.mockReset();
    mockGetProjectById.mockReset();
    mockListProjects.mockReset();
    mockExtract.mockReset();

    mockRequireAuthenticatedUser.mockResolvedValue({
      ok: true,
      user: { id: USER_A },
    });
  });

  it("blocks cross-owner resource access via assertResourceOwnership", () => {
    expect(assertResourceOwnership(USER_A, USER_A)).toEqual({ ok: true });

    const denied = assertResourceOwnership(USER_B, USER_A);
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.response.status).toBe(403);
    }
  });

  it("returns 404 and skips AI extraction if project does not exist or is not owned", async () => {
    mockGetProjectById.mockResolvedValue(null);

    const req = new Request("http://localhost/api/analysis", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: PROJECT_A,
        sourceText:
          "Client requires multi-role authentication and audit logging.",
      }),
    });

    const res = await runAnalysis(req);
    const body = (await res.json()) as {
      ok: boolean;
      error: { code: string };
    };

    expect(res.status).toBe(404);
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("NOT_FOUND");
    expect(mockGetProjectById).toHaveBeenCalledWith(
      { userId: USER_A },
      PROJECT_A,
    );
    expect(mockExtract).not.toHaveBeenCalled();
  });

  it("passes verified project name and id into extraction when project is owned", async () => {
    mockGetProjectById.mockResolvedValue({
      id: PROJECT_A,
      ownerId: USER_A,
      name: "Acme Portal",
      clientName: "Acme",
      summary: "Summary",
      rawInputText: "",
      status: "draft",
      readinessScore: null,
      createdAt: "2026-12-06T00:00:00.000Z",
      updatedAt: "2026-12-06T00:00:00.000Z",
    });
    mockExtract.mockResolvedValue(SAMPLE_AI_ANALYSIS_FIXTURE);

    const req = new Request("http://localhost/api/analysis", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: PROJECT_A,
        sourceText:
          "Client requires multi-role authentication and audit logging.",
      }),
    });

    const res = await runAnalysis(req);
    const body = (await res.json()) as { ok: boolean; data: { triggeredBy: string } };

    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.data.triggeredBy).toBe(USER_A);
    expect(mockExtract).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: PROJECT_A,
        projectName: "Acme Portal",
      }),
    );
  });

  it("forwards validated query filters on GET /api/projects and rejects invalid status", async () => {
    mockListProjects.mockResolvedValue([]);

    const validRes = await listProjects(
      new Request("http://localhost/api/projects?status=ready"),
    );
    expect(validRes.status).toBe(200);
    expect(mockListProjects).toHaveBeenCalledWith(
      { userId: USER_A },
      { projectId: undefined, status: "ready" },
    );

    const invalidRes = await listProjects(
      new Request("http://localhost/api/projects?status=invalid_state"),
    );
    expect(invalidRes.status).toBe(400);
  });

  it("validates UUID and ownership lookup on GET /api/projects/[projectId]", async () => {
    const badIdRes = await getProjectById(
      new Request("http://localhost/api/projects/not-a-uuid"),
      { params: Promise.resolve({ projectId: "not-a-uuid" }) },
    );
    expect(badIdRes.status).toBe(400);

    mockGetProjectById.mockResolvedValue(null);
    const notFoundRes = await getProjectById(
      new Request(`http://localhost/api/projects/${PROJECT_A}`),
      { params: Promise.resolve({ projectId: PROJECT_A }) },
    );
    expect(notFoundRes.status).toBe(404);
    expect(mockGetProjectById).toHaveBeenCalledWith(
      { userId: USER_A },
      PROJECT_A,
    );
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiUnauthorized } from "@/lib/api/response";
import { POST as runAnalysis } from "@/app/api/analysis/route";
import { POST as generateBrief } from "@/app/api/brief/route";
import { POST as createClarification } from "@/app/api/clarifications/route";
import { GET as listProjects, POST as createProject } from "@/app/api/projects/route";
import { GET as getReadiness } from "@/app/api/readiness/route";
import { GET as listRequirements, PATCH as approveRequirement } from "@/app/api/requirements/route";
import { POST as createTask } from "@/app/api/tasks/route";

const mockRequireAuthenticatedUser = vi.fn();

vi.mock("@/lib/auth/session", () => ({
  requireAuthenticatedUser: () => mockRequireAuthenticatedUser(),
}));

const VALID_UUID = "11111111-1111-4111-8111-111111111111";

describe("starter API route handlers", () => {
  beforeEach(() => {
    mockRequireAuthenticatedUser.mockReset();
    mockRequireAuthenticatedUser.mockResolvedValue({
      ok: true,
      user: { id: "user-123" },
    });
  });

  it("returns 400 VALIDATION_ERROR on invalid POST payloads", async () => {
    const req = new Request("http://localhost/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "" }),
    });

    const res = await createProject(req);
    const body = (await res.json()) as {
      ok: boolean;
      error: { code: string };
    };

    expect(res.status).toBe(400);
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("VALIDATION_ERROR");
  });

  it("returns 400 VALIDATION_ERROR on missing projectId query parameter", async () => {
    const req = new Request("http://localhost/api/requirements");
    const res = await listRequirements(req);
    const body = (await res.json()) as {
      ok: boolean;
      error: { code: string };
    };

    expect(res.status).toBe(400);
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("VALIDATION_ERROR");
  });

  it("returns 401 UNAUTHORIZED when auth check fails", async () => {
    mockRequireAuthenticatedUser.mockResolvedValue({
      ok: false,
      response: apiUnauthorized(),
    });

    const req = new Request("http://localhost/api/projects");
    const res = await listProjects(req);
    const body = (await res.json()) as {
      ok: boolean;
      error: { code: string };
    };

    expect(res.status).toBe(401);
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("UNAUTHORIZED");
  });

  it("returns explicit 501 NOT_IMPLEMENTED for all scaffolded starter endpoints", async () => {
    const cases: Array<() => Promise<Response>> = [
      () =>
        listProjects(new Request("http://localhost/api/projects")),
      () =>
        runAnalysis(
          new Request("http://localhost/api/analysis", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              projectId: VALID_UUID,
              sourceText:
                "Client requires single-tenant onboarding with role-based permissions.",
            }),
          }),
        ),
      () =>
        approveRequirement(
          new Request("http://localhost/api/requirements", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              requirementId: VALID_UUID,
              approvalStatus: "approved",
            }),
          }),
        ),
      () =>
        createClarification(
          new Request("http://localhost/api/clarifications", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "create_question",
              projectId: VALID_UUID,
              question: "Which identity provider protocol is required?",
            }),
          }),
        ),
      () =>
        generateBrief(
          new Request("http://localhost/api/brief", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ projectId: VALID_UUID }),
          }),
        ),
      () =>
        createTask(
          new Request("http://localhost/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              projectId: VALID_UUID,
              requirementId: VALID_UUID,
              title: "Implement role permissions guard",
            }),
          }),
        ),
      () =>
        getReadiness(
          new Request(`http://localhost/api/readiness?projectId=${VALID_UUID}`),
        ),
    ];

    for (const invoke of cases) {
      const res = await invoke();
      const body = (await res.json()) as {
        ok: boolean;
        error: { code: string };
        meta: { timestamp: string };
      };

      expect(res.status).toBe(501);
      expect(body.ok).toBe(false);
      expect(body.error.code).toBe("NOT_IMPLEMENTED");
      expect(typeof body.meta.timestamp).toBe("string");
    }
  });
});

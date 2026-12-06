import { readdirSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { handleRouteError } from "@/lib/api/handler";
import { assertResourceOwnership } from "@/lib/auth/session";
import { getPublicEnv } from "@/lib/env";
import { getServerEnv } from "@/lib/env.server";

const REPO_ROOT = resolve(__dirname, "../..");

function collectFiles(dir: string): string[] {
  const entries = readdirSync(dir);
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = resolve(dir, entry);
    if (statSync(fullPath).isDirectory()) {
      files.push(...collectFiles(fullPath));
    } else {
      files.push(fullPath);
    }
  }
  return files;
}

describe("security & privacy verification", () => {
  it("never imports server-only secrets, Gemini client, or admin client inside 'use client' components", () => {
    const srcFiles = collectFiles(resolve(REPO_ROOT, "src")).filter(
      (file) => file.endsWith(".ts") || file.endsWith(".tsx"),
    );

    const forbiddenInClient = [
      "@/lib/env.server",
      "@/lib/gemini/client",
      "createSupabaseAdminClient",
      "SUPABASE_SERVICE_ROLE_KEY",
      "GEMINI_API_KEY",
    ];

    for (const file of srcFiles) {
      const content = readFileSync(file, "utf8");
      const trimmedStart = content.trimStart();
      if (
        trimmedStart.startsWith('"use client"') ||
        trimmedStart.startsWith("'use client'")
      ) {
        for (const pattern of forbiddenInClient) {
          expect(
            content.includes(pattern),
            `Client file ${file} must not reference ${pattern}`,
          ).toBe(false);
        }
      }
    }
  });

  it("keeps .env.example placeholder-only and .gitignore covering .env files", () => {
    const gitignore = readFileSync(resolve(REPO_ROOT, ".gitignore"), "utf8");
    expect(gitignore).toContain(".env");
    expect(gitignore).toContain(".env.*");
    expect(gitignore).toContain("!.env.example");

    const envExample = readFileSync(resolve(REPO_ROOT, ".env.example"), "utf8");
    expect(envExample).not.toMatch(/AIza[0-9A-Za-z_-]{20,}/);
    expect(envExample).not.toMatch(/eyJ[0-9A-Za-z_-]{15,}\./);
    expect(envExample).toContain("your-google-gemini-api-key");
    expect(envExample).toContain("your-supabase-service-role-key");
  });

  it("ignores placeholder env values and never exposes server secrets via getPublicEnv()", () => {
    const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const prevAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const prevService = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const prevGemini = process.env.GEMINI_API_KEY;

    try {
      process.env.NEXT_PUBLIC_SUPABASE_URL = "https://your-project-ref.supabase.co";
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "your-supabase-anon-or-publishable-key";
      process.env.SUPABASE_SERVICE_ROLE_KEY = "your-supabase-service-role-key";
      process.env.GEMINI_API_KEY = "your-google-gemini-api-key";

      const pub = getPublicEnv();
      const srv = getServerEnv();

      expect(pub.isSupabaseConfigured).toBe(false);
      expect(pub.supabaseAnonKey).toBeNull();
      expect("geminiApiKey" in pub).toBe(false);
      expect("supabaseServiceRoleKey" in pub).toBe(false);
      expect(srv.isGeminiConfigured).toBe(false);
      expect(srv.isSupabaseAdminConfigured).toBe(false);
    } finally {
      process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = prevAnon;
      process.env.SUPABASE_SERVICE_ROLE_KEY = prevService;
      process.env.GEMINI_API_KEY = prevGemini;
    }
  });

  it("enforces RLS, owner_id checks, search_path hardening, and checklist approval trigger across all SQL tables", () => {
    const migration = readFileSync(
      resolve(
        REPO_ROOT,
        "supabase/migrations/20261205000001_initial_schema.sql",
      ),
      "utf8",
    );

    const tables = [
      "projects",
      "requirements",
      "requirement_evidence",
      "missing_information",
      "clarification_questions",
      "clarification_responses",
      "requirement_briefs",
      "checklist_tasks",
      "readiness_assessments",
    ];

    for (const table of tables) {
      expect(migration).toContain(
        `alter table public.${table} enable row level security;`,
      );
      expect(migration).toMatch(
        new RegExp(`on public\\.${table} for select\\s+using \\(auth\\.uid\\(\\) = owner_id\\)`, "i"),
      );
      expect(migration).toMatch(
        new RegExp(`on public\\.${table} for delete\\s+using \\(auth\\.uid\\(\\) = owner_id\\)`, "i"),
      );
    }

    expect(migration).toContain("set search_path = ''");
    expect(migration).toContain("trg_checklist_tasks_require_approved");
    expect(migration).toContain("if req_approval <> 'approved' then");
  });

  it("denies cross-user ownership and strips internal error details in API error responses", async () => {
    const denied = assertResourceOwnership("owner-a", "owner-b");
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.response.status).toBe(403);
    }

    const originalError = console.error;
    console.error = () => {};
    try {
      const response = handleRouteError(
        new Error("Sensitive DB string: postgres://user:pass@host/db"),
      );
      expect(response.status).toBe(500);
      const body = (await response.json()) as {
        ok: boolean;
        error: { code: string; message: string; details?: unknown };
      };
      expect(body.ok).toBe(false);
      expect(body.error.code).toBe("INTERNAL_ERROR");
      expect(body.error.message).toBe("An unexpected server error occurred.");
      expect(body.error.details).toBeUndefined();
      expect(JSON.stringify(body)).not.toContain("postgres://");
    } finally {
      console.error = originalError;
    }
  });
});

import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { AppSupabaseClient } from "@/lib/supabase/server";
import {
  analysisSourceInputSchema,
  CANONICAL_OUTER_WHITESPACE_CHARS,
  checkProjectSourceLimits,
  createProjectSourceInputSchema,
  MAX_AGGREGATE_SOURCE_TEXT_LENGTH,
  MAX_SOURCE_TEXT_LENGTH,
  MIN_SOURCE_TEXT_LENGTH,
  multiSourceAnalysisRequestSchema,
  normalizeSourceLabel,
  normalizeSourceText,
  normalizeStandaloneProjectSourceInput,
  projectSourceRawTextSchema,
  runAnalysisRequestSchema,
  serializeSourceForClaimAnalysisRun,
  updateProjectSourceInputSchema,
} from "@/lib/validation";
import { SupabaseProjectService } from "@/services";
import type { Database } from "@/types";

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const SOURCE_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "aaaa1111-1111-4111-8111-111111111111";

type ProjectRow = Database["public"]["Tables"]["projects"]["Row"];
type ProjectSourceRow = Database["public"]["Tables"]["project_sources"]["Row"];

/**
 * Simulates PostgreSQL `pg_catalog.btrim(value, c_trim_chars)` + `pg_catalog.md5(...)`
 * locally in JS so unit/contract tests can verify hash and dedup parity across
 * client-side Zod schemas and SQL Migration 000009 without hitting live Postgres.
 */
function simulatePgBtrim(value: string, trimChars: string): string {
  const trimSet = new Set(Array.from(trimChars));
  const chars = Array.from(value);
  let start = 0;
  let end = chars.length;

  while (start < end && trimSet.has(chars[start]!)) {
    start++;
  }
  while (end > start && trimSet.has(chars[end - 1]!)) {
    end--;
  }

  return chars.slice(start, end).join("");
}

function md5Hex(text: string): string {
  return createHash("md5").update(text, "utf8").digest("hex");
}

function createFakeProjectSupabase(
  existingSources: ProjectSourceRow[] = [],
  onRpc?: (
    fn: string,
    params: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { code: string; message: string } | null }>,
): AppSupabaseClient {
  const project: ProjectRow = {
    id: PROJECT_ID,
    owner_id: USER_ID,
    name: "Normalization Test Project",
    client_name: null,
    summary: "Summary",
    raw_input_text: "Initial",
    status: "draft",
    readiness_score: null,
    created_at: "2026-12-07T10:00:00.000Z",
    updated_at: "2026-12-07T10:00:00.000Z",
  };

  return {
    async rpc(fn: string, params: Record<string, unknown>) {
      if (onRpc) {
        return onRpc(fn, params);
      }
      return { data: null, error: null };
    },
    from(table: string) {
      const chain = {
        select() {
          return chain;
        },
        eq() {
          return chain;
        },
        order() {
          return chain;
        },
        async maybeSingle() {
          return table === "projects"
            ? { data: project, error: null }
            : { data: null, error: null };
        },
        then<TResult1 = unknown, TResult2 = never>(
          onfulfilled?:
            | ((value: { data: unknown; error: null }) => TResult1 | PromiseLike<TResult1>)
            | null,
          onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
        ) {
          const data = table === "project_sources" ? existingSources : [project];
          return Promise.resolve({ data, error: null }).then(
            onfulfilled,
            onrejected,
          );
        },
      };
      return chain;
    },
  } as unknown as AppSupabaseClient;
}

describe("P4.2.4 Canonical Source Normalization, Hash Parity, and Deduplication Contracts", () => {
  const CORE_BODY =
    "Section 1:\tAuthentication & RBAC\r\n  - Admins export audit logs\n\n\tSection 2: Retention is 90 days.";

  it("removes leading and trailing spaces, tabs, LF, CRLF, and Unicode whitespace identically to PostgreSQL c_trim_chars", () => {
    const paddedVariants = [
      `   ${CORE_BODY}   `,
      `\t\t${CORE_BODY}\t\t`,
      `\n\n${CORE_BODY}\n\n`,
      `\r\n\r\n${CORE_BODY}\r\n\r\n`,
      `\u00a0\u2003\ufeff\t\r\n ${CORE_BODY} \u3000\u2028\u202f\u000b\f\r\n`,
    ];

    for (const raw of paddedVariants) {
      expect(normalizeSourceText(raw)).toBe(CORE_BODY);
      expect(simulatePgBtrim(raw, CANONICAL_OUTER_WHITESPACE_CHARS)).toBe(
        CORE_BODY,
      );
    }

    // Verify every single character in CANONICAL_OUTER_WHITESPACE_CHARS is stripped cleanly
    for (const ch of Array.from(CANONICAL_OUTER_WHITESPACE_CHARS)) {
      expect(normalizeSourceText(`${ch}${CORE_BODY}${ch}`)).toBe(CORE_BODY);
      expect(
        simulatePgBtrim(`${ch}${CORE_BODY}${ch}`, CANONICAL_OUTER_WHITESPACE_CHARS),
      ).toBe(CORE_BODY);
    }
  });

  it("preserves all internal spaces, tabs, blank lines, LF, and CRLF unchanged", () => {
    const wrapped = `\r\n\t  ${CORE_BODY}  \t\r\n`;
    const created = createProjectSourceInputSchema.parse({
      projectId: PROJECT_ID,
      sourceType: "document",
      sourceLabel: "\t\n  Scope Document \r\n",
      rawText: wrapped,
    });
    const updated = updateProjectSourceInputSchema.parse({
      projectId: PROJECT_ID,
      sourceId: SOURCE_ID,
      rawText: wrapped,
    });
    const analyzed = analysisSourceInputSchema.parse({
      sourceTempKey: "src-1",
      sourceType: "document",
      sourceLabel: "\u00a0Scope Document\u2003",
      sourceText: wrapped,
    });

    expect(created.sourceLabel).toBe("Scope Document");
    expect(created.rawText).toBe(CORE_BODY);
    expect(updated.rawText).toBe(CORE_BODY);
    expect(analyzed.sourceLabel).toBe("Scope Document");
    expect(analyzed.sourceText).toBe(CORE_BODY);

    expect(created.rawText).toContain("\tAuthentication");
    expect(created.rawText).toContain("\r\n  - Admins");
    expect(created.rawText).toContain("\n\n\tSection 2");
  });

  it("rejects whitespace-only inputs across spaces, tabs, LF, CRLF, and Unicode whitespace", () => {
    const whitespaceOnlyInputs = [
      "",
      " ".repeat(40),
      "\t".repeat(40),
      "\n".repeat(40),
      "\r\n".repeat(25),
      "\u00a0\u1680\u2003\u2028\u2029\u3000\ufeff".repeat(6),
    ];

    for (const input of whitespaceOnlyInputs) {
      expect(projectSourceRawTextSchema.safeParse(input).success).toBe(false);
      expect(
        analysisSourceInputSchema.safeParse({
          sourceTempKey: "src-1",
          sourceType: "note",
          sourceLabel: "Valid Label",
          sourceText: input,
        }).success,
      ).toBe(false);
      expect(
        runAnalysisRequestSchema.safeParse({
          projectId: PROJECT_ID,
          sourceText: input,
        }).success,
      ).toBe(false);
      expect(checkProjectSourceLimits([], input).ok).toBe(false);
    }

    // Labels composed only of tabs/CRLF/NBSP also fail
    for (const blankLabel of ["   ", "\t\t", "\r\n", "\u00a0\ufeff"]) {
      expect(
        createProjectSourceInputSchema.safeParse({
          projectId: PROJECT_ID,
          sourceType: "note",
          sourceLabel: blankLabel,
          rawText: CORE_BODY,
        }).success,
      ).toBe(false);
    }
  });

  it("enforces exact 20..50,000 and 180,000 length bounds strictly after outer normalization", () => {
    const exactly19 = "a".repeat(MIN_SOURCE_TEXT_LENGTH - 1);
    const padded19 = `  \t\r\n${exactly19}\r\n\t  `;
    expect(projectSourceRawTextSchema.safeParse(padded19).success).toBe(false);
    expect(
      analysisSourceInputSchema.safeParse({
        sourceTempKey: "s1",
        sourceType: "note",
        sourceLabel: "Len 19",
        sourceText: padded19,
      }).success,
    ).toBe(false);
    expect(checkProjectSourceLimits([], padded19).ok).toBe(false);

    const exactly20 = "b".repeat(MIN_SOURCE_TEXT_LENGTH);
    const padded20 = ` \t\r\n\u00a0${exactly20}\u00a0\r\n\t `;
    expect(projectSourceRawTextSchema.parse(padded20)).toBe(exactly20);
    expect(
      analysisSourceInputSchema.parse({
        sourceTempKey: "s1",
        sourceType: "note",
        sourceLabel: "Len 20",
        sourceText: padded20,
      }).sourceText,
    ).toBe(exactly20);
    expect(checkProjectSourceLimits([], padded20).ok).toBe(true);

    // Max 50,000 post-normalization passes even if outer padding pushes raw length above 50,000
    const exactly50k = "c".repeat(MAX_SOURCE_TEXT_LENGTH);
    const padded50k = `\r\n\t  ${exactly50k}  \t\r\n`;
    expect(padded50k.length).toBeGreaterThan(MAX_SOURCE_TEXT_LENGTH);
    expect(projectSourceRawTextSchema.parse(padded50k)).toBe(exactly50k);
    expect(
      analysisSourceInputSchema.parse({
        sourceTempKey: "s-max",
        sourceType: "document",
        sourceLabel: "Max 50k",
        sourceText: padded50k,
      }).sourceText,
    ).toBe(exactly50k);
    expect(checkProjectSourceLimits([], padded50k).ok).toBe(true);

    // 50,001 after normalization is rejected everywhere
    const over50k = "d".repeat(MAX_SOURCE_TEXT_LENGTH + 1);
    expect(projectSourceRawTextSchema.safeParse(over50k).success).toBe(false);
    expect(
      analysisSourceInputSchema.safeParse({
        sourceTempKey: "s-over",
        sourceType: "document",
        sourceLabel: "Over 50k",
        sourceText: over50k,
      }).success,
    ).toBe(false);
    expect(checkProjectSourceLimits([], over50k).ok).toBe(false);

    // 180,000 aggregate boundary counts normalized length rather than raw untrimmed padding
    const paddedExactCapChunk = `\r\n\t   ${"e".repeat(20)}   \t\r\n`;
    const limitPass = checkProjectSourceLimits(
      [{ id: "existing-1", charCount: MAX_AGGREGATE_SOURCE_TEXT_LENGTH - 20 }],
      paddedExactCapChunk,
    );
    expect(limitPass).toEqual({
      ok: true,
      totalSourcesAfter: 2,
      aggregateCharsAfter: MAX_AGGREGATE_SOURCE_TEXT_LENGTH,
    });

    const multiAnalysisPass = multiSourceAnalysisRequestSchema.safeParse({
      projectId: PROJECT_ID,
      sources: [
        {
          sourceTempKey: "s1",
          sourceType: "document",
          sourceLabel: "C1",
          sourceText: `\n ${"x".repeat(45_000)} \n`,
        },
        {
          sourceTempKey: "s2",
          sourceType: "document",
          sourceLabel: "C2",
          sourceText: `\t${"y".repeat(45_000)}\t`,
        },
        {
          sourceTempKey: "s3",
          sourceType: "document",
          sourceLabel: "C3",
          sourceText: `\r\n${"z".repeat(45_000)}\r\n`,
        },
        {
          sourceTempKey: "s4",
          sourceType: "document",
          sourceLabel: "C4",
          sourceText: ` ${"w".repeat(45_000)} `,
        },
      ],
    });
    expect(multiAnalysisPass.success).toBe(true);
  });

  it("produces identical canonical text, omitted contentHash RPC shape, and MD5 deduplication tuples across source creation, update, and analysis", () => {
    const variants = [
      {
        label: "  Kickoff Call Notes  ",
        text: `  ${CORE_BODY}  `,
      },
      {
        label: "\tKickoff Call Notes\t",
        text: `\t\t${CORE_BODY}\t`,
      },
      {
        label: "\r\nKickoff Call Notes\n",
        text: `\r\n${CORE_BODY}\n`,
      },
      {
        label: "\u00a0Kickoff Call Notes\ufeff",
        text: `\u00a0\u2003\ufeff${CORE_BODY}\u3000`,
      },
    ];

    const dedupTuples = new Set<string>();
    const hashes = new Set<string>();

    for (const variant of variants) {
      const created = createProjectSourceInputSchema.parse({
        projectId: PROJECT_ID,
        sourceType: "transcript",
        sourceLabel: variant.label,
        rawText: variant.text,
      });
      const updated = updateProjectSourceInputSchema.parse({
        projectId: PROJECT_ID,
        sourceId: SOURCE_ID,
        sourceType: "transcript",
        sourceLabel: variant.label,
        rawText: variant.text,
      });
      const analyzed = analysisSourceInputSchema.parse({
        sourceTempKey: "src-1",
        sourceType: "transcript",
        sourceLabel: variant.label,
        sourceText: variant.text,
      });

      const standaloneRpc = normalizeStandaloneProjectSourceInput({
        projectId: PROJECT_ID,
        sourceType: "transcript",
        sourceLabel: created.sourceLabel,
        rawText: created.rawText,
      });
      const analysisRpc = serializeSourceForClaimAnalysisRun(analyzed);

      // Verify analysis serializer intentionally omits contentHash so Postgres computes MD5 identically
      expect("contentHash" in analysisRpc).toBe(false);
      expect(normalizeSourceLabel(variant.label)).toBe("Kickoff Call Notes");
      expect(standaloneRpc.rawText).toBe(updated.rawText);
      expect(standaloneRpc.rawText).toBe(analysisRpc.sourceText);

      // Simulated PostgreSQL dedup key: (project_id, source_type, source_label, md5(raw_text))
      const createHash = md5Hex(
        simulatePgBtrim(standaloneRpc.rawText, CANONICAL_OUTER_WHITESPACE_CHARS),
      );
      const claimHash = md5Hex(analysisRpc.sourceText);
      expect(createHash).toBe(claimHash);

      hashes.add(createHash);
      dedupTuples.add(
        JSON.stringify([
          PROJECT_ID,
          standaloneRpc.sourceType,
          standaloneRpc.sourceLabel,
          createHash,
        ]),
      );
    }

    // All logically identical submissions collapse to exactly 1 canonical hash & dedup row
    expect(hashes.size).toBe(1);
    expect(dedupTuples.size).toBe(1);
  });

  it("sends canonical trimmed payload through create_project_source RPC without client capacity pre-block", async () => {
    const rpcCalls: Array<{ fn: string; params: Record<string, unknown> }> = [];
    const exactBody = "z".repeat(20);
    const supabase = createFakeProjectSupabase(
      [
        {
          id: SOURCE_ID,
          project_id: PROJECT_ID,
          owner_id: USER_ID,
          source_type: "document",
          source_label: "Existing Large Source",
          content_hash: md5Hex("q".repeat(179_980)),
          raw_text: "q".repeat(179_980),
          char_count: MAX_AGGREGATE_SOURCE_TEXT_LENGTH - 20,
          created_at: "2026-12-07T11:00:00.000Z",
          updated_at: "2026-12-07T11:00:00.000Z",
        },
      ],
      async (fn, params) => {
        rpcCalls.push({ fn, params });
        return {
          data: {
            replayed: false,
            source: {
              id: "33333333-3333-4333-8333-333333333333",
              projectId: PROJECT_ID,
              sourceType: "note",
              sourceLabel: "Normalized Fit",
              contentHash: md5Hex(exactBody),
              rawText: exactBody,
              charCount: exactBody.length,
              createdAt: "2026-12-07T12:00:00.000Z",
              updatedAt: "2026-12-07T12:00:00.000Z",
            },
          },
          error: null,
        };
      },
    );
    const service = new SupabaseProjectService();

    const result = await service.createProjectSource(
      { userId: USER_ID, supabase },
      {
        projectId: PROJECT_ID,
        sourceType: "note",
        sourceLabel: "\tNormalized Fit\r\n",
        rawText: `\r\n\t  ${exactBody}  \t\r\n`,
      },
    );

    expect(rpcCalls).toEqual([
      {
        fn: "create_project_source",
        params: {
          p_project_id: PROJECT_ID,
          p_source_type: "note",
          p_source_label: "Normalized Fit",
          p_raw_text: exactBody,
        },
      },
    ]);
    expect(result.replayed).toBe(false);
    expect(result.source.charCount).toBe(20);
  });
});

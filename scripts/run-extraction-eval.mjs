import { resolve } from "node:path";
import { createServer } from "vite";

const workspaceRoot = process.cwd();

async function main() {
  const server = await createServer({
    root: workspaceRoot,
    logLevel: "silent",
    optimizeDeps: {
      noDiscovery: true,
    },
    resolve: {
      alias: {
        "@": resolve(workspaceRoot, "src"),
        "server-only": resolve(workspaceRoot, "tests/mocks/server-only.ts"),
      },
    },
    server: {
      middlewareMode: true,
    },
  });

  try {
    const evalModule = await server.ssrLoadModule(
      resolve(workspaceRoot, "scripts/evaluate-extraction.ts"),
    );

    if (typeof evalModule.runExtractionEvaluation !== "function") {
      throw new Error(
        "scripts/evaluate-extraction.ts did not export runExtractionEvaluation().",
      );
    }

    const report = await evalModule.runExtractionEvaluation(
      process.argv.slice(2),
    );
    if (report.failedBriefCount > 0) {
      process.exitCode = 1;
    }
  } finally {
    await server.close();
  }
}

main().catch((error) => {
  const safeMessage =
    error instanceof Error
      ? error.message
          .replace(/([?&]key=)[^&\s]+/gi, "$1[REDACTED]")
          .replace(/\bAIza[0-9A-Za-z_-]{10,}\b/g, "[REDACTED_API_KEY]")
      : "Unknown evaluation failure.";
  console.error(`[Extraction Evaluation Error] ${safeMessage}`);
  process.exitCode = 1;
});

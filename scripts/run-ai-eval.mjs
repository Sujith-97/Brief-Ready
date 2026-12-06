import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { build } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "..");
const tempDir = mkdtempSync(resolve(tmpdir(), "briefready-eval-"));
const outFile = resolve(tempDir, "eval-cli.cjs");

try {
  await build({
    entryPoints: [resolve(repoRoot, "src/lib/gemini/eval-cli.ts")],
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node22",
    outfile: outFile,
    alias: {
      "@": resolve(repoRoot, "src"),
    },
    logLevel: "silent",
  });

  const result = spawnSync(process.execPath, [outFile, ...process.argv.slice(2)], {
    stdio: "inherit",
    cwd: repoRoot,
    env: process.env,
  });

  process.exit(result.status ?? 1);
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}

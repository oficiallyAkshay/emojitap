import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

test("the packed tarball installs clean, imports and runs its bin", async () => {
  const out = mkdtempSync(path.join(tmpdir(), "emojitap-pack-"));
  try {
    execFileSync("npm", ["pack", "--ignore-scripts", "--pack-destination", out], {
      cwd: root,
      stdio: "ignore",
    });
    const tgz = readdirSync(out).find((f) => f.endsWith(".tgz"));
    assert.ok(tgz, "npm pack made a tarball");
    // @ts-expect-error plain .mjs script without types
    const { smokeInstall } = await import("../scripts/smoke-install.mjs");
    assert.match(smokeInstall(path.join(out, tgz)), /^\d+\.\d+\.\d+/);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

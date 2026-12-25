// Clean-install smoke test. Usage: node scripts/smoke-install.mjs <tarball-or-registry-spec>
// Installs the package into an empty folder, imports it, and runs its bin.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function smokeInstall(spec) {
  const dir = mkdtempSync(path.join(tmpdir(), "emojitap-smoke-"));
  try {
    writeFileSync(path.join(dir, "package.json"), '{"name":"smoke","private":true,"type":"module"}\n');
    const run = (cmd, args) =>
      execFileSync(cmd, args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    run("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund", spec]);
    const lib = run("node", [
      "--input-type=module",
      "-e",
      'import * as m from "emojitap"; if (typeof m.react !== "function" || !m.VERSION) process.exit(1); console.log(m.VERSION)',
    ]).trim();
    const bin = path.join(dir, "node_modules", ".bin", "emojitap");
    const cli = run(bin, ["--version"]).trim();
    if (cli !== lib) throw new Error(`bin version ${cli} differs from library ${lib}`);
    return lib;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const spec = process.argv[2];
  if (!spec) {
    console.error("usage: node scripts/smoke-install.mjs <tarball-or-spec>");
    process.exit(2);
  }
  console.log(`smoke ok: emojitap ${smokeInstall(spec.endsWith(".tgz") ? path.resolve(spec) : spec)}`);
}

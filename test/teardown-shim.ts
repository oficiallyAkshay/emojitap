import { chmod, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Puts an `emojitap` command that runs this repo's source CLI first on PATH; returns a restore function. */
export async function useEmojitapOnPath(dir: string): Promise<() => void> {
  const cli = fileURLToPath(new URL("../src/hook/cli.ts", import.meta.url));
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, "emojitap");
  await writeFile(file, `#!/bin/sh\nexec node --experimental-strip-types --no-warnings "${cli}" "$@"\n`);
  await chmod(file, 0o755);
  const original = process.env.PATH;
  process.env.PATH = `${dir}${path.delimiter}${original}`;
  return () => {
    process.env.PATH = original;
  };
}

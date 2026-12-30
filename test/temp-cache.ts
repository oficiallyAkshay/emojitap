import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/** Points XDG_CACHE_HOME at a fresh temp folder; `restore()` puts it back and removes the folder. */
export async function useTempCache(prefix = "emojitap-cache-") {
  const root = await mkdtemp(path.join(os.tmpdir(), prefix));
  const original = process.env.XDG_CACHE_HOME;
  process.env.XDG_CACHE_HOME = root;
  return {
    root,
    async restore() {
      if (original === undefined) delete process.env.XDG_CACHE_HOME;
      else process.env.XDG_CACHE_HOME = original;
      await rm(root, { recursive: true, force: true });
    },
  };
}

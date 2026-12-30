import { readdirSync } from "node:fs";

/** The name of every surface file in a folder (data/surfaces), found by folder so a new one needs no test edit. */
export function surfaceNames(dir: string | URL): string[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.slice(0, -".json".length))
    .sort();
}

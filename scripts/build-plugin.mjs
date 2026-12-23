// Copies the built library and its data into the Claude Code plugin folder. Claude Code
// installs a plugin by copying its folder alone, so the plugin must carry its own copy.
import { cpSync, rmSync } from "node:fs";

const plugin = "plugins/emojitap";
for (const dir of ["dist", "data"]) {
  rmSync(`${plugin}/${dir}`, { recursive: true, force: true });
  cpSync(dir, `${plugin}/${dir}`, { recursive: true });
}

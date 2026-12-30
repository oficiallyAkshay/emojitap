// Copies the built JavaScript (no type files) and the data the hook reads into the Claude Code plugin folder.
// Claude Code installs a plugin by copying its folder alone, so the plugin must carry its own copy.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const plugin = "plugins/emojitap";
rmSync(`${plugin}/dist`, { recursive: true, force: true });
cpSync("dist", `${plugin}/dist`, { recursive: true, filter: (src) => !src.endsWith(".d.ts") });
rmSync(`${plugin}/data`, { recursive: true, force: true });
mkdirSync(`${plugin}/data`, { recursive: true });
for (const file of ["vocab.json", "glyphs.json", "subgroups.json"]) {
  cpSync(`data/${file}`, `${plugin}/data/${file}`);
}
mkdirSync(`${plugin}/data/surfaces`, { recursive: true });
for (const file of ["github.json", "terminal.json"]) {
  cpSync(`data/surfaces/${file}`, `${plugin}/data/surfaces/${file}`);
}

// The plugin and the mod take their version from package.json, so an installed copy sees each release.
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
for (const file of [`${plugin}/.claude-plugin/plugin.json`, "mods/emojitap/.claude-plugin/plugin.json"]) {
  const text = readFileSync(file, "utf8");
  writeFileSync(file, text.replace(/("version": )"[^"]*"/, `$1"${version}"`));
}

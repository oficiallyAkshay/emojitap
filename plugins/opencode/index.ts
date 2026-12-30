// emojitap for OpenCode v2, server half: records each step in emojitap's session file.
// The CLI half (tui.tsx) shows it in the prompt footer. API:
// https://opencode.ai/v2/docs/build/plugins/ (fetched 2026-10-11).
// Documented, fixture-tested, not live-tested.
import { Plugin } from "@opencode/plugin";
import { setup } from "./setup.ts";

export default Plugin.define({ id: "emojitap", setup });

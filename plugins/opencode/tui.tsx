// emojitap for OpenCode v2, CLI half: the current step's emoji in the prompt footer.
// API: https://opencode.ai/v2/docs/build/plugins/cli/ (fetched 2026-10-11).
// Documented, fixture-tested, not live-tested.
import { mkdirSync, watch } from "node:fs";
import { Plugin, usePlugin } from "@opencode/plugin/tui";
import { createSignal, onCleanup } from "solid-js";
import { cacheDir, isSessionFile } from "../../src/hook/session-state.ts";
import { currentStep, record } from "./emojitap.ts";

/** emojitap's session-state directory (src/hook/session-state.ts); every hook write lands here. */
const STATE_DIR = cacheDir();

function Step(props: { sessionID: string }) {
  const context = usePlugin();
  const [text, setText] = createSignal("");
  // One read in flight at a time; changes that land meanwhile ask for one more read, so
  // a burst of writes costs at most one extra process.
  let reading = false;
  let stale = false;
  const refresh = async () => {
    stale = true;
    if (reading) return;
    reading = true;
    while (stale) {
      stale = false;
      setText(await currentStep(props.sessionID));
    }
    reading = false;
  };
  // Reread when a hook writes the session file, not on every server event (which
  // includes each streamed text delta).
  mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  const watcher = watch(STATE_DIR, (_event, filename) => {
    if (isSessionFile(filename, props.sessionID)) void refresh();
  });
  // The run's end has no server hook; the CLI's own event records it.
  const stopDone = context.data.on("session.execution.succeeded", () =>
    record({ event: "session.execution.succeeded", sessionID: props.sessionID }),
  );
  onCleanup(() => {
    watcher.close();
    stopDone();
  });
  void refresh();
  return <text>{text()}</text>;
}

export default Plugin.define({
  id: "emojitap.cli",
  setup(context) {
    return context.ui.slot({
      append: "prompt.footer.status",
      render: ({ sessionID }) => <Step sessionID={sessionID} />,
    });
  },
});

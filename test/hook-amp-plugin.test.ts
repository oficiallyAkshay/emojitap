import assert from "node:assert/strict";
import { test } from "node:test";
import emojitap from "../plugins/amp/emojitap.ts";

type Handler = (event: Record<string, unknown>) => unknown;

/**
 * The parts of Amp's PluginAPI the plugin touches, recording what it does with them.
 * `onCommand`, when given, replaces the fixed `stdout` reply and can reject a specific
 * call by index to simulate `amp.$` failing on one event.
 */
function fakeAmp(
  stdout: string,
  onCommand?: (index: number) => { exitCode: number; stdout: string } | "reject",
) {
  const handlers = new Map<string, Handler>();
  const commands: string[] = [];
  const shown: string[] = [];
  const amp = {
    createStatusItem: () => ({ update: ({ text }: { text: string }) => shown.push(text) }),
    on: (event: string, handler: Handler) => handlers.set(event, handler),
    $: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const index = commands.length;
      commands.push(
        strings.reduce((line, part, i) => line + part + (i < values.length ? values[i] : ""), ""),
      );
      if (onCommand) {
        const result = onCommand(index);
        if (result === "reject") throw new Error("amp.$ rejected");
        return { ...result, stderr: "" };
      }
      return { exitCode: 0, stdout, stderr: "" };
    },
  };
  // biome-ignore lint/suspicious/noExplicitAny: a structural stand-in for the real PluginAPI type
  emojitap(amp as any);
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  return { handlers, commands, shown, settle };
}

test("the Amp plugin never answers tool.call, so Amp's own approval flow is untouched", () => {
  const { handlers } = fakeAmp("");
  assert.deepEqual([...handlers.keys()].sort(), ["agent.end", "agent.start", "session.start", "tool.result"]);
});

test("the Amp plugin forwards a finished tool to emojitap and shows its step, returning no result change", async () => {
  const { handlers, commands, shown, settle } = fakeAmp("📖 reading\n");
  const event = {
    tool: "Read",
    input: { path: "/repo/a.ts" },
    status: "done",
    thread: { id: "T-1" },
    output: "x",
  };
  assert.equal(handlers.get("tool.result")?.(event), undefined);
  await settle();

  const sent = JSON.parse(commands[0].replace(/^EMOJITAP_EVENT=/, "").replace(/ emojitap hook amp$/, ""));
  assert.deepEqual(sent, {
    event: "tool.result",
    status: "done",
    tool: "Read",
    input: event.input,
    thread: event.thread,
  });
  assert.deepEqual(shown, ["📖 reading"]);
});

test("the Amp plugin applies updates in event order and skips empty output", async () => {
  const { handlers, commands, shown, settle } = fakeAmp("");
  handlers.get("agent.start")?.({ thread: { id: "T-2" }, message: "hi", id: "m" });
  handlers.get("agent.end")?.({ thread: { id: "T-2" }, status: "done", messages: [] });
  await settle();
  assert.match(commands[0], /"event":"agent.start"/);
  assert.match(commands[1], /"event":"agent.end","status":"done"/);
  assert.doesNotMatch(commands[1], /messages/);
  assert.deepEqual(shown, []);
});

test("one rejected amp.$ call does not stop later status updates", async () => {
  const { handlers, shown, settle } = fakeAmp("", (index) =>
    index === 0 ? "reject" : { exitCode: 0, stdout: "🏃 running" },
  );
  handlers.get("session.start")?.({ thread: { id: "T-3" } });
  handlers.get("agent.start")?.({ thread: { id: "T-3" } });
  await settle();
  assert.deepEqual(shown, ["🏃 running"]);
});

test("the Amp plugin keeps a 200 KiB tool input small enough to run the step command", async () => {
  const { handlers, commands, shown, settle } = fakeAmp("📖 reading");
  const big = "x".repeat(200 * 1024);
  handlers.get("tool.result")?.({
    tool: "shell_command",
    input: { command: `npm test ${big}`, path: `${big}/a.ts`, pattern: big, content: big },
    status: "done",
    thread: { id: "T-4" },
  });
  await settle();
  assert.ok(commands[0].length < 4096, `command was ${commands[0].length} characters`);
  const sent = JSON.parse(commands[0].replace(/^EMOJITAP_EVENT=/, "").replace(/ emojitap hook amp$/, ""));
  assert.match(sent.input.command, /^npm test /);
  assert.match(sent.input.path, /\.ts$/);
  assert.equal(typeof sent.input.pattern, "string");
  assert.equal(sent.input.content, undefined);
  assert.deepEqual(shown, ["📖 reading"]);
});

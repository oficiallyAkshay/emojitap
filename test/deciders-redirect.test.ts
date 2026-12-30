import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { decider as makeDecider } from "../src/deciders/decider.ts";
import { openaiStyle } from "../src/deciders/openai-style.ts";

const req = {
  question: "pick one",
  options: ["rocket", "package"],
  context: "pushed a commit",
  deadlineMs: 2000,
};

function listen(handler: Parameters<typeof createServer>[1]): Promise<Server> {
  return new Promise((resolve) => {
    const server = createServer(handler);
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

const base = (s: Server) => `http://127.0.0.1:${(s.address() as AddressInfo).port}`;

async function withRedirect(run: (from: string) => Promise<unknown>) {
  let followed = 0;
  const target = await listen((_req, res) => {
    followed++;
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: '{"answer":"rocket"}' } }] }));
  });
  const origin = await listen((_req, res) => {
    res.writeHead(302, { location: `${base(target)}/steal` });
    res.end();
  });
  try {
    const out = await run(base(origin));
    return { out, followed };
  } finally {
    origin.close();
    target.close();
  }
}

test("openai-style keeps with reason error when the server redirects", async () => {
  const { out, followed } = await withRedirect((from) =>
    openaiStyle({ url: `${from}/v1/chat`, model: "m" }).decide(req),
  );
  assert.deepEqual(out, { answer: "keep", reason: "error" });
  assert.equal(followed, 0);
});

test("the keyed decider keeps with reason error when the server redirects", async () => {
  const { out, followed } = await withRedirect((from) =>
    makeDecider({ apiKey: "test-key", baseURL: from }).decide(req),
  );
  assert.deepEqual(out, { answer: "keep", reason: "error" });
  assert.equal(followed, 0);
});

# Live run evidence

Raw output backing the "live-proven" claims in the [surfaces reference](../reference/surfaces.md)
and the [README](../../README.md#in-action). Each run called the real provider API through this
project's own adapter; nothing here is a fixture.

## Slack, 2026-10-11

Through [`src/adapters/slack.ts`](../../src/adapters/slack.ts), against one real message:

```
[2026-10-11T05:51:44.753Z] queued: ops={"add":["inbox_tray"],"remove":[]} now=["inbox_tray"] status_count=1
[2026-10-11T05:51:44.979Z] running: ops={"add":["runner"],"remove":["inbox_tray"]} now=["runner"] status_count=1
[2026-10-11T05:51:45.087Z] fun: ops={"add":["small_red_triangle"],"remove":[]} now=["runner","small_red_triangle"] status_count=1
[2026-10-11T05:51:45.363Z] done: ops={"add":["checkered_flag"],"remove":["runner","small_red_triangle"]} now=["checkered_flag"] status_count=1
E7 PASS message <test channel>/<message ts>
```

`status_count` stays 1 through every transition: the old status reaction is gone before the next
one lands. The fun pick (`small_red_triangle`) sits alongside `running` in its own slot and is
cleared when `done` lands.

## GitHub, 2026-10-11

Through [`src/adapters/github.ts`](../../src/adapters/github.ts), against one real issue:

```
[2026-10-11T05:51:59.678Z] running: ops={"add":["eyes"],"remove":[]} now=["eyes"] status_count=1
[2026-10-11T05:52:00.442Z] done: ops={"add":["rocket"],"remove":["eyes"]} now=["rocket"] status_count=1
E8 PASS issue #14
```

## Claude Code screenshot

[`docs/assets/claude-code-run.png`](../assets/claude-code-run.png): a real session reply,
prefixed with the glyph `emojitap pick` chose for the tool call that produced it.

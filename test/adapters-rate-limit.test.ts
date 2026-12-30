import assert from "node:assert/strict";
import { test } from "node:test";
import { parseRetryAfter } from "../src/adapters/rate-limit.ts";

test("parseRetryAfter reads seconds, an HTTP-date, and never returns under the minimum", () => {
  const now = Date.parse("Wed, 21 Oct 2015 07:28:00 GMT");
  assert.equal(parseRetryAfter("5", now), 5000);
  assert.equal(parseRetryAfter("Wed, 21 Oct 2015 07:28:10 GMT", now), 10_000);
  assert.equal(parseRetryAfter("Wed, 21 Oct 2015 07:00:00 GMT", now), 1000);
  assert.equal(parseRetryAfter("0", now), 1000);
  assert.equal(parseRetryAfter(null, now), 1000);
  assert.equal(parseRetryAfter("soon", now), 1000);
});

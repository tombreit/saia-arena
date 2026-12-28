// SPDX-FileCopyrightText: Thomas Breitner
//
// SPDX-License-Identifier: EUPL-1.2

import assert from "node:assert/strict";
import { test } from "node:test";
import { duration } from "../site/js/format.js";
import { isLow, limitProblem, Limits, used } from "../site/js/limits.js";

const headers = (values, kind = "requests") =>
  new Headers(
    Object.entries(values).flatMap(([window, [limit, remaining, reset]]) => [
      [`x-ratelimit-limit-${kind}-${window}`, String(limit)],
      [`x-ratelimit-remaining-${kind}-${window}`, String(remaining)],
      [`x-ratelimit-reset-${kind}-${window}`, String(reset)],
    ]),
  );

test("reads all windows and finds the one that runs out first", () => {
  const limits = new Limits();
  limits.update(headers({ "10s": [10, 9, 12], hour: [400, 399, 4852], day: [800, 793, 22852] }), 0);
  assert.deepEqual(
    limits.current(0).map(({ window, remaining }) => [window, remaining]),
    [
      ["10s", 9],
      ["hour", 399],
      ["day", 793],
    ],
  );
  assert.deepEqual(
    limits.requests(0).map(({ window }) => window),
    ["hour", "day"],
  );
  assert.equal(limits.tightest(0).window, "hour");
  limits.update(headers({ hour: [400, 390, 60], day: [800, 12, 9000] }), 60_000);
  assert.equal(limits.tightest(60_000).window, "day");
  assert.equal(isLow(limits.tightest(60_000)), true);
});

test("responses of one round may arrive in either order", () => {
  const limits = new Limits();
  limits.update(headers({ hour: [400, 397, 1000] }), 0);
  limits.update(headers({ hour: [400, 398, 1000] }), 200);
  assert.equal(limits.tightest(200).remaining, 397);
  limits.update(headers({ hour: [400, 399, 3600] }), 2_000_000);
  assert.equal(limits.tightest(2_000_000).remaining, 399);
});

test("a window is full again after its reset", () => {
  const limits = new Limits();
  limits.update(headers({ hour: [400, 0, 10] }), 0);
  assert.equal(limits.blocking(2, 9_000).window, "hour");
  assert.equal(limits.blocking(2, 10_000), null);
  assert.equal(limits.tightest(10_000).remaining, 400);
});

test("used requests fill up, start again after the reset, and are never negative", () => {
  const limits = new Limits();
  limits.update(headers({ hour: [400, 388, 10], day: [1000, 1001, 9000] }), 0);
  assert.deepEqual(limits.requests(0).map(used), [12, 0]);
  assert.deepEqual(limits.requests(10_000).map(used), [0, 0]);
});

test("a round needs as many requests as it has models", () => {
  const limits = new Limits();
  limits.update(headers({ "10s": [10, 3, 5], hour: [400, 200, 900] }), 0);
  assert.equal(limits.blocking(3, 0), null);
  assert.equal(limits.blocking(4, 0).window, "10s");
});

test("an empty budget blocks, a small one does not", () => {
  const limits = new Limits();
  limits.update(headers({ day: [100, 0.5, 60] }, "budget"), 0);
  assert.equal(limits.blocking(2, 0), null);
  assert.equal(limits.tightest(0), null);
  limits.update(headers({ day: [100, 0, 60] }, "budget"), 5000);
  assert.equal(limits.blocking(2, 5000).kind, "budget");
});

test("says why a prompt has to wait, and for how long", () => {
  const limits = new Limits();
  assert.equal(limitProblem(limits, 2), null);
  limits.update(headers({ hour: [400, 1, 600] }));
  assert.equal(limitProblem(limits, 1), null);
  assert.match(
    limitProblem(limits, 2),
    /^This needs 2 requests, and your API key has 1 left this hour\. It resets in 10\u00a0min\.$/,
  );
});

test("responses without limit headers change nothing", () => {
  const limits = new Limits();
  limits.update(new Headers({ "content-type": "application/json" }));
  assert.equal(limits.tightest(), null);
  assert.equal(limits.blocking(4), null);
});

test("durations", () => {
  assert.deepEqual(
    [400, 45_000, 600_000, 4_852_000, 7_200_000, 260_000_000].map((ms) => duration(ms).replaceAll("\u00a0", " ")),
    ["1 s", "45 s", "10 min", "81 min", "2 h", "3 days"],
  );
});

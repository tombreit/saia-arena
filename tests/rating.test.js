// SPDX-FileCopyrightText: Thomas Breitner
//
// SPDX-License-Identifier: EUPL-1.2

import assert from "node:assert/strict";
import { test } from "node:test";
import { countPairs, rate } from "../site/js/rating.js";

const pair = (a, b, winsA, winsB, ties = 0, bad = 0) => ({ a, b, winsA, winsB, ties, bad });
const near = (actual, expected, tolerance) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected} ± ${tolerance}`);

test("votes become counts, whichever side a model was on", () => {
  const votes = [
    { a: "x", b: "y", result: "a" },
    { a: "y", b: "x", result: "b" },
    { a: "y", b: "x", result: "a" },
    { a: "x", b: "y", result: "tie" },
    { a: "y", b: "x", result: "bad" },
  ];
  assert.deepEqual(countPairs(votes), [pair("x", "y", 2, 1, 1, 1)]);
});

test("nobody voted", () => {
  assert.deepEqual(rate([]), []);
});

test("a 10:1 record is a win share of 10 in 11", () => {
  const [first, second] = rate([pair("x", "y", 1000, 100)]);
  assert.equal(first.id, "x");
  near(first.share, 10 / 11, 0.002);
  near(first.share + second.share, 1, 1e-9);
});

test("recovers known win shares, although the models met unequally often", () => {
  const strength = { a: 6, b: 2, c: 1, d: 0.5 };
  const ids = Object.keys(strength);
  const chance = (a, b) => strength[a] / (strength[a] + strength[b]);
  const pairs = ids.flatMap((a, i) =>
    ids.slice(i + 1).map((b, j) => {
      const games = 3000 * (i + 1) * (j + 1);
      return pair(a, b, games * chance(a, b), games * chance(b, a));
    }),
  );
  const rated = rate(pairs);
  assert.deepEqual(
    rated.map(({ id }) => id),
    ids,
  );
  for (const { id, share, low, high } of rated) {
    const others = ids.filter((other) => other !== id);
    const truth = others.reduce((sum, other) => sum + chance(id, other), 0) / others.length;
    near(share, truth, 0.002);
    assert.ok(low < truth && truth < high);
  }
});

test("a win against a strong model counts more than one against a weak model", () => {
  const rated = rate([pair("strong", "weak", 9, 1), pair("strong", "x", 5, 5), pair("weak", "y", 5, 5)]);
  const share = Object.fromEntries(rated.map((entry) => [entry.id, entry.share]));
  assert.ok(share.x > share.y + 0.1);
});

test("both bad does not move the win share and is no game", () => {
  const [plain] = rate([pair("x", "y", 7, 3)]);
  const [withBad] = rate([pair("x", "y", 7, 3, 0, 50)]);
  assert.equal(plain.share, withBad.share);
  assert.equal(withBad.games, 10);
});

test("unbeaten models and separate groups stay finite, with wide intervals", () => {
  const rated = rate([pair("a", "b", 3, 0), pair("c", "d", 0, 1)]);
  for (const { share, low, high } of rated) assert.ok(0 < low && low < share && share < high && high < 1);
  assert.ok(rated.every(({ low, high }) => high - low > 0.4));
});

test("more votes narrow the interval", () => {
  const width = ([{ low, high }]) => high - low;
  assert.ok(width(rate([pair("x", "y", 300, 100)])) < width(rate([pair("x", "y", 30, 10)])));
});

test("the best model comes first, equal ones by name", () => {
  assert.deepEqual(
    rate([pair("a", "c", 1, 9), pair("b", "c", 1, 9)]).map(({ id }) => id),
    ["c", "a", "b"],
  );
});

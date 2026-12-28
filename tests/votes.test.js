// SPDX-FileCopyrightText: Thomas Breitner
//
// SPDX-License-Identifier: EUPL-1.2

import assert from "node:assert/strict";
import { test } from "node:test";
import { newRoundId, Votes } from "../site/js/votes.js";

class MemoryStorage extends Map {
  getItem(key) {
    return this.get(key) ?? null;
  }
  setItem(key, value) {
    this.set(key, value);
  }
}
const vote = (round, result = "a") => ({ round, a: "x", b: "y", result });

test("a vote stays in this browser: adding it never uses the network", () => {
  const votes = new Votes({ storage: new MemoryStorage(), fetch: () => assert.fail("nothing may be sent") });
  votes.add(vote("r1"));
  votes.add(vote("r2", "tie"));
  assert.deepEqual(
    votes.all().map(({ round, a, b, result }) => ({ round, a, b, result })),
    [vote("r1"), vote("r2", "tie")],
  );
});

test("publishing sends this one vote, once, and nothing but its four fields", async () => {
  const sent = [];
  const votes = new Votes({
    storage: new MemoryStorage(),
    fetch: async (url, { method, body, credentials }) => {
      sent.push([method, url, credentials, JSON.parse(body)]);
      return new Response("{}", { status: 201 });
    },
  });
  votes.add(vote("r1"));
  votes.add(vote("r2"));
  assert.equal(await votes.publish({ ...vote("r2"), at: "now", prompt: "secret" }), "published");
  assert.deepEqual(sent, [["POST", "api/votes", "omit", vote("r2")]]);
});

test("the page of another instance talks to the vote store it was given", async () => {
  const asked = [];
  const fetch = async (url) => {
    asked.push(url);
    return Response.json({ votes: 0, pairs: [] });
  };
  const votes = new Votes({ store: "https://store.example", storage: new MemoryStorage(), fetch });
  await votes.publish(vote("r1"));
  await votes.results();
  assert.deepEqual(asked, ["https://store.example/api/votes", "https://store.example/api/results"]);
});

test("a failed attempt is reported and not repeated", async () => {
  let attempts = 0;
  const failing = (outcome) => async () => {
    attempts += 1;
    return outcome();
  };
  const offline = () => {
    throw new TypeError("offline");
  };
  const votes = new Votes({ storage: new MemoryStorage(), fetch: failing(offline) });
  assert.equal(await votes.publish(vote("r1")), "failed");
  for (const status of [403, 429, 500, 503]) {
    votes.fetch = failing(() => new Response("{}", { status }));
    assert.equal(await votes.publish(vote("r1")), "failed", String(status));
  }
  votes.fetch = failing(() => new Response("{}", { status: 400 }));
  assert.equal(await votes.publish(vote("r1")), "refused");
  assert.equal(attempts, 6);
});

test("round ids are random UUIDs", () => {
  const ids = Array.from({ length: 100 }, newRoundId);
  for (const id of ids) assert.match(id, /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  assert.equal(new Set(ids).size, 100);
});

// SPDX-FileCopyrightText: Thomas Breitner
//
// SPDX-License-Identifier: EUPL-1.2

// Where the visitor's API key goes: to SAIA, and into one place in the browser. See README.md, "The way of the API key".

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import { SAIA } from "../config/arena.js";

const KEY = "saia-arena.api-key";

class FakeStorage extends Map {
  getItem = (name) => this.get(name) ?? null;
  setItem = (name, value) => this.set(name, String(value));
  removeItem = (name) => this.delete(name);
}

/** Every request that leaves the page, with a function that answers it. Also if it was cancelled: that may be too late. */
const requests = [];

function fakeFetch(url, { signal, ...init } = {}) {
  return new Promise((resolve) => {
    const answer = (status, body) => resolve(new Response(body, { status }));
    requests.push({ url: String(url), init, signal, answer });
  });
}

Object.assign(globalThis, { fetch: fakeFetch });
for (const name of ["localStorage", "sessionStorage"]) {
  Object.defineProperty(globalThis, name, { value: new FakeStorage() });
}
const { session } = await import("../site/js/session.js");
const { Votes } = await import("../site/js/votes.js");

const MODELS = JSON.stringify({ data: ["one", "two"].map((id) => ({ id, name: id, status: "ready" })) });
const ANSWER = 'data: {"choices":[{"delta":{"content":"Hi"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
const next = () => requests.at(-1);
const stored = () => [localStorage.getItem(KEY), sessionStorage.getItem(KEY)];

async function connect(key, options) {
  const connecting = session.connect(key, options);
  next().answer(200, MODELS);
  await connecting;
}

/** The key that SAIA gets with the next question. */
async function keyInUse() {
  const asking = session.ask({ model: "one", prompt: "Hello", onSend() {}, onUpdate() {} });
  next().answer(200, ANSWER);
  await asking;
  return next().init.headers.Authorization;
}

beforeEach(() => {
  session.forget();
  localStorage.clear();
  sessionStorage.clear();
  requests.length = 0;
});

test("the key goes to SAIA only, as a header, and never follows a redirect", async () => {
  await connect("secret-1");
  let exchange;
  const asking = session.ask({
    model: "one",
    prompt: "Hello",
    onUpdate() {},
    onSend(sent) {
      exchange = sent;
    },
  });
  next().answer(200, ANSWER);
  await asking;
  const refreshing = session.refresh(-1);
  next().answer(200, MODELS);
  await refreshing;
  const publishing = new Votes().publish({ round: "r", a: "one", b: "two", result: "a" });
  next().answer(201, "{}");
  assert.equal(await publishing, "published");

  assert.deepEqual(
    requests.map(({ url }) => url),
    [`${SAIA.api}/models`, `${SAIA.api}/chat/completions`, `${SAIA.api}/models`, "api/votes"],
  );
  for (const { url, init } of requests.slice(0, 3)) {
    const { Authorization, ...headers } = init.headers;
    assert.equal(Authorization, "Bearer secret-1");
    assert.deepEqual([init.redirect, init.credentials, init.referrerPolicy], ["error", "omit", "no-referrer"]);
    assert.ok(!JSON.stringify([url, { ...init, headers }]).includes("secret-1"), "only in this header");
  }
  assert.ok(!JSON.stringify(requests[3]).includes("secret-1"), "the vote store never sees it");
  assert.ok(!JSON.stringify(exchange).includes("secret-1"), "Inspect does not show it");
  assert.ok(!JSON.stringify(session).includes("secret-1"), "other modules cannot read it");
});

test("the key is in one place in the browser, and Forget removes it", async () => {
  for (const [remember, storage, other] of [
    [false, sessionStorage, localStorage],
    [true, localStorage, sessionStorage],
  ]) {
    await connect("secret-2", { remember });
    const places = [...storage, ...other].filter(([, value]) => value.includes("secret-2"));
    assert.deepEqual(places, [[KEY, "secret-2"]]);
    assert.equal(storage.getItem(KEY), "secret-2");
    session.forget();
    assert.deepEqual([stored(), session.connected], [[null, null], false]);
  }
});

test("a key that is forgotten while SAIA still checks it does not come back", async () => {
  localStorage.setItem(KEY, "old");
  const restoring = session.restore();
  session.forget();
  next().answer(200, MODELS);
  await restoring;
  assert.deepEqual([session.connected, session.restoring, stored()], [false, false, [null, null]]);
});

test("a late answer about an old key does not touch the new one", async () => {
  for (const status of [200, 401]) {
    localStorage.setItem(KEY, "old");
    session.restoring = true; // as after loading the page
    const restoring = session.restore();
    const old = next();
    await connect("new", { remember: true });
    assert.equal(old.signal.aborted, true);
    old.answer(status, MODELS);
    await restoring;
    assert.deepEqual([session.connected, stored()], [true, ["new", null]], `status ${status}`);
    assert.equal(await keyInUse(), "Bearer new");
    session.forget();
  }
});

test("a stored key that SAIA refuses is dropped, but not if SAIA cannot be reached", async () => {
  for (const [status, left] of [
    [401, null],
    [500, "old"],
  ]) {
    localStorage.setItem(KEY, "old");
    const restoring = session.restore();
    next().answer(status, "{}");
    await assert.rejects(restoring);
    assert.deepEqual([session.connected, stored()], [false, [left, null]]);
  }
});

test("tabs with a remembered key follow each other", async () => {
  await connect("old", { remember: true });
  localStorage.setItem(KEY, "new"); // by another tab
  session.follow({ key: KEY });
  assert.equal(session.connected, false, "the old key is not used any more");
  next().answer(200, MODELS);
  await new Promise(setImmediate);
  assert.equal(await keyInUse(), "Bearer new");

  const count = requests.length;
  session.follow({ key: "saia-arena.votes" });
  session.follow({ key: KEY });
  assert.deepEqual([session.connected, requests.length], [true, count], "nothing has changed");

  localStorage.removeItem(KEY);
  session.follow({ key: KEY });
  assert.equal(session.connected, false);

  localStorage.setItem(KEY, "old");
  session.restoring = true; // as after loading the page
  const restoring = session.restore();
  localStorage.removeItem(KEY);
  session.follow({ key: KEY });
  next().answer(200, MODELS);
  await restoring;
  assert.equal(session.connected, false, "also while SAIA still checks it");
});

test("a key for this tab only is not affected by other tabs", async () => {
  await connect("mine");
  localStorage.setItem(KEY, "other");
  session.follow({ key: KEY });
  localStorage.removeItem(KEY);
  session.follow({ key: KEY });
  assert.equal(await keyInUse(), "Bearer mine");
});

test("only the files named in the README touch the key", () => {
  const site = new URL("../site/", import.meta.url);
  const files = ["app.js", ...readdirSync(new URL("js/", site)).map((name) => `js/${name}`)];
  const code = Object.fromEntries(files.map((name) => [name, readFileSync(new URL(name, site), "utf8")]));
  const having = (pattern) => files.filter((name) => pattern.test(code[name])).sort();
  assert.deepEqual(having(/apiKey|api-key/), ["js/header.js", "js/saia.js", "js/session.js"]);
  assert.deepEqual(having(/api-key/), ["js/session.js"], "stored and read there only");
  assert.equal(code["js/saia.js"].match(/Authorization: `/g).length, 1, "sent at one place");
  assert.deepEqual(having(/console\./), [], "nothing is logged");
});

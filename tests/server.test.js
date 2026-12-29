// SPDX-FileCopyrightText: Thomas Breitner
//
// SPDX-License-Identifier: EUPL-1.2

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, mock, test } from "node:test";
import { DEFAULTS, LONGEST, MOST_MODELS, NEEDED, NEW_DAYS, SAIA, SYSTEM_PROMPT } from "../config/arena.js";
import project from "../package.json" with { type: "json" };
import {
  clientAddress,
  createApp,
  RateLimit,
  readCommit,
  readInstances,
  readSettings,
  Store,
} from "../server/server.js";

let app;
let base;
let store;

before(async () => {
  store = new Store(":memory:");
  app = createApp({
    store,
    limit: new RateLimit({ max: 20, windowMs: 60_000 }),
    hops: 1,
    imprint: "Someone\nSomewhere",
  });
  await new Promise((done) => app.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${app.address().port}`;
});
after(() => {
  app.closeAllConnections();
  app.close();
  store.close();
});

let visitor = 0;
const newVote = (changes) => ({ round: randomUUID(), a: "qwen3.8-27b", b: "glm-5.3", result: "a", ...changes });
const post = (body, { origin = base, site, from = `192.0.2.${(visitor += 1)}`, type = "application/json" } = {}) =>
  fetch(`${base}/api/votes`, {
    method: "POST",
    headers: {
      ...(origin && { Origin: origin }),
      ...(site && { "Sec-Fetch-Site": site }),
      "Content-Type": type,
      "X-Forwarded-For": from,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

test("votes are counted per pair, whichever side a model was on", async () => {
  assert.equal((await post(newVote())).status, 201);
  assert.equal((await post(newVote({ a: "glm-5.3", b: "qwen3.8-27b", result: "b" }))).status, 201);
  assert.equal((await post(newVote({ result: "b" }))).status, 201);
  assert.equal((await post(newVote({ result: "tie" }))).status, 201);
  assert.equal((await post(newVote({ result: "bad" }))).status, 201);
  const response = await fetch(`${base}/api/results`);
  assert.deepEqual(await response.json(), {
    votes: 5,
    pairs: [{ a: "glm-5.3", b: "qwen3.8-27b", winsA: 1, winsB: 2, ties: 1, bad: 1 }],
  });
});

test("a round counts once", async () => {
  const vote = newVote({ a: "one", b: "two" });
  assert.deepEqual(await (await post(vote)).json(), { counted: true });
  const again = await post({ ...vote, result: "b" });
  assert.equal(again.status, 200);
  assert.deepEqual(await again.json(), { counted: false });
});

test("malformed votes are refused", async () => {
  const { votes } = store.results();
  const cases = [
    "no json",
    "null",
    "[]",
    {},
    newVote({ round: "1" }),
    newVote({ a: "glm-5.3" }),
    newVote({ result: "c" }),
    newVote({ b: 7 }),
    newVote({ a: "<script>" }),
    newVote({ a: "x".repeat(81) }),
    newVote({ result: ["a"] }),
  ];
  for (const body of cases) assert.equal((await post(body)).status, 400, JSON.stringify(body));
  assert.equal((await post(newVote(), { type: "text/plain" })).status, 415);
  assert.equal((await post("x".repeat(5000))).status, 413);
  assert.equal(store.results().votes, votes);
});

test("only the own page may send votes", async () => {
  const evil = "https://evil.example";
  // Plain HTTP: the browser sends no Sec-Fetch-Site.
  assert.equal((await post(newVote())).status, 201);
  assert.equal((await post(newVote(), { origin: evil })).status, 403);
  assert.equal((await post(newVote(), { origin: null })).status, 403);
  assert.equal((await post(newVote(), { origin: "null" })).status, 403);
  // HTTPS or localhost: the browser says where the request comes from.
  assert.equal(
    (await post(newVote(), { origin: "https://arena.example", site: "same-origin" })).status,
    201,
    "a proxy changed the host name",
  );
  for (const site of ["cross-site", "same-site", "none"])
    assert.equal((await post(newVote(), { site })).status, 403, site);
  // No other site gets permission to ask, or to read an answer.
  const preflight = await fetch(`${base}/api/votes`, { method: "OPTIONS", headers: { Origin: evil } });
  assert.equal(preflight.status, 405);
  for (const { headers } of [preflight, await fetch(`${base}/api/results`)])
    assert.equal(headers.get("access-control-allow-origin"), null);
});

test("too many votes from one address have to wait, others do not", async () => {
  const from = "spoofed, 198.51.100.7";
  for (let i = 0; i < 20; i += 1) assert.equal((await post(newVote(), { from })).status, 201);
  const refused = await post(newVote(), { from: "another-lie, 198.51.100.7" });
  assert.equal(refused.status, 429);
  assert.ok(Number(refused.headers.get("retry-after")) > 0);
  assert.equal((await post(newVote(), { from: "198.51.100.8" })).status, 201);
});

test("votes that are refused use up nobody's limit", async (context) => {
  const url = await serve(context, {
    limit: new RateLimit({ max: 1, total: 1, windowMs: 60_000 }),
  });
  const send = (body, headers) =>
    fetch(`${url}api/votes`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin", ...headers },
      body: JSON.stringify(body),
    });
  assert.equal((await send({})).status, 400);
  assert.equal((await send(newVote({ a: "Not a model" }))).status, 400);
  assert.equal((await send(newVote(), { "Sec-Fetch-Site": "cross-site" })).status, 403);
  assert.equal((await send(newVote())).status, 201);
  assert.equal((await send(newVote())).status, 429);
});

test("too many requests of any kind from one address have to wait, others do not", async (context) => {
  const url = await serve(context, { requestLimit: new RateLimit({ max: 3, windowMs: 60_000 }), hops: 1 });
  const ask = (path, from, method = "GET") =>
    fetch(url + path, { method, headers: { "X-Forwarded-For": from } }).then(({ status, headers }) => [
      status,
      headers.has("retry-after"),
    ]);
  assert.deepEqual(await ask("", "192.0.2.1"), [200, false]);
  assert.deepEqual(await ask("no-such-file", "192.0.2.1"), [404, false]);
  assert.deepEqual(await ask("api/votes", "192.0.2.1", "POST"), [403, false]);
  for (const path of ["", "app.css", "api/results"]) assert.deepEqual(await ask(path, "192.0.2.1"), [429, true]);
  assert.deepEqual(await ask("", "192.0.2.2"), [200, false]);
});

test("addresses are forgotten when their window ends", () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  try {
    const limit = new RateLimit({ max: 1, windowMs: 10_000 });
    assert.equal(limit.hit("a"), 0);
    mock.timers.tick(4_000);
    assert.equal(limit.hit("a"), 6);
    assert.equal(limit.hit("b"), 0);
    mock.timers.tick(6_000);
    assert.deepEqual([...limit.seen.keys()], ["b"]);
    assert.equal(limit.hit("a"), 0);
    mock.timers.tick(10_000);
    assert.equal(limit.seen.size, 0);
  } finally {
    mock.timers.reset();
  }
});

test("all addresses together have a limit, too, and then no new ones are remembered", () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  try {
    const limit = new RateLimit({ max: 2, total: 3, windowMs: 10_000 });
    assert.deepEqual(
      ["a", "a", "a", "a", "b"].map((address) => limit.hit(address)),
      [0, 0, 10, 10, 0],
      "what is refused does not count for the others",
    );
    assert.equal(limit.hit("c"), 10);
    assert.deepEqual([...limit.seen.keys()], ["a", "b"]);
    mock.timers.tick(10_000);
    assert.equal(limit.hit("c"), 0);
  } finally {
    mock.timers.reset();
  }
});

test("the address behind proxies", () => {
  const request = (forwarded, remoteAddress = "10.0.0.1") => ({
    headers: forwarded ? { "x-forwarded-for": forwarded } : {},
    socket: { remoteAddress },
  });
  assert.equal(clientAddress(request("1.1.1.1, 2.2.2.2, 3.3.3.3"), 0), "10.0.0.1");
  assert.equal(clientAddress(request("1.1.1.1, 2.2.2.2, 3.3.3.3"), 1), "3.3.3.3");
  assert.equal(clientAddress(request("1.1.1.1, 2.2.2.2, 3.3.3.3"), 2), "2.2.2.2");
  assert.equal(clientAddress(request(null), 1), "10.0.0.1");
  assert.equal(clientAddress(request("::ffff:192.0.2.1"), 1), "192.0.2.1");
  assert.equal(clientAddress(request("2001:db8:1:12ab:aaaa::1"), 1), "2001:db8:1:1200::/56");
  assert.equal(clientAddress(request("2001:db8:1:12ff::1"), 1), "2001:db8:1:1200::/56");
  assert.equal(clientAddress(request("2001:db8::1"), 1), "2001:db8:0:0::/56");
});

test("the site is served, and nothing outside of it", async () => {
  const raw = (path) =>
    new Promise((done, fail) => {
      httpRequest(`${base}`, { path }, (response) => {
        response.resume();
        done(response.statusCode);
      })
        .on("error", fail)
        .end();
    });
  const page = await fetch(`${base}/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-type"), /text\/html/);
  const policy = page.headers.get("content-security-policy");
  for (const part of [
    "default-src 'none'",
    "script-src 'self'",
    "connect-src 'self' https://chat-ai.academiccloud.de;",
    "frame-ancestors 'none'",
  ])
    assert.ok(policy.includes(part), part);
  const again = await fetch(`${base}/`, { headers: { "If-None-Match": page.headers.get("etag") } });
  assert.equal(again.status, 304);
  assert.equal((await fetch(`${base}/app.js`)).status, 200);
  const config = await fetch(`${base}/config/arena.js`);
  assert.deepEqual([config.status, config.headers.get("content-type")], [200, "text/javascript; charset=utf-8"]);
  assert.equal(
    await config.text(),
    await readFile(new URL("../config/arena.js", import.meta.url), "utf8"),
    "the file that Node imports",
  );
  for (const path of [
    "//",
    "http://[",
    "/../package.json",
    "/..%2fserver%2fserver.js",
    "/%2e%2e/server/server.js",
    "/vendor/",
    "/nothing",
    "/%zz",
    "/api/nothing",
    "/config/",
    "/config/instances.conf",
    "/config/arena%2ejs",
    "/config/../package.json",
    "/config/arena.js/../../package.json",
  ]) {
    assert.ok([400, 404].includes(await raw(path)), path);
  }
  assert.equal((await fetch(`${base}/`, { method: "POST" })).status, 405);
});

test("every module that the page loads is there", async () => {
  const modules = new Set([`${base}/app.js`]);
  for (const address of modules) {
    const response = await fetch(address);
    assert.deepEqual(
      [response.status, response.headers.get("content-type")],
      [200, "text/javascript; charset=utf-8"],
      address,
    );
    for (const [, path] of (await response.text()).matchAll(/^import .* from "(.+)";$/gm))
      modules.add(new URL(path, address).href);
  }
  const files = await readdir(new URL("../site/js/", import.meta.url));
  for (const file of files) assert.ok(modules.has(`${base}/js/${file}`), `nothing uses ${file}`);
});

/** The address of another server, for the length of one test. */
async function serve(context, options) {
  const other = createApp({ store, limit: new RateLimit({ max: 1, windowMs: 1000 }), ...options });
  context.after(() => {
    other.closeAllConnections();
    other.close();
  });
  await new Promise((done) => other.listen(0, "127.0.0.1", done));
  return `http://127.0.0.1:${other.address().port}/`;
}

test("the page of a listed instance may vote here and read the counts, other sites may not", async (context) => {
  const own = new Store(":memory:");
  context.after(() => own.close());
  const [instance, evil] = ["https://instance.example", "https://evil.example"];
  const url = await serve(context, {
    store: own,
    instances: [instance],
    limit: new RateLimit({ max: 9, windowMs: 1000 }),
  });
  const ask = (path, method, origin, site = "cross-site") =>
    fetch(url + path, {
      method,
      headers: { ...(origin && { Origin: origin }), "Sec-Fetch-Site": site, "Content-Type": "application/json" },
      body: method === "POST" ? JSON.stringify(newVote()) : undefined,
    });
  const allowed = ({ headers }) => headers.get("access-control-allow-origin");

  const preflight = await ask("api/votes", "OPTIONS", instance);
  assert.deepEqual(
    [preflight.status, allowed(preflight), preflight.headers.get("access-control-allow-headers")],
    [204, instance, "Content-Type"],
  );
  for (const [path, method, status] of [
    ["api/votes", "POST", 201],
    ["api/results", "GET", 200],
    ["api/nothing", "GET", 404],
  ]) {
    const response = await ask(path, method, instance);
    assert.deepEqual(
      [response.status, allowed(response), response.headers.get("vary")],
      [status, instance, "Origin"],
      path,
    );
    assert.equal(response.headers.get("access-control-allow-credentials"), null);
  }
  for (const origin of [
    evil,
    "null",
    null,
    "https://instance.example.evil.example",
    "http://instance.example",
    "https://instance.example:8443",
  ]) {
    assert.equal((await ask("api/votes", "OPTIONS", origin)).status, 405, origin);
    const refused = await ask("api/votes", "POST", origin);
    assert.deepEqual([refused.status, allowed(refused)], [403, null], origin);
    assert.equal(allowed(await ask("api/results", "GET", origin)), null, origin);
  }
  assert.equal(allowed(await ask("", "GET", instance)), null, "only the vote store");

  assert.equal((await ask("api/votes", "POST", instance, "same-origin")).status, 201);
  assert.deepEqual(
    own.db
      .prepare("SELECT instance FROM votes ORDER BY rowid")
      .all()
      .map((row) => row.instance),
    [instance, null],
    "where each vote came from",
  );
});

test("config/instances.conf: one https address per line, sorted, none twice", () => {
  const instances = readInstances();
  assert.deepEqual(instances, [...new Set(instances)].sort());
});

test("a list of instances has comments and addresses, and a mistake in it is an error", async (context) => {
  const directory = await mkdtemp(join(tmpdir(), "saia-arena-"));
  context.after(() => rm(directory, { recursive: true }));
  const path = join(directory, "instances.conf");
  await writeFile(path, "# A comment, https://not.example\n\nhttps://a.example\r\n  https://b.example:8443  ");
  assert.deepEqual(readInstances(path), ["https://a.example", "https://b.example:8443"]);
  for (const wrong of [
    "http://a.example",
    "https://a.example/",
    "https://a.example/arena",
    "https://A.example",
    "https://a.example # A",
    "*",
    "null",
  ]) {
    await writeFile(path, `https://b.example\n${wrong}\n`);
    assert.throws(
      () => readInstances(path),
      (error) => error.message.includes(`One is "${wrong}"`),
      wrong,
    );
  }
});

test("counts are up to date, also after a change by another process", async (context) => {
  const directory = await mkdtemp(join(tmpdir(), "saia-arena-"));
  const path = join(directory, "votes.sqlite");
  const own = new Store(path);
  const other = new DatabaseSync(path);
  context.after(() => {
    own.close();
    other.close();
    return rm(directory, { recursive: true });
  });
  const vote = newVote({ a: "one", b: "two" });
  own.add(vote);
  assert.deepEqual(JSON.parse(JSON.stringify(own.results())), {
    votes: 1,
    pairs: [{ a: "one", b: "two", winsA: 1, winsB: 0, ties: 0, bad: 0 }],
  });
  const { pairs } = own.results();
  assert.equal(own.add(vote), false);
  assert.equal(own.results().pairs, pairs, "not counted again, also after a repeated vote");
  own.add(newVote({ a: "one", b: "two", result: "tie" }), "https://instance.example");
  assert.deepEqual([own.results().votes, own.results().pairs[0].ties], [2, 1]);
  other.exec("DELETE FROM votes WHERE instance = 'https://instance.example'");
  assert.deepEqual([own.results().votes, own.results().pairs[0].ties], [1, 0]);
});

test("made-up models do not grow the leaderboard without end", (context) => {
  const own = new Store(":memory:");
  context.after(() => own.close());
  for (let i = 0; i < 3; i += 1) own.add(newVote({ a: "real-1", b: "real-2" }));
  const before = own.results();
  for (let i = 0; i < 2 * MOST_MODELS; i += 1) own.add(newVote({ a: `made-up-${i}`, b: "real-2" }));
  const { votes, pairs } = own.results();
  assert.equal(new Set(pairs.flatMap(({ a, b }) => [a, b])).size, MOST_MODELS);
  assert.deepEqual(
    pairs.find(({ a }) => a === "real-1"),
    before.pairs[0],
  );
  assert.equal(votes, 3 + MOST_MODELS - 2, "only what the leaderboard shows");
});

test("the database has a largest size, and stays usable when it is full", (context) => {
  const own = new Store(":memory:");
  context.after(() => own.close());
  assert.equal(own.db.prepare("PRAGMA max_page_count").get().max_page_count, 25_600);
  own.db.exec("PRAGMA max_page_count = 20");
  const fill = () => {
    for (let i = 0; i < 1000; i += 1) own.add(newVote());
  };
  assert.throws(fill, { status: 507, message: "The vote store is full." });
  assert.ok(own.results().votes > 100);
  own.db.exec("DELETE FROM votes");
  assert.equal(own.add(newVote()), true);
});

test("a vote that is broken off is not an error of the server", async (context) => {
  const logged = mock.method(console, "error", () => {});
  context.after(() => logged.mock.restore());
  const headers = { "Sec-Fetch-Site": "same-origin", "Content-Type": "application/json", "Content-Length": "500" };
  const request = httpRequest(`${base}/api/votes`, { method: "POST", headers });
  const arrived = new Promise((done) => app.once("request", done));
  request.on("error", () => {});
  request.write("{");
  const closed = new Promise((done) => arrived.then((incoming) => incoming.once("close", done)));
  await arrived;
  request.destroy();
  await closed;
  await new Promise(setImmediate);
  assert.equal(logged.mock.callCount(), 0);
});

test("sql.js takes values, and gives other programs JSON", async (context) => {
  const directory = await mkdtemp(join(tmpdir(), "saia-arena-"));
  const own = new Store(join(directory, "votes.sqlite"));
  context.after(() => {
    own.close();
    return rm(directory, { recursive: true });
  });
  const sql = (...query) =>
    execFileSync(process.execPath, ["server/sql.js", ...query], {
      cwd: join(import.meta.dirname, ".."),
      env: { DATA_DIR: directory },
      encoding: "utf8",
    });
  own.add(newVote({ a: "one", b: "two" }));
  own.add(newVote({ a: "three", b: "one" }));
  own.add(newVote({ a: "two", b: "three" }));
  assert.deepEqual(JSON.parse(sql("SELECT model_a, model_b FROM votes WHERE model_b = ?", "one")), [
    { model_a: "three", model_b: "one" },
  ]);
  assert.equal(sql("DELETE FROM votes WHERE model_a = ?1 OR model_b = ?1", "one' OR 1 --"), "0 rows changed\n");
  assert.equal(sql("DELETE FROM votes WHERE model_a = ?1 OR model_b = ?1", "one"), "2 rows changed\n");
  assert.equal(own.results().votes, 1);
});

test("old databases keep their votes, and where these came from", async (context) => {
  const directory = await mkdtemp(join(tmpdir(), "saia-arena-"));
  context.after(() => rm(directory, { recursive: true }));
  const columns =
    "round TEXT PRIMARY KEY, model_a TEXT NOT NULL, model_b TEXT NOT NULL, result TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT '2026-12-01'";
  const old = {
    first: [
      `CREATE TABLE votes (${columns}) STRICT; INSERT INTO votes (round, model_a, model_b, result) VALUES ('old', 'one', 'two', 'a')`,
      null,
    ],
    copy: [
      `CREATE TABLE votes (${columns}, copy TEXT) STRICT; INSERT INTO votes (round, model_a, model_b, result, copy) VALUES ('old', 'one', 'two', 'a', 'https://a.example')`,
      "https://a.example",
    ],
  };
  for (const [name, [sql, instance]] of Object.entries(old)) {
    const path = join(directory, `${name}.sqlite`);
    const before = new DatabaseSync(path);
    before.exec(sql);
    before.close();
    new Store(path).close();
    const store = new Store(path); // the second start finds the new column
    store.add(newVote({ a: "one", b: "two" }), "https://b.example");
    const rows = store.db.prepare("SELECT * FROM votes ORDER BY rowid").all();
    assert.deepEqual(Object.keys(rows[0]), ["round", "model_a", "model_b", "result", "created_at", "instance"], name);
    assert.deepEqual(
      [rows[0].round, rows[0].created_at, rows[0].instance, rows[1].instance],
      ["old", "2026-12-01", instance, "https://b.example"],
      name,
    );
    assert.equal(store.results().pairs[0].winsA, 2, name);
    store.close();
  }
});

test("a mistake in the settings is an error, not a default", () => {
  const { max, hops, port, voteStore } = readSettings({ VOTES_PER_DAY: "", IMPRINT: "" });
  assert.deepEqual([max, hops, port, voteStore], [300, 0, 8080, ""]);
  assert.equal(readSettings({ IMPRINT: "Someone | Somewhere" }).imprint, "Someone\nSomewhere");
  for (const [name, value] of [
    ["VOTES_PER_DAY", "sixty"],
    ["VOTES_PER_DAY", "0"],
    ["PROXY_HOPS", "-1"],
    ["PORT", "80.5"],
    ["VOTE_STORE", "saia-arena.thms.de"],
    ["VOTE_STORE", "https://a.example; script-src *"],
    ["VOTE_STORE", 'https://a.example"><script>'],
  ]) {
    assert.throws(() => readSettings({ [name]: value }), new RegExp(`^Error: ${name} must`), value);
  }
});

test("the page knows its vote store, and may talk to it", async (context) => {
  const read = async (options) => {
    const page = await fetch(await serve(context, options));
    return [
      /<meta name="vote-store" content="(.*?)">/.exec(await page.text())[1],
      page.headers
        .get("content-security-policy")
        .split("; ")
        .find((rule) => rule.startsWith("connect-src")),
    ];
  };
  assert.deepEqual(await read({}), ["", "connect-src 'self' https://chat-ai.academiccloud.de"]);
  assert.deepEqual(await read({ voteStore: "https://store.example" }), [
    "https://store.example",
    "connect-src 'self' https://chat-ai.academiccloud.de https://store.example",
  ]);
});

test("every link within the page leads to a view, or to a section of About", async () => {
  const page = await (await fetch(base)).text();
  const links = [...page.matchAll(/<a\s[^>]*href="#([^"]*)"/g)].map(([, name]) => name);
  assert.ok(links.includes("about-key") && links.includes("about-data") && links.includes("about-imprint"));
  for (const name of links) {
    const id = name.startsWith("about-") ? name : `view-${name}`;
    assert.equal(page.split(`<section id="${id}"`).length, 2, `#${name}`);
  }
});

test("the page takes its facts from the configuration", async (context) => {
  const page = await (
    await fetch(await serve(context, { imprint: "{{repository}}", voteStore: "https://store.example" }))
  ).text();
  assert.deepEqual(
    page.replace('<p id="imprint">{{repository}}</p>', "").match(/\{\{.*?\}\}/g),
    null,
    "nothing is left open, and an imprint is only text",
  );
  const about = page.slice(page.indexOf('id="view-about"')).replace(/<[^>]+>/g, "");
  for (const text of [
    `“${SYSTEM_PROMPT}”`,
    `longer than ${LONGEST.text.toLocaleString("en")} characters`,
    `only after ${NEEDED.everyone} votes, under “My votes” after ${NEEDED.mine}`,
    `for the first ${NEW_DAYS} days`,
    `The slider starts at ${DEFAULTS.temperature},`,
    `The slider starts at ${DEFAULTS.top_p},`,
    "chat-ai.academiccloud.de",
  ])
    assert.ok(about.includes(text), text);
  for (const url of [project.repository, project.homepage]) assert.match(url, /^https:\/\/\S+[^/]$/);
  for (const url of [
    `${project.repository}/blob/main/LICENSE`,
    `${project.repository}#run-it-yourself`,
    SAIA.keys,
    SAIA.privacy,
    SAIA.chat,
  ])
    assert.ok(page.includes(`href="${url}"`), url);
  // The marks of the sliders: each has its own list, and that has the default.
  for (const [name, value] of [
    ["temperature", DEFAULTS.temperature],
    ["top_p", DEFAULTS.top_p],
  ]) {
    const list = new RegExp(`<input name="${name}"[^>]* list="(.*?)"`).exec(page)[1];
    assert.ok(page.includes(`<datalist id="${list}"><option value="${value}">`), name);
  }
});

test("the imprint is part of the page, as text and links only", async (context) => {
  const read = async (url) => {
    const page = await fetch(url);
    const text = await page.text();
    assert.equal(Number(page.headers.get("content-length")), Buffer.byteLength(text));
    return { etag: page.headers.get("etag"), imprint: /<p id="imprint">(.*?)<\/p>/s.exec(text)[1] };
  };
  const tricky = await read(await serve(context, { imprint: "Jörg <b>& $& $1</b>\nSomewhere" }));
  assert.equal(tricky.imprint, "Jörg &lt;b&gt;&amp; $&amp; $1&lt;/b&gt;\nSomewhere");
  const elsewhere = await read(
    await serve(context, { imprint: 'Full: https://a.example/?b&c"d=<i>\nhttp://a.example javascript:alert(1)' }),
  );
  const address = "https://a.example/?b&amp;c&quot;d=&lt;i&gt;";
  assert.equal(
    elsewhere.imprint,
    `Full: <a href="${address}" target="_blank" rel="noopener noreferrer">${address}</a>\n` +
      "http://a.example javascript:alert(1)",
  );
  const none = await read(await serve(context, {}));
  assert.equal(none.imprint, "");
  const changed = await serve(context, { imprint: "Jörg <i>& $& $1</i>\nSomewhere" });
  const now = await read(changed);
  assert.equal(new Set([tricky.etag, none.etag, now.etag]).size, 3);
  assert.equal((await fetch(changed, { headers: { "If-None-Match": tricky.etag } })).status, 200);
  assert.equal((await fetch(changed, { headers: { "If-None-Match": now.etag } })).status, 304);
  assert.equal((await fetch(`${changed}api/imprint`)).status, 404);
});

test("the link to the source code leads to the commit of this instance", async (context) => {
  const root = await mkdtemp(join(tmpdir(), "saia-arena-"));
  context.after(() => rm(root, { recursive: true }));
  const git = async (path, text) => {
    await mkdir(join(root, ".git", path, ".."), { recursive: true });
    await writeFile(join(root, ".git", path), text);
  };
  const [one, two, three] = ["1", "2", "3"].map((digit) => digit.repeat(40));
  const url = await serve(context, { root });
  const source = async () =>
    /<a id="source" href="([^"]+)"[^>]*><svg.*?<\/svg>(.*?)<\/a>/.exec(await (await fetch(url)).text()).slice(1);
  const { repository } = project;

  assert.deepEqual(await source(), [repository, "Source code <code></code>"], "a download without .git");
  await git("HEAD", "ref: refs/heads/main\n");
  assert.deepEqual(await source(), [repository, "Source code <code></code>"], "no commit yet");
  await git("packed-refs", `# pack-refs with: peeled\n${three} refs/heads/other/main\n${one} refs/heads/main\n`);
  assert.deepEqual(await source(), [`${repository}/tree/${one}`, "Source code <code>1111111</code>"], "packed");
  await git("refs/heads/main", `${two}\n`);
  assert.equal((await source())[0], `${repository}/tree/${two}`, "a newer commit");
  await git("HEAD", `${three}\n`);
  assert.equal(await readCommit(root), three, "detached");
  await git("HEAD", '"><script>');
  assert.equal(await readCommit(root), null, "anything else");
});

test("the browser is told to run and load nothing but our own files", async () => {
  for (const path of ["/", "/app.js", "/api/results", "/missing"]) {
    const { headers } = await fetch(base + path);
    const policy = headers.get("content-security-policy").split("; ");
    for (const rule of [
      "default-src 'none'",
      "script-src 'self'",
      "style-src 'self'",
      "img-src data:",
      "connect-src 'self' https://chat-ai.academiccloud.de",
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'none'",
      "require-trusted-types-for 'script'",
      "trusted-types dompurify",
    ]) {
      assert.ok(policy.includes(rule), `${path}: ${rule}`);
    }
    assert.equal(headers.get("x-content-type-options"), "nosniff");
    assert.equal(headers.get("referrer-policy"), "no-referrer");
    assert.equal(headers.get("cross-origin-opener-policy"), "same-origin");
    assert.equal(headers.get("x-dns-prefetch-control"), "off");
  }
});

test("health", async () => {
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
});

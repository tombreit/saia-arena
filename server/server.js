// SPDX-FileCopyrightText: Thomas Breitner
//
// SPDX-License-Identifier: EUPL-1.2

// The server of SAIA Arena: serves site/ and keeps the votes in SQLite.
// Node 24, no dependencies.
//
//   POST /api/votes    { round, a, b, result }: one vote, from our page or an instance in instances.conf.
//                      A known round is ignored
//   GET  /api/results  win counts per pair of models
//   GET  /healthz      200 when the database answers
//
// Stored per vote: round id, both model ids, result, time, and which instance it came from. No
// prompts, no answers, no API keys, no addresses of users. The page contacts these addresses
// only when the user publishes a vote or opens the leaderboard.

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { isIPv6 } from "node:net";
import { extname, join, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import {
  DEFAULTS,
  LONGEST,
  MOST_MODELS,
  NEEDED,
  NEW_DAYS,
  REQUESTS_PER_MINUTE,
  SAIA,
  SYSTEM_PROMPT,
  VOTES_PER_DAY,
} from "../config/arena.js";
import project from "../package.json" with { type: "json" };

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const SITE = join(ROOT, "site");
const INDEX = join(SITE, "index.html");
/** The only file outside of site/ that browsers get: modules in site/js/ import it. */
const SHARED = "/config/arena.js";
const INSTANCES = join(ROOT, "config", "instances.conf");
const MAX_BODY = 1024;
const SQLITE_FULL = 13;
const MAX_PAGES = 25_600; // of the database, with 4 KB each: 100 MB, or more than 600,000 votes
const ROUND = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const MODEL = /^[a-z0-9][a-z0-9._-]{1,79}$/;
const RESULTS = ["a", "b", "tie", "bad"];
/** Of another instance, or of another vote store. */
const ADDRESS = /^https:\/\/[a-z0-9.-]+(:\d+)?$/;
const TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

// Everything comes from this server, and the browser may talk to SAIA and the vote store only.
const policy = (voteStore) =>
  [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src data:",
    `connect-src 'self' ${new URL(SAIA.api).origin} ${voteStore}`.trim(),
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
    // Text turns into markup only through DOMPurify, everything else that tries is an error.
    "require-trusted-types-for 'script'",
    "trusted-types dompurify",
  ].join("; ");

export class Store {
  constructor(path) {
    this.db = new DatabaseSync(path);
    // No WAL: the database stays a single file, which is easy to copy. Temporary data stays in memory, as the
    // container is read-only.
    this.db.exec(`
      PRAGMA journal_mode = DELETE;
      PRAGMA temp_store = MEMORY;
      PRAGMA busy_timeout = 5000;
      PRAGMA max_page_count = ${MAX_PAGES};
      CREATE TABLE IF NOT EXISTS votes (
        round      TEXT PRIMARY KEY,
        model_a    TEXT NOT NULL,  -- shown on the left
        model_b    TEXT NOT NULL,  -- shown on the right
        result     TEXT NOT NULL CHECK (result IN ('a', 'b', 'tie', 'bad')),
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        instance   TEXT            -- address of the instance in instances.conf that sent it, or NULL for our own page
      ) STRICT;
    `);
    // Databases from before: the column was called "copy", or was not there at all.
    const columns = this.db
      .prepare("SELECT name FROM pragma_table_info('votes')")
      .all()
      .map(({ name }) => name);
    if (columns.includes("copy")) this.db.exec("ALTER TABLE votes RENAME COLUMN copy TO instance");
    else if (!columns.includes("instance")) this.db.exec("ALTER TABLE votes ADD COLUMN instance TEXT");
    this.version = this.db.prepare("PRAGMA data_version"); // changes when another process writes, for example sql.js
    this.insert = this.db.prepare(`
      INSERT OR IGNORE INTO votes (round, model_a, model_b, result, instance) VALUES (?, ?, ?, ?, ?)
    `);
    // Not all models: a script can make up names without end, and each visitor would have to calculate with them.
    this.pairs = this.db.prepare(`
      WITH known AS MATERIALIZED (
        SELECT model FROM (SELECT model_a AS model FROM votes UNION ALL SELECT model_b FROM votes)
        GROUP BY model ORDER BY count(*) DESC, model LIMIT ${MOST_MODELS}
      )
      SELECT
        min(model_a, model_b) AS a,
        max(model_a, model_b) AS b,
        sum((result = 'a' AND model_a < model_b) OR (result = 'b' AND model_b < model_a)) AS winsA,
        sum((result = 'b' AND model_a < model_b) OR (result = 'a' AND model_b < model_a)) AS winsB,
        sum(result = 'tie') AS ties,
        sum(result = 'bad') AS bad
      FROM votes WHERE model_a IN known AND model_b IN known
      GROUP BY 1, 2 ORDER BY 1, 2
    `);
  }

  /** Returns false when the round has been voted on before. */
  add({ round, a, b, result }, instance = null) {
    try {
      const isNew = this.insert.run(round, a, b, result, instance).changes === 1;
      if (isNew) this.counted = null;
      return isNew;
    } catch (error) {
      throw error.errcode === SQLITE_FULL ? new HttpError(507, "The vote store is full.") : error;
    }
  }

  /** Counts only if there is something new: with many votes, it takes a while, and nothing else runs meanwhile. */
  results() {
    const version = this.version.get().data_version;
    if (this.counted?.version !== version) {
      const pairs = this.pairs.all();
      const votes = pairs.reduce((sum, { winsA, winsB, ties, bad }) => sum + winsA + winsB + ties + bad, 0);
      this.counted = { version, votes, pairs };
    }
    const { votes, pairs } = this.counted;
    return { votes, pairs };
  }

  close() {
    this.db.close();
  }
}

/** Hits per window: `max` from one address, `total` from all. In memory only, and forgotten when the window ends. */
export class RateLimit {
  constructor({ max, total = Infinity, windowMs }) {
    this.max = max;
    this.total = total;
    this.windowMs = windowMs;
    this.seen = new Map();
    this.all = new Map();
  }

  /**
   * Counts one hit. Returns the seconds to wait, or 0 when it is allowed. What is refused is not counted, and leaves
   * no trace: so `total` also limits how many addresses are in memory.
   */
  hit(address) {
    const limits = [
      [this.all, "all", this.total],
      [this.seen, address, this.max],
    ];
    for (const [entries, key, max] of limits) {
      const entry = entries.get(key);
      if (entry?.count >= max) return Math.max(1, Math.ceil((entry.resetAt - Date.now()) / 1000));
    }
    for (const [entries, key] of limits) {
      if (!entries.has(key)) {
        entries.set(key, { count: 0, resetAt: Date.now() + this.windowMs });
        setTimeout(() => entries.delete(key), this.windowMs).unref();
      }
      entries.get(key).count += 1;
    }
    return 0;
  }
}

/**
 * The visitor's address. Each reverse proxy appends the address it saw to
 * X-Forwarded-For, so with `hops` own proxies the entry that many places from the
 * end is real; everything before it can be made up by the client. One IPv6 network
 * (/56) counts as one address, because that is what a home connection usually gets.
 */
export function clientAddress(request, hops) {
  let address = request.socket.remoteAddress ?? "unknown";
  if (hops > 0) {
    const forwarded = (request.headers["x-forwarded-for"] ?? "")
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    address = forwarded.at(-hops) ?? forwarded[0] ?? address;
  }
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return mapped[1];
  return isIPv6(address) ? networkOf(address) : address;
}

/** The /56 network of an IPv6 address: its first three and a half groups, also of a short one such as 2001:db8::1. */
function networkOf(address) {
  const [head, tail = ""] = address.split("%")[0].split("::");
  const [groups, rest] = [head, tail].map((part) => part.split(":").filter(Boolean));
  while (groups.length + rest.length < 8) groups.push("0");
  const network = [...groups, ...rest].slice(0, 4).map((group) => Number.parseInt(group, 16));
  network[3] &= 0xff00;
  return `${network.map((group) => group.toString(16)).join(":")}::/56`;
}

class HttpError extends Error {
  constructor(status, message, headers = {}) {
    super(message);
    this.status = status;
    this.headers = headers;
  }
}

/** Counts a vote or a request, or refuses it. */
function count(limit, address, message) {
  const wait = limit.hit(address);
  if (wait) throw new HttpError(429, message, { "Retry-After": String(wait) });
}

async function readVote(request) {
  const type = request.headers["content-type"] ?? "";
  if (!/^application\/json\b/i.test(type)) throw new HttpError(415, "Send the vote as JSON.");
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (body.length > MAX_BODY) throw new HttpError(413, "The vote is too large.", { Connection: "close" });
  }
  let vote;
  try {
    vote = JSON.parse(body);
  } catch {
    throw new HttpError(400, "The vote is not valid JSON.");
  }
  const { round, a, b, result } = vote ?? {};
  const isText = [round, a, b, result].every((value) => typeof value === "string");
  if (!isText || !ROUND.test(round) || !MODEL.test(a) || !MODEL.test(b) || a === b || !RESULTS.includes(result)) {
    throw new HttpError(400, "The vote needs a round id, two different models and a result.");
  }
  return { round, a, b, result };
}

function sendJson(response, status, value, headers = {}) {
  const type = { "Content-Type": "application/json; charset=utf-8" };
  response.writeHead(status, { ...type, "Cache-Control": "no-store", ...headers });
  response.end(JSON.stringify(value));
}

/** The commit a clone is at, or null. Read from .git, because the container has no git. */
export async function readCommit(root) {
  const read = (path) =>
    readFile(join(root, ".git", path), "utf8").then(
      (text) => text.trim(),
      () => "",
    );
  const head = await read("HEAD");
  const branch = /^ref: (refs\/heads\/.+)$/.exec(head)?.[1];
  const packed = async () => {
    const lines = (await read("packed-refs")).split("\n");
    return lines.find((line) => line.endsWith(` ${branch}`))?.split(" ")[0];
  };
  const commit = branch ? (await read(branch)) || (await packed()) : head;
  return /^[0-9a-f]{40,64}$/.test(commit) ? commit : null;
}

const ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const LINK = '<a href="$&" target="_blank" rel="noopener noreferrer">$&</a>';

/** What index.html says about the configuration, by placeholder: {{new-days}}. */
const FACTS = {
  repository: project.repository,
  "saia-host": new URL(SAIA.api).host,
  "saia-keys": SAIA.keys,
  "saia-privacy": SAIA.privacy,
  "chat-ai": SAIA.chat,
  "system-prompt": SYSTEM_PROMPT,
  temperature: DEFAULTS.temperature,
  "top-p": DEFAULTS.top_p,
  longest: LONGEST.text.toLocaleString("en"),
  needed: NEEDED.everyone,
  "needed-mine": NEEDED.mine,
  "new-days": NEW_DAYS,
};

/** Fills the placeholders, also with what differs between instances: who runs it, where its votes go, its commit. */
function complete(page, { imprint, commit, voteStore }) {
  const values = {
    ...FACTS,
    imprint: imprint ?? "",
    "vote-store": voteStore,
    source: commit ? `${project.repository}/tree/${commit}` : project.repository,
    commit: commit?.slice(0, 7) ?? "",
  };
  return page.replace(/\{\{([a-z-]+)\}\}/g, (placeholder, name) => {
    if (values[name] === undefined) throw new Error(`index.html: nothing is known about ${placeholder}.`);
    const text = String(values[name]).replace(/[&<>"]/g, (sign) => ENTITIES[sign]);
    // The full imprint may be on another site: its address becomes a link, everything else stays text.
    return name === "imprint" ? text.replace(/https:\/\/\S+/g, LINK) : text;
  });
}

/** The file that browsers get under this address, or null if it is not for them. */
function publicFile(pathname) {
  if (pathname === "/") return INDEX;
  if (pathname === SHARED) return join(ROOT, SHARED);
  let path;
  try {
    path = resolve(join(SITE, decodeURIComponent(pathname)));
  } catch {
    throw new HttpError(400, "Malformed address.");
  }
  return path.startsWith(SITE + sep) ? path : null;
}

async function sendFile(request, response, pathname, details) {
  const path = publicFile(pathname);
  const type = path && TYPES[extname(path)];
  let content = type ? await readFile(path).catch(() => null) : null;
  if (!content) throw new HttpError(404, "Not found.");
  if (path === INDEX) content = Buffer.from(complete(content.toString(), await details()));

  const etag = `"${createHash("sha256").update(content).digest("base64url").slice(0, 20)}"`;
  const headers = { "Content-Type": type, "Cache-Control": "no-cache", ETag: etag };
  if (request.headers["if-none-match"] === etag) {
    response.writeHead(304, headers).end();
    return;
  }
  response.writeHead(200, { ...headers, "Content-Length": content.length });
  response.end(request.method === "HEAD" ? undefined : content);
}

/**
 * Is it this server's own page that asks? Browsers say so themselves, and no other website can change that; a script
 * can claim anything. On plain HTTP they do not say it, but then no proxy with HTTPS is involved that could have
 * changed the host name.
 */
function isOwnPage({ headers }) {
  const from = headers["sec-fetch-site"];
  if (from) return from === "same-origin";
  return URL.canParse(headers.origin) && new URL(headers.origin).host === headers.host;
}

export function createApp({
  store,
  limit,
  requestLimit = new RateLimit({ max: REQUESTS_PER_MINUTE, windowMs: 60_000 }),
  hops = 0,
  imprint = null,
  voteStore = "",
  instances = [],
  root = ROOT,
}) {
  const contentPolicy = policy(voteStore);
  // Read again for each visit: `git pull` changes the page of a running server, too.
  const details = async () => ({ imprint, voteStore, commit: await readCommit(root) });

  async function takeVote(request, response, instance) {
    if (request.method !== "POST") throw new HttpError(405, "Use POST to vote.", { Allow: "POST" });
    const isOwn = isOwnPage(request);
    if (!isOwn && !instance) throw new HttpError(403, "Votes from other sites are not accepted.");
    const address = clientAddress(request, hops);
    const vote = await readVote(request);
    // Only now: nonsense must not use up the limit that all share.
    count(limit, address, "Too many votes for today.");
    const isNew = store.add(vote, isOwn ? null : instance);
    sendJson(response, isNew ? 201 : 200, { counted: isNew });
  }

  /** Pages of listed instances may use the vote store. Browsers ask first (OPTIONS), and keep other websites out. */
  async function answerApi(request, response, pathname, isRead) {
    const instance = instances.find((address) => address === request.headers.origin);
    response.setHeader("Vary", "Origin");
    if (instance) response.setHeader("Access-Control-Allow-Origin", instance);
    if (pathname === "/api/results" && isRead) {
      return sendJson(response, 200, store.results(), { "Cache-Control": "public, max-age=10" });
    }
    if (pathname !== "/api/votes") throw new HttpError(404, "Not found.");
    if (request.method !== "OPTIONS" || !instance) return takeVote(request, response, instance);
    response.writeHead(204, { "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "7200" });
    return response.end();
  }

  async function handle(request, response) {
    count(requestLimit, clientAddress(request, hops), "Too many requests.");
    const pathname = URL.parse(request.url, "http://localhost")?.pathname;
    if (!pathname) throw new HttpError(400, "Malformed address.");
    const isRead = request.method === "GET" || request.method === "HEAD";
    if (pathname.startsWith("/api/")) return answerApi(request, response, pathname, isRead);
    if (!isRead) throw new HttpError(405, "Method not allowed.", { Allow: "GET, HEAD" });
    if (pathname !== "/healthz") return sendFile(request, response, pathname, details);
    store.results();
    return sendJson(response, 200, { status: "ok" });
  }

  function refuse(response, error) {
    if (error.code === "ECONNRESET") return; // the visitor broke off: nobody to answer, and no error of ours
    if (!(error instanceof HttpError)) console.error(error);
    if (response.headersSent) return response.destroy();
    const { status = 500, message, headers } = error instanceof HttpError ? error : { message: "Internal error." };
    return sendJson(response, status, { error: message }, headers);
  }

  return createServer({ requestTimeout: 15_000, maxHeaderSize: 16_384 }, (request, response) => {
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("Content-Security-Policy", contentPolicy);
    // A website that opens this one cannot replace it later, for example with a copy that asks for the API key.
    response.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    // Browsers look up the hosts of links before any click. A link in an answer could carry parts of the prompt there.
    response.setHeader("X-DNS-Prefetch-Control", "off");
    handle(request, response).catch((error) => refuse(response, error));
  });
}

/** From environment variables. A mistake is an error: a typo must not switch a limit off. */
export function readSettings(env) {
  const number = (name, fallback, least) => {
    const value = Number(env[name] || fallback);
    if (!Number.isInteger(value) || value < least) {
      throw new Error(`${name} must be a whole number, ${least} or more. It is "${env[name]}".`);
    }
    return value;
  };
  const voteStore = env.VOTE_STORE || "";
  if (voteStore && !ADDRESS.test(voteStore)) {
    throw new Error(`VOTE_STORE must look like "${project.homepage}". It is "${voteStore}".`);
  }
  return {
    port: number("PORT", 8080, 0),
    host: env.HOST || "127.0.0.1",
    dataDir: env.DATA_DIR || "data",
    max: number("VOTES_PER_DAY", VOTES_PER_DAY.address, 1),
    hops: number("PROXY_HOPS", 0, 0),
    imprint:
      env.IMPRINT?.split("|")
        .map((line) => line.trim())
        .join("\n") || null,
    voteStore,
  };
}

/** The addresses in instances.conf: one per line, and comments that start with `#`. */
export function readInstances(path = INSTANCES) {
  const lines = readFileSync(path, "utf8")
    .split("\n")
    .map((line) => line.trim());
  const instances = lines.filter((line) => line && !line.startsWith("#"));
  const wrong = instances.find((address) => !ADDRESS.test(address));
  if (wrong) throw new Error(`An address in ${path} must look like "https://arena.example.edu". One is "${wrong}".`);
  return instances;
}

function main() {
  let settings;
  let instances;
  try {
    settings = readSettings(process.env);
    instances = readInstances();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
  const { port, host, dataDir, max, hops, imprint, voteStore } = settings;
  mkdirSync(dataDir, { recursive: true });
  const store = new Store(join(dataDir, "votes.sqlite"));
  const server = createApp({
    store,
    limit: new RateLimit({ max, total: VOTES_PER_DAY.all, windowMs: 24 * 60 * 60 * 1000 }),
    hops,
    imprint,
    voteStore,
    instances,
  });
  server.listen(port, host, () => {
    const { address, port: open } = server.address();
    const votes = voteStore ? `go to ${voteStore}` : `in ${resolve(dataDir)}`;
    console.log(`SAIA Arena on http://${address}:${open}, votes ${votes}`);
  });
  const stop = () => {
    server.close(() => {
      store.close();
      process.exit(0);
    });
    server.closeIdleConnections();
  };
  for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, stop);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();

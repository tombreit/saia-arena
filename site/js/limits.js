// SPDX-FileCopyrightText: Thomas Breitner
//
// SPDX-License-Identifier: EUPL-1.2

// Request limits of a SAIA API key, read from the headers of each chat response:
//   x-ratelimit-{limit,remaining,reset}-{requests,budget}-{10s,hour,day,month}
// `reset` is in seconds. /v1/models does not send them.

import { duration, plural } from "./format.js";

const WINDOWS = ["10s", "hour", "day", "month"];
const KINDS = ["requests", "budget"];

// Two answers of one round are requested together, and their responses may arrive
// in either order: within this time the lower number is the newer one.
const TOGETHER = 3000;

export class Limits {
  constructor(entries = []) {
    this.entries = entries;
  }

  update(headers, now = Date.now()) {
    for (const kind of KINDS) for (const window of WINDOWS) this.#read(headers, kind, window, now);
  }

  #read(headers, kind, window, now) {
    const [limit, remaining, reset] = ["limit", "remaining", "reset"].map((part) =>
      Number.parseFloat(headers.get(`x-ratelimit-${part}-${kind}-${window}`)),
    );
    if (Number.isNaN(limit) || Number.isNaN(remaining)) return;

    const resetAt = Number.isNaN(reset) ? Infinity : now + reset * 1000;
    const entry = { kind, window, limit, remaining, resetAt, seenAt: now };
    const known = this.entries.find((other) => other.kind === kind && other.window === window);
    if (!known) {
      this.entries.push(entry);
      return;
    }
    const isSameRound = now - known.seenAt < TOGETHER && now < known.resetAt;
    if (isSameRound) entry.remaining = Math.min(remaining, known.remaining);
    Object.assign(known, entry);
  }

  /** Every known window; one whose reset time has passed counts as full again. */
  current(now = Date.now()) {
    const full = (entry) => ({ ...entry, remaining: entry.limit, resetAt: null });
    return this.entries.map((entry) => (now >= entry.resetAt ? full(entry) : entry));
  }

  /** Requests per hour, day and month. The 10-second window is only a speed limit. */
  requests(now = Date.now()) {
    return this.current(now).filter(({ kind, window }) => kind === "requests" && window !== "10s");
  }

  /** The one of `requests()` that runs out first. */
  tightest(now = Date.now()) {
    const [first = null] = this.requests(now).sort((a, b) => a.remaining - b.remaining);
    return first;
  }

  /** The window that does not allow `count` more requests, or null. */
  blocking(count, now = Date.now()) {
    return (
      this.current(now)
        .filter(({ kind, remaining }) => (kind === "requests" ? remaining < count : remaining <= 0))
        .sort((a, b) => b.resetAt - a.resetAt)[0] ?? null
    );
  }
}

/** Low is a warning, not an error: under 15 percent left. */
export const isLow = ({ limit, remaining }) => remaining < limit * 0.15;

/** What the header, its tooltip and the panel show: a bar that fills up. */
export const used = ({ limit, remaining }) => Math.max(0, limit - remaining);

export const WINDOW_NAMES = { "10s": "in 10 seconds", hour: "this hour", day: "today", month: "this month" };

/** Why `requests` more requests are not possible right now, or null. */
export function limitProblem(limits, requests) {
  const blocking = limits.blocking(requests);
  if (!blocking) return null;
  const wait = Number.isFinite(blocking.resetAt) ? ` It resets in ${duration(blocking.resetAt - Date.now())}.` : "";
  const period = WINDOW_NAMES[blocking.window];
  if (blocking.kind === "budget") return `The budget of your API key is used up ${period}.${wait}`;
  const needs = plural(requests, "request");
  return `This needs ${needs}, and your API key has ${blocking.remaining} left ${period}.${wait}`;
}

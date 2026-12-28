// SPDX-FileCopyrightText: Thomas Breitner
//
// SPDX-License-Identifier: EUPL-1.2

// Votes live in this browser. One goes to the vote store (server/) only when the user publishes
// it. Nothing else is ever sent there, and nothing is sent again without being asked.

const VOTES = "saia-arena.votes";

/** All that the vote store ever receives from this browser. The Arena shows it after a vote. */
export const voteBody = ({ round, a, b, result }) => JSON.stringify({ round, a, b, result });

export class Votes {
  /** `store` is the address of the vote store, or empty if that is the server of this page. */
  constructor({ store = "", storage = localStorage, fetch = (...args) => globalThis.fetch(...args) } = {}) {
    this.api = store ? `${store}/api` : "api";
    this.storage = storage;
    this.fetch = fetch;
  }

  all() {
    try {
      return JSON.parse(this.storage.getItem(VOTES)) ?? [];
    } catch {
      return [];
    }
  }

  /** Keeps { round, a, b, result } in this browser. */
  add(vote) {
    this.storage.setItem(VOTES, JSON.stringify([...this.all(), { ...vote, at: new Date().toISOString() }]));
  }

  /**
   * Sends one vote. Resolves to "published", "refused" (the store will never take it) or
   * "failed". Trying again is safe: the store counts each round once.
   */
  async publish(vote) {
    try {
      const { ok, status } = await this.fetch(`${this.api}/votes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: voteBody(vote),
        credentials: "omit",
        signal: AbortSignal.timeout(8000),
      });
      if (ok) return "published";
      return status === 400 ? "refused" : "failed";
    } catch {
      return "failed";
    }
  }

  /** The shared counts: { votes, pairs }. */
  async results() {
    const signal = AbortSignal.timeout(8000);
    const response = await this.fetch(`${this.api}/results`, { credentials: "omit", signal });
    if (!response.ok) throw new Error(`The vote store answered with error ${response.status}.`);
    return response.json();
  }
}

/** A random UUID. `crypto.randomUUID` needs HTTPS, and an instance in a home network may not have it. */
export function newRoundId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-");
}

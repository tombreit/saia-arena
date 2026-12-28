// SPDX-FileCopyrightText: Thomas Breitner
//
// SPDX-License-Identifier: EUPL-1.2

// The connection to SAIA: API key, models, limits. Nothing else on the page keeps the API key: header.js hands it over
// once, and saia.js gets it for each request.

import { Limits } from "./limits.js";
import { chat, fetchModels, isPlayable } from "./saia.js";

const KEY = "saia-arena.api-key";
const LIMITS = "saia-arena.limits";
const NAMES = "saia-arena.names";

// Which models exist changes rarely, so for that a list may be this old. How busy they are changes all the time.
export const LIST_AGE = 10 * 60_000;

/** The connection to SAIA. Events: "connection" (another key, or none), "load" (`refresh`), "limits" (new numbers). */
class Session extends EventTarget {
  #apiKey = null;
  /** Cancels the check of a key: an answer about an old one must not change anything. */
  #check = new AbortController();

  static #read(storage, key, fallback) {
    try {
      return JSON.parse(storage.getItem(key)) ?? fallback;
    } catch {
      return fallback;
    }
  }

  /** Names by model id, kept for the leaderboard, which works without an API key. */
  names = Session.#read(localStorage, NAMES, {});
  /** True on a page load with a kept key, until SAIA has answered. */
  restoring = Boolean(this.kept);

  constructor() {
    super();
    this.#clear();
    // Infinity (no reset time known) becomes null in JSON.
    const entries = Session.#read(sessionStorage, LIMITS, []);
    this.limits = new Limits(entries.map((entry) => ({ ...entry, resetAt: entry.resetAt ?? Infinity })));
  }

  /** The key that the browser keeps, for this tab or for the device. */
  static #stored() {
    return sessionStorage.getItem(KEY) ?? localStorage.getItem(KEY);
  }

  /** Not connected: no key, and nothing that belongs to one. */
  #clear() {
    this.#check.abort();
    this.#apiKey = null;
    this.offered = []; // all that SAIA offers for this key
    this.models = []; // those of them that accept requests
    this.limits = new Limits();
    this.used = { requests: 0, input: 0, output: 0 };
  }

  /** Where the browser keeps an API key: "tab" (sessionStorage), "device" (localStorage) or null. */
  get kept() {
    if (sessionStorage.getItem(KEY)) return "tab";
    return localStorage.getItem(KEY) ? "device" : null;
  }

  get connected() {
    return this.models.length > 0;
  }

  /** Connects with a new key. It replaces a kept one, and is kept only if SAIA accepts it. */
  async connect(apiKey, { remember = false, signal } = {}) {
    if (this.restoring) this.#disconnect();
    await this.#load(apiKey, signal);
    localStorage.removeItem(KEY);
    sessionStorage.removeItem(KEY);
    (remember ? localStorage : sessionStorage).setItem(KEY, apiKey);
    this.dispatchEvent(new Event("connection"));
  }

  /** Checks a key by loading its models. Only the last check counts. The user may cancel it, too. */
  async #load(apiKey, cancelled) {
    this.#check.abort();
    this.#check = new AbortController();
    const signal = cancelled ? AbortSignal.any([this.#check.signal, cancelled]) : this.#check.signal;
    const offered = await fetchModels(apiKey, signal).finally(() => signal.throwIfAborted());
    this.#take(offered);
    this.#apiKey = apiKey;
    this.restoring = false;
  }

  #take(offered) {
    const models = offered.filter(isPlayable);
    if (models.length < 2) throw new Error("This API key gives access to fewer than two open-weight models.");
    this.offered = offered;
    this.models = models;
    this.loadedAt = Date.now();
    this.names = { ...this.names, ...Object.fromEntries(offered.map(({ id, name }) => [id, name ?? id])) };
    localStorage.setItem(NAMES, JSON.stringify(this.names));
  }

  /** Reconnects with a kept key. One that SAIA no longer accepts is dropped. */
  async restore() {
    const apiKey = Session.#stored();
    if (!apiKey) return;
    try {
      await this.#load(apiKey);
      this.dispatchEvent(new Event("connection"));
    } catch (error) {
      if (error.name === "AbortError") return; // forgotten or replaced in the meantime
      this.restoring = false;
      if (error.status === 401) this.forget();
      else this.dispatchEvent(new Event("connection"));
      throw error;
    }
  }

  forget() {
    localStorage.removeItem(KEY);
    sessionStorage.removeItem(KEY);
    this.#disconnect();
  }

  #disconnect({ restoring = false } = {}) {
    sessionStorage.removeItem(LIMITS);
    this.#clear();
    this.restoring = restoring;
    this.dispatchEvent(new Event("connection"));
  }

  /** After a "storage" event: another tab may have forgotten the key that this one uses, or replaced it. */
  follow({ key }) {
    if (key !== KEY && key !== null) return; // null: everything was deleted
    const stored = Session.#stored();
    const isChanged = this.connected ? stored !== this.#apiKey : this.restoring;
    if (!isChanged) return;
    this.#disconnect({ restoring: Boolean(stored) });
    this.restore().catch(() => {}); // the key dialog says what is wrong
  }

  name(id) {
    return this.names[id] ?? id;
  }

  /** What SAIA says about a model, or only its name if it is no longer in the list. */
  model(id) {
    return this.offered.find((model) => model.id === id) ?? { id, name: this.name(id) };
  }

  /** Asks SAIA again which models there are and how busy they are, if the last list is older than `maxAge`. */
  async refresh(maxAge = 60_000) {
    if (!this.connected || Date.now() - this.loadedAt < maxAge) return;
    this.loadedAt = Date.now();
    const apiKey = this.#apiKey;
    const offered = await fetchModels(apiKey).catch(() => []);
    if (this.#apiKey !== apiKey) return; // another key by now, or none
    try {
      this.#take(offered);
    } catch {
      // No list, or none to work with: the old one stays. But better no bars than old ones.
      for (const model of this.models) delete model.demand;
    }
    this.dispatchEvent(new Event("load"));
  }

  /** Sends a request as `chat` in saia.js expects it, and keeps count of requests, tokens and limits. */
  async ask(request) {
    this.used.requests += 1;
    const onHeaders = (headers) => {
      this.limits.update(headers);
      sessionStorage.setItem(LIMITS, JSON.stringify(this.limits.entries));
      this.dispatchEvent(new Event("limits"));
    };
    const result = await chat({ ...request, apiKey: this.#apiKey, onHeaders });
    this.used.input += result.usage?.prompt_tokens ?? 0;
    this.used.output += result.usage?.completion_tokens ?? 0;
    this.dispatchEvent(new Event("limits"));
    return result;
  }
}

export const session = new Session();

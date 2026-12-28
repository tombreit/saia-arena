// SPDX-FileCopyrightText: Thomas Breitner
//
// SPDX-License-Identifier: EUPL-1.2

// The right side of the header: API key and request limits.

import { $, explainOnHover, h, numberCell, spinner } from "./dom.js";
import { count, duration, plural } from "./format.js";
import { isLow, used, WINDOW_NAMES } from "./limits.js";
import { session } from "./session.js";

// ---------------------------------------------------------------- API key

function keyStatus({ connected, kept, restoring, models }) {
  if (connected) {
    const place = kept === "device" ? "on this device, for all tabs" : "in this tab only";
    return `Connected. Your key can use ${models.length} open-weight models. It is kept ${place}.`;
  }
  if (!kept || restoring) return "";
  const problem = "This browser still stores an API key, but SAIA could not check it.";
  return `${problem} Reload to try again, forget it, or replace it here.`;
}

export class KeyDialog {
  controller = null; // set while SAIA checks a key

  constructor() {
    this.dialog = $("#key-dialog");
    this.form = $("#key-form");
    this.message = $(".message", this.form);
    this.connectButton = $("#key-connect");
    this.form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!this.controller) this.#connect();
    });
    // However it is closed: nothing goes on in the background, and the key leaves the page.
    this.dialog.addEventListener("close", () => {
      this.controller?.abort();
      this.form.reset();
      this.message.textContent = "";
    });
    $("#key-forget").addEventListener("click", () => {
      session.forget();
      this.dialog.close();
    });
    window.addEventListener("storage", (event) => session.follow(event));
    for (const type of ["connection", "load"]) session.addEventListener(type, () => this.#draw());
    this.#draw();
  }

  #draw() {
    const { connected, kept } = session;
    $("#key-button .label").textContent = connected ? "API key" : "Add API key";
    $("#key-status").textContent = keyStatus(session);
    const toConnect = [this.form, $("#key-remember"), $("#key-note"), $("#key-get"), this.connectButton];
    for (const part of toConnect) part.hidden = connected;
    $("#key-forget").hidden = !kept;
    $("#key-close").textContent = connected ? "Close" : "Cancel";
  }

  async #connect() {
    const { key, remember } = this.form.elements;
    // Pasted from a header or a config file, the key may bring its prefix along.
    const apiKey = key.value.trim().replace(/^Bearer\s+/i, "");
    if (!apiKey) return;
    this.controller = new AbortController();
    this.message.textContent = "";
    this.connectButton.disabled = true;
    this.connectButton.replaceChildren(spinner(), "Connecting…");
    try {
      if (/[^\x21-\x7e]/.test(apiKey)) {
        throw new Error("An API key contains no spaces or special characters. Copy it again.");
      }
      await session.connect(apiKey, { remember: remember.checked, signal: this.controller.signal });
      this.dialog.close();
      $(".view:not([hidden]) textarea")?.focus();
    } catch (error) {
      this.#explain(error);
    } finally {
      this.controller = null;
      this.connectButton.disabled = false;
      this.connectButton.textContent = "Connect";
    }
  }

  #explain(error) {
    if (error.name === "AbortError") return;
    const refused = "SAIA does not accept this API key. Check that you copied all of it.";
    this.message.textContent = error.status === 401 ? refused : error.message;
    this.form.elements.key.focus();
  }
}

// ---------------------------------------------------------------- Request limits

const UNKNOWN = "SAIA reports the limits with every answer, so they appear after your first prompt.";

const amount = ({ kind }, value) => (kind === "budget" ? `€${value.toFixed(2)}` : count(value));
const share = (entry) => `${amount(entry, used(entry))} of ${amount(entry, entry.limit)}`;
const bar = (entry) => h("progress", { max: entry.limit, value: used(entry), "aria-hidden": "true" });
const resetsIn = ({ resetAt }) => (resetAt && Number.isFinite(resetAt) ? duration(resetAt - Date.now()) : "");
const row = (entry, name, ...cells) => h("tr", { "data-low": isLow(entry) }, h("th", { scope: "row" }, name), ...cells);

function drawButton(entries) {
  const limit = (entry) => {
    const period = h("span", {}, entry.window);
    const numbers = h("span", { class: "number" }, `${count(used(entry))}/${count(entry.limit)} `);
    return h("span", { class: "limit", "data-low": isLow(entry) }, period, " ", bar(entry), numbers);
  };
  const intro = h("span", { class: "visually-hidden" }, "Requests used: ");
  $("#limits-button").replaceChildren(...(entries.length ? [intro, ...entries.map(limit)] : ["Limits"]));
}

function drawTooltip(entries) {
  $("#limits-unknown").textContent = entries.length ? "" : UNKNOWN;
  const rows = entries.map((entry) => {
    const reset = resetsIn(entry);
    const inWords = h("td", {}, reset && `resets in ${reset}`);
    return row(entry, WINDOW_NAMES[entry.window], numberCell(share(entry)), inWords);
  });
  $("#limits-tooltip tbody").replaceChildren(...rows);
}

function summary(tightest) {
  if (!tightest) return UNKNOWN;
  const period = WINDOW_NAMES[tightest.window];
  const rounds = Math.floor(tightest.remaining / 2);
  if (!rounds) return `Not enough for another Arena round ${period}.`;
  return `Enough for ${plural(rounds, "more Arena round")} ${period}; each takes two requests.`;
}

function drawPanel({ limits, used: { requests, input, output } }) {
  $("#limits-summary").textContent = summary(limits.tightest());
  const entries = limits.current();
  const rows = entries.map((entry) => {
    const period = entry.window === "10s" ? "10 seconds" : entry.window;
    const name = `${entry.kind === "budget" ? "budget " : ""}per ${period}`;
    return row(entry, name, h("td", {}, bar(entry)), numberCell(share(entry)), numberCell(resetsIn(entry)));
  });
  $("#limits-panel table").hidden = !entries.length;
  $("#limits-panel tbody").replaceChildren(...rows);
  const parts = [plural(requests, "request"), plural(input, "prompt token"), plural(output, "generated token")];
  $("#limits-used").textContent = requests ? `Since you opened this page: ${parts.join(", ")}.` : "";
}

function drawLimits() {
  $("#limits-button").hidden = !session.connected;
  if (!session.connected) return;
  const entries = session.limits.requests();
  drawButton(entries);
  drawTooltip(entries);
  drawPanel(session);
}

/** Keeps the limits in the header, their tooltip and their panel up to date. */
export function showLimits() {
  explainOnHover($("#limits-button"));
  for (const type of ["connection", "limits"]) session.addEventListener(type, drawLimits);
  setInterval(() => !document.hidden && drawLimits(), 5000); // the countdowns
  drawLimits();
}

// SPDX-FileCopyrightText: Thomas Breitner
//
// SPDX-License-Identifier: EUPL-1.2

// What Arena and Compare share: prompt, panes, and the table with their numbers.

import { $, h, isTouchScreen, spinner } from "./dom.js";
import { count, duration, seconds } from "./format.js";
import { limitProblem } from "./limits.js";
import { SaiaError } from "./saia.js";
import { session } from "./session.js";

const RESULT_ROWS = [
  ["Answer tokens", ({ answer }) => answer, count],
  ["Thinking tokens", ({ thinking }) => thinking, count],
  ["Prompt tokens", ({ prompt }) => prompt, count],
  ["First token after", ({ firstToken }) => firstToken, seconds],
  ["Total time", ({ total }) => total, seconds],
  ["Speed", ({ speed }) => speed, (value) => `${count(value)}\u00a0tokens/s`],
];

/** The numbers of all panes. Two models meet at a line in the middle (see app.css). */
export function resultTable(panes, models) {
  const measured = panes.map((pane) => pane.measure());
  const heads = panes.map(({ name }, i) => h("th", { scope: "col" }, h("span", {}, name), session.name(models[i])));
  const rows = RESULT_ROWS.map(([label, pick, format]) => {
    const values = measured.map((numbers) => numbers && pick(numbers));
    const cells = values.map((value) => h("td", {}, value === null ? "–" : format(value)));
    return h("tr", {}, h("th", { scope: "row" }, label), cells);
  });
  return h(
    "table",
    { class: "result", "data-count": String(panes.length) },
    h("thead", {}, h("tr", {}, h("td", {}), heads)),
    h("tbody", {}, rows),
  );
}

// SAIA calls an API key "token" here.
const SCOPES = {
  token: "your API key",
  user: "your account",
  organisation: "your organisation",
  organization: "your organisation",
};

/** A 429 with the waiting time and whose limit it is. */
function explain(error) {
  if (error.status !== 429) return error;
  const wait = error.retryAfter ? ` Try again in ${duration(error.retryAfter * 1000)}.` : "";
  return new SaiaError(`The request limit of ${SCOPES[error.scope] ?? "your API key"} is reached.${wait}`, error);
}

/** What both share: the prompt on top, the panes below, and sending one to all others. */
export class Bench {
  panes = [];
  controller = null; // set while requests are running
  answered = null; // the prompt that the panes answer, or are about to

  constructor(root) {
    this.root = root;
    this.form = $("form", root);
    this.input = $("textarea", root);
    this.button = $("form [type=submit]", root);
    this.stopButton = $(".stop", root);
    this.clearButton = $(".clear", root);
    this.message = $("form .message", root);
    this.form.addEventListener("submit", (event) => {
      event.preventDefault();
      this.#submit();
    });
    this.input.addEventListener("keydown", (event) => this.#onKey(event));
    this.input.addEventListener("input", () => this.drawReady());
    this.stopButton.addEventListener("click", () => this.stop());
    this.clearButton.addEventListener("click", () => this.clear());
    session.addEventListener("connection", () => {
      if (!session.connected) this.stop();
      this.say("");
      this.#drawForm();
    });
  }

  #submit() {
    const prompt = this.input.value.trim();
    if (session.restoring || this.controller) return;
    if (!session.connected) $("#key-dialog").showModal();
    else if (prompt) this.ask(prompt);
  }

  /**
   * Enter sends. While composing (Chinese, Japanese) it accepts a word; Safari only says so with an old key code.
   * On a touch screen it starts a new line.
   */
  #onKey(event) {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    if (isTouchScreen() && !event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    if (!event.repeat) this.form.requestSubmit();
  }

  /** Shows these panes, lettered from A. */
  arrange(panes) {
    this.panes = panes;
    panes.forEach((pane, i) => {
      pane.letter = "ABCD"[i];
    });
    const row = $(".panes", this.root);
    row.dataset.count = String(panes.length);
    row.replaceChildren(...panes.map(({ element }) => element));
    this.#drawForm();
  }

  /** One button for the next step: first the API key, then the prompt. */
  #drawForm() {
    const { connected, restoring } = session;
    const ask = this.panes.length === 2 ? "Ask both models" : `Ask all ${this.panes.length} models`;
    this.button.disabled = restoring || Boolean(this.controller);
    if (restoring) this.button.replaceChildren(spinner(), "Connecting to SAIA…");
    else this.button.textContent = connected ? ask : "Add your SAIA API key";
    this.stopButton.hidden = !this.controller;
    // Without a key the button opens the dialog, also while the prompt is empty.
    this.input.required = connected;
    this.drawReady();
  }

  /** The button glows while there is a prompt that has no answers yet. "Clear" is there while there is any text. */
  drawReady() {
    this.clearButton.hidden = this.input.value === "";
    const prompt = this.input.value.trim();
    const isNew = prompt !== "" && prompt !== this.answered;
    this.button.toggleAttribute("data-ready", session.connected && !this.controller && isNew);
  }

  /** Empties the field for another prompt. Answers and vote stay, and what is running goes on. */
  clear() {
    this.input.value = "";
    this.drawReady();
    this.input.focus();
  }

  say(text) {
    this.message.textContent = text;
    // The request may have come from a button far below.
    if (text) this.message.scrollIntoView({ block: "nearest" });
  }

  stop() {
    this.controller?.abort();
  }

  /**
   * Sends the prompt to all panes at once: `jobs` holds { model, settings } for each. Resolves to "finished", "failed"
   * or "stopped" per pane, or to null if a limit does not allow it. With `together`, one failure stops the others.
   * `onsettled` runs after each answer or failure.
   */
  async run(prompt, jobs, { together = false, onsettled = () => {} } = {}) {
    const problem = limitProblem(session.limits, jobs.length);
    this.say(problem ?? "");
    if (problem) return null;

    this.controller = new AbortController();
    const { signal } = this.controller;
    this.answered = prompt;
    this.#drawForm();
    if (this.root.getBoundingClientRect().top < 0) this.root.scrollIntoView({ block: "start" });

    const { panes } = this;
    const settle = (outcome) => {
      if (outcome !== "stopped") onsettled();
      if (outcome === "failed" && together) this.stop();
      return outcome;
    };
    const outcomes = await Promise.all(
      jobs.map((job, i) => this.#fill(panes[i], { ...job, prompt, signal }).then(settle)),
    );

    this.controller = null;
    if (outcomes.some((outcome) => outcome !== "finished")) this.answered = null;
    this.#drawForm();
    // The API key was forgotten in between.
    if (!session.connected) for (const pane of panes) pane.reset();
    return outcomes;
  }

  /** Lets one pane show the answer as it arrives. */
  async #fill(pane, request) {
    pane.start();
    const onSend = (exchange) => {
      pane.exchange = exchange;
    };
    try {
      pane.finish(await session.ask({ ...request, onSend, onUpdate: (result) => pane.update(result) }));
      return "finished";
    } catch (error) {
      if (error.name === "AbortError") {
        pane.stop();
        return "stopped";
      }
      pane.fail(explain(error));
      return "failed";
    }
  }
}

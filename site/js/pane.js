// SPDX-FileCopyrightText: Thomas Breitner
//
// SPDX-License-Identifier: EUPL-1.2

// One model's answer, and the dialog that shows what was sent and received.

import { LONGEST } from "../../config/arena.js";
import { $ } from "./dom.js";
import { count, plural } from "./format.js";
import { renderMarkdown } from "./markdown.js";
import { curlCommand, measure, responseText } from "./saia.js";
import { session } from "./session.js";

/** Shows what was sent to a model and what came back. */
function inspect(name, exchange) {
  const dialog = $("#inspect-dialog");
  const request = $("#inspect-curl");
  const response = $("#inspect-raw");
  $("h2", dialog).textContent = `${name}: ${session.name(exchange.body.model)}`;
  request.textContent = curlCommand(exchange.body);
  response.textContent = responseText(exchange);
  dialog.showModal();
  for (const box of [dialog, request, response]) box.scrollTop = 0;
}

async function copy(button) {
  const text = document.getElementById(button.value).textContent;
  button.textContent = await navigator.clipboard.writeText(text).then(
    () => "Copied",
    () => "Copying failed",
  );
  setTimeout(() => {
    button.textContent = "Copy";
  }, 2000);
}

for (const button of document.querySelectorAll("#inspect-dialog .copy")) {
  button.hidden = !navigator.clipboard; // needs HTTPS, like `crypto.randomUUID`
  button.addEventListener("click", () => copy(button));
}

const CUT_OFF = {
  loop: "The answer was cut off because it kept repeating itself.",
  jumble: "The answer was cut off because it had turned into gibberish.",
  long: `The answer was cut off after ${count(LONGEST.text)} characters.`,
};

/** What a reader has to know about a finished answer. Not whether the model was thinking: that could give it away. */
function noteOn({ text, cut, finish }) {
  if (cut && !text) return "The model did not come to an end, and was cut off before it wrote an answer.";
  if (cut) return CUT_OFF[cut];
  if (finish === "length") return "The answer was cut off because it reached the maximum number of tokens.";
  return text ? "" : "The model finished without writing an answer.";
}

const REDRAW = 90; // milliseconds between two renderings of a growing answer, more if one takes long

/**
 * The answer of one model: state, clock, thinking, text. Which model that is stands above it, in the configure block:
 * `BlindPane` (Arena) and `ModelPane` (Compare) fill it, and call `reset()` when they are ready.
 */
export class Pane {
  /** While true, nothing may show that could give the model away. */
  blind = false;

  constructor() {
    this.element = $("#pane").content.firstElementChild.cloneNode(true);
    this.spinner = this.find(".spinner");
    this.state = this.find(".state [role=status]");
    this.clock = this.find(".clock");
    this.inspectButton = this.find(".inspect");
    this.thinking = this.find(".thinking");
    this.thinkingText = this.find(".thinking-text");
    this.text = this.find(".answer");
    this.note = this.find(".message");
    this.inspectButton.addEventListener("click", () => inspect(this.name, this.exchange));
  }

  find(selector) {
    return $(selector, this.element);
  }

  set letter(letter) {
    this.name = `Model ${letter}`;
    this.find("h2").textContent = this.name;
    this.inspectButton.setAttribute("aria-label", `Inspect ${this.name}`);
  }

  /** Back to an empty pane. */
  reset() {
    this.#stopTimers();
    this.result = null;
    this.exchange = null;
    this.finished = false;
    this.drawnAt = 0;
    this.pause = REDRAW;
    this.inspectButton.hidden = true;
    this.text.replaceChildren();
    this.thinking.hidden = true;
    this.thinking.open = false;
    this.#show("The answer will appear here.");
  }

  start() {
    this.reset();
    this.startedAt = performance.now();
    this.#show("Waiting for the answer…", { busy: true });
    this.#tick();
    this.ticking = setInterval(() => this.#tick(), 250);
  }

  update(result) {
    this.result = result;
    // In a blind pane "Thinking" would narrow down which model this is.
    const waiting = this.blind || !result.thinking ? "Waiting for the answer…" : "Thinking…";
    this.#show(result.text ? "Writing…" : waiting, { busy: true });
    this.drawing ??= setTimeout(() => this.draw(), Math.max(0, this.drawnAt + this.pause - performance.now()));
  }

  /** Also with an answer that was cut off: whoever does not come to an end can still lose the vote. */
  finish(result) {
    this.result = result;
    this.finished = true;
    this.#end(result.cut ? "Cut off" : "Finished", noteOn(result));
  }

  fail(error) {
    this.#end("Failed", error.message);
  }

  stop() {
    this.#end("Stopped");
  }

  /** Lets the user inspect request and response. Both name the model: in the Arena only when no vote can follow. */
  offerExchange() {
    this.inspectButton.hidden = !this.exchange;
  }

  /** Token counts and times, or null if there is no complete answer. */
  measure() {
    return this.finished ? measure(this.result) : null;
  }

  draw() {
    clearTimeout(this.drawing);
    this.drawing = null;
    if (!this.result) return;
    const startedAt = performance.now();
    this.text.replaceChildren(renderMarkdown(this.result.text));
    this.thinking.hidden = this.blind || !this.result.thinking;
    this.thinkingText.textContent = this.blind ? "" : this.result.thinking;
    this.drawnAt = performance.now();
    this.pause = Math.max(REDRAW, 4 * (this.drawnAt - startedAt)); // some odd Markdown takes seconds
  }

  #tick() {
    const elapsed = `${Math.floor((performance.now() - this.startedAt) / 1000)}\u00a0s`;
    const pieces = this.result?.pieces;
    // While the answer grows, the number of tokens is an estimate.
    this.clock.textContent = pieces && !this.blind ? `${elapsed}, about ${plural(pieces, "token")}` : elapsed;
  }

  #show(state, { busy = false, note = "" } = {}) {
    this.spinner.hidden = !busy;
    this.clock.hidden = !busy;
    this.element.setAttribute("aria-busy", String(busy));
    if (this.state.textContent !== state) this.state.textContent = state;
    this.note.textContent = note;
  }

  #end(state, note) {
    this.#stopTimers();
    this.draw();
    this.#show(state, { note });
    if (!this.blind) this.offerExchange();
  }

  #stopTimers() {
    clearInterval(this.ticking);
    clearTimeout(this.drawing);
    this.drawing = null;
  }
}

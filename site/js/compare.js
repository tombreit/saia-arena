// SPDX-FileCopyrightText: Thomas Breitner
//
// SPDX-License-Identifier: EUPL-1.2

// The view "Compare": models and settings of the user's choice.

import { DEFAULTS } from "../../config/arena.js";
import { Bench, resultTable } from "./bench.js";
import { $, explainOnHover, h } from "./dom.js";
import { ModelChooser } from "./model-chooser.js";
import { Pane } from "./pane.js";
import { changedSettings, reasoningLevels } from "./saia.js";
import { session } from "./session.js";

const FEWEST = 2;
const MOST = 4;

const LEVELS = {
  none: "off",
  on: "on",
  low: "low",
  medium: "medium",
  high: "high",
  xhigh: "very high",
  max: "maximum",
};

/** A changed setting, as the closed settings show it. */
const SHORT = {
  system: (value) => (value ? "own system prompt" : "no system prompt"),
  temperature: (value) => `temp ${value}`,
  top_p: (value) => `top_p ${value}`,
  reasoning: (value) => `reasoning ${LEVELS[value]}`,
};

/** A pane whose model and settings the user chooses. */
class ModelPane extends Pane {
  constructor({ onchange, onremove }) {
    super();
    this.find(".secret").remove();
    this.chooser = new ModelChooser(this.find(".chooser"), () => {
      this.#offerReasoning();
      onchange();
    });
    this.removeButton = this.find(".remove");
    this.removeButton.addEventListener("click", onremove);
    this.settingsBlock = this.find(".settings");
    this.settingsBlock.addEventListener("input", () => this.#summarise());
    this.settingsBlock.addEventListener("change", onchange);
    this.inputs = [...this.settingsBlock.querySelectorAll("input, textarea, select")];
    this.reasoning = this.find("[name=reasoning]");
    for (const input of this.inputs) if (input !== this.reasoning) input.value = DEFAULTS[input.name];
    for (const button of this.settingsBlock.querySelectorAll(".help")) explainOnHover(button);
    this.reset();
  }

  get model() {
    return this.chooser.value;
  }

  /** As `chatBody` expects them. */
  get settings() {
    const read = ({ type, value }) => (type === "range" ? Number(value) : value.trim());
    return Object.fromEntries(this.inputs.map((input) => [input.name, read(input)]));
  }

  /** Fills the model chooser and keeps the current choice if it still exists. */
  offer(models, wanted = this.model) {
    const hint = session.restoring ? "Connecting to SAIA…" : "Add your API key to choose a model";
    this.chooser.offer(models, wanted, models.length ? "Choose a model" : hint);
    this.lock(!models.length);
  }

  lock(locked) {
    this.locked = locked;
    for (const control of [this.chooser.input, this.removeButton, ...this.inputs]) control.disabled = locked;
    this.#offerReasoning();
  }

  /** The levels differ between models. Keeps the current one if the chosen model knows it, too. */
  #offerReasoning() {
    const { chosen } = this.chooser;
    const levels = chosen ? reasoningLevels(chosen) : [];
    const { value } = this.reasoning;
    const none = chosen && !levels.length ? "not available" : "default";
    const options = [["", none], ...levels.map((level) => [level, LEVELS[level]])];
    this.reasoning.replaceChildren(...options.map(([level, name]) => h("option", { value: level }, name)));
    this.reasoning.value = levels.includes(value) ? value : "";
    this.reasoning.disabled = this.locked || !levels.length;
    this.#summarise();
  }

  /** Shows the values of the sliders, and in the summary all changed settings: visible while the block is closed. */
  #summarise() {
    for (const slider of this.settingsBlock.querySelectorAll(".slider")) {
      $(".value", slider).textContent = $("input", slider).value;
    }
    const changed = Object.entries(changedSettings(this.settings)).map(([name, value]) => SHORT[name](value));
    const pills = changed.flatMap((text) => [" ", h("span", { class: "pill" }, text)]);
    $("summary", this.settingsBlock).replaceChildren("Settings:", ...(changed.length ? pills : [" defaults"]));
  }
}

/**
 * Two to four models with settings of the user's choice. Names are visible, so nothing here
 * counts for the leaderboard. The models are kept in the URL: #compare?models=id,id
 */
export class Compare extends Bench {
  // Models from the URL, until SAIA has said which ones exist.
  wanted = [];
  settingsOpen = false;

  constructor(root) {
    super(root);
    this.results = $(".results", root);
    this.addButton = $(".add", root);
    this.addButton.addEventListener("click", () => {
      this.#add();
      this.panes.at(-1).chooser.input.focus();
    });
    while (this.panes.length < FEWEST) this.#add();
    $(".panes", root).addEventListener("click", (event) => {
      const settings = event.target.closest(".settings > summary")?.parentElement;
      if (!settings) return;
      event.preventDefault();
      this.#toggleSettings(!settings.open);
    });
    session.addEventListener("connection", () => this.#offer());
    session.addEventListener("load", () => {
      for (const { chooser } of this.panes) chooser.refresh(session.models);
    });
  }

  /** Takes over the models named in the URL. A single one goes to the first pane without a model. */
  open(params) {
    const wanted = (params.get("models") ?? "").split(",").filter(Boolean).slice(0, MOST);
    if (wanted.length === 1) {
      const models = this.panes.map(({ model }) => model);
      wanted.unshift(...models.slice(0, Math.max(0, models.indexOf(""))));
    }
    if (wanted.length && !this.controller) {
      this.wanted = wanted;
      while (this.panes.length < wanted.length) this.#add();
      this.#offer();
    }
    this.#updateUrl();
    session.refresh();
  }

  /** The panes stand side by side, so their settings open and close together. Each keeps its own values. */
  #toggleSettings(open) {
    this.settingsOpen = open;
    for (const { settingsBlock } of this.panes) settingsBlock.open = open;
  }

  #offer() {
    this.panes.forEach((pane, i) => {
      const { model } = pane;
      pane.offer(session.models, this.wanted[i]);
      if (session.connected && pane.model === model) return;
      pane.reset(); // the answer belongs to another model
      this.results.hidden = true;
    });
    if (session.connected) this.wanted = [];
    this.#updateUrl();
  }

  #add() {
    const pane = new ModelPane({
      onchange: () => this.#forgetAnswer(pane),
      onremove: () => {
        this.results.hidden = true;
        this.arrange(this.panes.filter((other) => other !== pane));
        this.addButton.focus();
      },
    });
    pane.offer(session.models);
    this.arrange([...this.panes, pane]);
    this.#toggleSettings(this.settingsOpen);
  }

  /** An answer no longer belongs to a pane whose model or settings have changed. */
  #forgetAnswer(pane) {
    pane.reset();
    this.answered = null;
    this.drawReady();
    this.results.hidden = true;
    this.say("");
    this.#updateUrl();
  }

  arrange(panes) {
    super.arrange(panes);
    for (const { removeButton } of panes) removeButton.hidden = panes.length <= FEWEST;
    this.addButton.hidden = panes.length >= MOST;
    this.#updateUrl();
  }

  #updateUrl() {
    if (!location.hash.startsWith("#compare") || !session.connected) return;
    const models = this.panes.map(({ model }) => model).filter(Boolean);
    history.replaceState(null, "", models.length ? `#compare?models=${models.join(",")}` : "#compare");
  }

  async ask(prompt) {
    const { panes } = this;
    const empty = panes.find(({ model }) => !model);
    if (empty) {
      this.say(`Choose ${empty.name} first.`);
      empty.chooser.input.focus();
      return;
    }
    const jobs = panes.map(({ model, settings }) => ({ model, settings }));
    // The table fills up as the models finish. No scrolling: the user is reading.
    const onsettled = () => {
      this.results.hidden = !panes.some(({ finished }) => finished);
      $(".numbers", this.results).replaceChildren(
        resultTable(
          panes,
          jobs.map(({ model }) => model),
        ),
      );
    };
    const running = this.run(prompt, jobs, { onsettled });
    if (!this.controller) return;
    this.results.hidden = true;
    this.addButton.disabled = true;
    for (const pane of panes) pane.lock(true);
    await running;
    for (const pane of panes) pane.lock(!session.connected);
    this.addButton.disabled = false;
  }
}

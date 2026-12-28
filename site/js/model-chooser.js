// SPDX-FileCopyrightText: Thomas Breitner
//
// SPDX-License-Identifier: EUPL-1.2

// How a model looks, and choosing one from the list.

import { $, h, isTouchScreen, picture } from "./dom.js";
import { familyOf, findModels, loadOf } from "./saia.js";
import { session } from "./session.js";

const ABILITIES = {
  image: "Understands images",
  video: "Understands video",
  audio: "Understands audio",
  thought: "Thinks before it answers",
};

function abilityIcon(ability) {
  const [svg, use] = ["svg", "use"].map((tag) => document.createElementNS("http://www.w3.org/2000/svg", tag));
  use.setAttribute("href", `#ability-${ability}`); // drawn in index.html
  svg.append(use);
  return picture(ABILITIES[ability], {}, svg);
}

/** Four bars, or nothing if SAIA does not say how busy the model is. */
function loadBars(model) {
  const load = loadOf(model);
  return load ? [picture(`Load: ${load}`, { class: "load", "data-load": load }, h("i"), h("i"), h("i"), h("i"))] : [];
}

/** A model as in SAIA's own list. */
export function modelCard(model, { showLoad = false } = {}) {
  const { id, name, input = [], output = [] } = model;
  const abilities = Object.keys(ABILITIES).filter((ability) => input.includes(ability) || output.includes(ability));
  return [
    ...(showLoad ? loadBars(model) : []),
    h("span", { class: "names" }, h("strong", {}, name ?? id), h("span", { class: "id" }, id)),
    h("span", { class: "abilities" }, ...abilities.map(abilityIcon)),
  ];
}

/**
 * Chooses a model by name or id: a text field with a list below it, the "editable combobox" of
 * WAI-ARIA. While the list is closed, the chosen model covers the text field, looking as in the list. A <select>
 * cannot be searched, and a <datalist> hides the other models once one is chosen.
 */
export class ModelChooser {
  static count = 0;
  models = [];
  value = "";
  active = null; // the option that Enter chooses

  constructor(root, onchange) {
    this.input = $("input", root);
    this.card = $(".card", root);
    this.popup = $("[popover]", root);
    this.list = $("[role=listbox]", root);
    this.nothing = $("[role=status]", root);
    this.onchange = onchange;
    this.list.id = `models-${++ModelChooser.count}`;
    this.card.id = `${this.list.id}-chosen`;
    this.input.setAttribute("aria-controls", this.list.id);
    this.input.setAttribute("aria-describedby", this.card.id);
    for (const element of [this.input, this.card]) element.addEventListener("click", () => this.open());
    this.input.addEventListener("beforeinput", () => this.open()); // typing starts a new search
    this.input.addEventListener("input", () => this.#draw(this.input.value));
    this.input.addEventListener("keydown", (event) => this.#onKey(event));
    this.input.addEventListener("blur", () => this.close());
    // The focus stays in the text field, and with it the keyboard of a phone.
    for (const element of [this.popup, this.card]) {
      element.addEventListener("mousedown", (event) => event.preventDefault());
    }
    this.list.addEventListener("click", (event) => this.#choose(event.target.closest("[role=option]")));
  }

  /** The chosen model, or undefined. */
  get chosen() {
    return this.models.find(({ id }) => id === this.value);
  }

  offer(models, wanted, hint) {
    this.models = models;
    this.value = models.some(({ id }) => id === wanted) ? wanted : "";
    this.hint = hint;
    this.close();
  }

  get isOpen() {
    return this.popup.matches(":popover-open");
  }

  open() {
    if (this.isOpen || this.input.disabled) return;
    this.input.focus();
    this.input.value = "";
    this.input.placeholder = "Search by name";
    this.#draw("");
    if (isTouchScreen()) this.input.parentElement.scrollIntoView({ block: "start" });
    session.refresh();
  }

  close() {
    if (this.isOpen) this.popup.hidePopover();
    this.input.value = this.value && session.name(this.value);
    this.input.placeholder = this.hint;
    this.input.setAttribute("aria-expanded", "false");
    this.#activate(null);
    this.#drawCard();
  }

  #drawCard() {
    this.card.replaceChildren(...(this.chosen ? modelCard(this.chosen, { showLoad: true }) : []));
  }

  /**
   * SAIA has sent a new list: draws the chosen model again, and the open list at the same place. A chosen model that
   * is gone stays until the user chooses another one: its answer may still be on the screen.
   */
  refresh(models) {
    const { chosen } = this;
    const isGone = chosen && !models.some(({ id }) => id === chosen.id);
    this.models = isGone ? [...models, { ...chosen, demand: null }] : models;
    this.#drawCard();
    if (!this.isOpen) return;
    const { active, list } = this;
    const top = list.scrollTop;
    this.#draw(this.query);
    this.#activate(this.#options.find(({ id }) => id === active?.id) ?? null);
    list.scrollTop = top;
  }

  get #options() {
    return [...this.list.querySelectorAll("[role=option]")];
  }

  #option(model) {
    const props = {
      class: "card",
      role: "option",
      id: `${this.list.id}-${model.id}`,
      "data-model": model.id,
      "aria-selected": String(model.id === this.value),
    };
    return h("div", props, modelCard(model, { showLoad: true }));
  }

  #group(family, models) {
    const heading = h("div", { class: "family", "aria-hidden": "true" }, family);
    return h(
      "div",
      { role: "group", "aria-label": family },
      heading,
      models.map((model) => this.#option(model)),
    );
  }

  /** The open list, with the models that fit what somebody types. */
  #draw(query) {
    this.query = query;
    const found = findModels(this.models, query);
    const families = [...Map.groupBy(found, familyOf)];
    this.list.replaceChildren(...families.map(([family, models]) => this.#group(family, models)));
    this.list.hidden = !found.length;
    this.nothing.textContent = found.length ? "" : `No model matches “${query}”.`;
    if (!this.isOpen) this.popup.showPopover();
    this.input.setAttribute("aria-expanded", "true");
    const options = this.#options;
    const chosen = options.find((option) => option.dataset.model === this.value);
    this.#activate((!query && chosen) || options[0]);
  }

  #activate(option) {
    this.active?.removeAttribute("data-active");
    this.active = option ?? null;
    this.active?.setAttribute("data-active", "");
    this.active?.scrollIntoView({ block: "nearest" });
    if (option) this.input.setAttribute("aria-activedescendant", option.id);
    else this.input.removeAttribute("aria-activedescendant");
  }

  #choose(option) {
    if (!option) return;
    const changed = option.dataset.model !== this.value;
    this.value = option.dataset.model;
    this.close();
    if (changed) this.onchange();
  }

  /** Activates the next option (1) or the one before (-1). After the last one comes the first. */
  #step(by) {
    const options = this.#options;
    this.#activate(options.at((options.indexOf(this.active) + by) % options.length));
  }

  #onKey(event) {
    const actions = {
      ArrowDown: () => this.#step(1),
      ArrowUp: () => this.#step(-1),
      Enter: () => this.#choose(this.active),
      Escape: () => this.close(),
    };
    const action = actions[event.key];
    if (!action || event.isComposing) return;
    if (!this.isOpen && event.key === "Escape") return;
    event.preventDefault();
    if (this.isOpen) action();
    else this.open();
  }
}

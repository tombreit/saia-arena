// SPDX-FileCopyrightText: Thomas Breitner
//
// SPDX-License-Identifier: EUPL-1.2

// The view "Leaderboard".

import { NEEDED } from "../../config/arena.js";
import { $, h, numberCell, spinner } from "./dom.js";
import { count, percent, plural } from "./format.js";
import { countPairs, rate } from "./rating.js";
import { standing } from "./saia.js";
import { LIST_AGE, session } from "./session.js";

const MEDALS = ["🥇", "🥈", "🥉"];
const BADGES = { new: "new", gone: "no longer offered" };
const day = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" });

/** Whether a model is new on SAIA, or gone. Without an API key we do not know, and say nothing. */
function badge(id) {
  const kind = standing(id, session.offered);
  return kind ? [" ", h("span", { class: "badge", "data-kind": kind }, BADGES[kind])] : [];
}

/** Since when SAIA lists a model. That is not when the model was released. */
function since(id) {
  const { created } = session.model(id);
  if (!created) return null;
  const date = new Date(created * 1000);
  return h("span", {}, "on SAIA since ", h("time", { datetime: date.toISOString() }, day.format(date)));
}

/** The results of a model against each opponent, most frequent first. */
function resultsAgainst(id, pairs) {
  const results = pairs.flatMap(({ a, b, winsA, winsB, ties, bad }) => {
    if (a === id) return [{ other: b, won: winsA, lost: winsB, ties, bad }];
    if (b === id) return [{ other: a, won: winsB, lost: winsA, ties, bad }];
    return [];
  });
  const games = ({ won, lost, ties }) => won + lost + ties;
  return results.sort((x, y) => games(y) - games(x) || x.other.localeCompare(y.other));
}

/** What a click on a model shows: how certain its win share is, and its results. */
function record({ id, low, high }, pairs) {
  const heads = ["Against", "Won", "Lost", "Tie", "Both bad"];
  const head = heads.map((label, i) => h("th", { scope: "col", class: i ? "number" : null }, label));
  const rows = resultsAgainst(id, pairs).map(({ other, won, lost, ties, bad }) =>
    h("tr", {}, h("th", { scope: "row" }, session.name(other)), [won, lost, ties, bad].map(count).map(numberCell)),
  );
  return [
    h("p", {}, `Most likely between ${percent(low)} and ${percent(high)}. More votes make this range smaller.`),
    h("table", { class: "opponents" }, h("thead", {}, h("tr", {}, head)), h("tbody", {}, rows)),
  ];
}

function medal(rank) {
  if (rank > MEDALS.length) return String(rank);
  return [
    h("span", { class: "medal", "aria-hidden": "true" }, MEDALS[rank - 1]),
    h("span", { class: "visually-hidden" }, String(rank)),
  ];
}

/** A model and its hidden record: two rows in a table body of their own. */
function ranked(entry, rank, pairs) {
  const { id, share, games } = entry;
  const details = h("td", { class: "record", colspan: "4" });
  const row = h("tr", { hidden: true }, details);
  const button = h("button", { type: "button", class: "model", "aria-expanded": "false" }, session.name(id));
  button.addEventListener("click", () => {
    row.hidden = !row.hidden;
    button.setAttribute("aria-expanded", String(!row.hidden));
    if (!details.hasChildNodes()) details.append(...record(entry, pairs));
  });
  const cells = [
    h("td", { class: "rank" }, medal(rank)),
    h("th", { scope: "row" }, button, badge(id), h("span", { class: "id" }, id, since(id))),
    numberCell(percent(share)),
    numberCell(count(games)),
  ];
  return h("tbody", {}, h("tr", {}, cells), row);
}

/** Win shares from everyone's votes, or only from this browser's. */
export class Leaderboard {
  constructor(root, votes) {
    this.root = root;
    this.votes = votes;
    this.whose = "everyone";
    this.summary = $("[role=status]", root);
    this.table = $(".ranking", root);
    this.others = $(".others", root);
    this.switch = $(".switch", root);
    this.switch.addEventListener("click", ({ target }) => {
      if (!target.value) return;
      this.whose = target.value;
      this.#draw(null);
      this.show();
    });
    session.addEventListener("connection", () => !root.hidden && this.show());
    session.addEventListener("load", () => !root.hidden && this.results && this.#draw(this.results));
  }

  async show() {
    const { whose } = this;
    session.refresh(LIST_AGE);
    for (const button of this.switch.children) button.setAttribute("aria-pressed", String(button.value === whose));
    if (whose === "mine") {
      const votes = this.votes.all();
      this.#draw({ votes: votes.length, pairs: countPairs(votes) });
      return;
    }
    if (this.table.hidden) this.summary.replaceChildren(spinner(), "Loading the votes…");
    try {
      const results = await this.votes.results();
      if (this.whose === whose) this.#draw(results);
    } catch {
      if (this.whose !== whose) return;
      this.#draw(null);
      this.summary.textContent = "The vote store cannot be reached. Your own votes are under “My votes”.";
    }
  }

  /** Null clears the table. */
  #draw(results) {
    this.results = results;
    const { votes, pairs } = results ?? { votes: 0, pairs: [] };
    const needed = NEEDED[this.whose];
    const rated = rate(pairs);
    const enough = rated.filter(({ games }) => games >= needed);
    const others = rated.filter(({ games }) => games < needed).sort((x, y) => y.games - x.games);

    this.summary.textContent = votes ? `Based on ${plural(votes, "vote")} from the Arena.` : "There are no votes yet.";
    this.table.hidden = !enough.length;
    for (const body of [...this.table.tBodies]) body.remove();
    this.table.append(...enough.map((entry, i) => ranked(entry, i + 1, pairs)));

    this.others.replaceChildren();
    if (!others.length) return;
    const names = others.flatMap(({ id, games }) => [", ", `${session.name(id)} (${games})`, ...badge(id)]);
    this.others.append(`Not ranked yet, because a model needs ${needed} votes: `, ...names.slice(1), ".");
  }
}

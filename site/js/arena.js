// SPDX-FileCopyrightText: Thomas Breitner
//
// SPDX-License-Identifier: EUPL-1.2

// The view "Arena": two unnamed models, and a vote.

import { introducesItself } from "./answer.js";
import { Bench, resultTable } from "./bench.js";
import { $ } from "./dom.js";
import { modelCard } from "./model-chooser.js";
import { Pane } from "./pane.js";
import { LIST_AGE, session } from "./session.js";
import { newRoundId, voteBody } from "./votes.js";

const PUBLISH = "saia-arena.publish"; // "yes" or "no", if the user wants the answer remembered

const VOTE_OUTCOMES = {
  publishing: "Publishing your vote…",
  published: "Your vote is published and counts in the leaderboard.",
  private: "Your vote stays in this browser. It only counts under “My votes”.",
  failed: "Publishing did not work. Until it does, your vote only counts under “My votes”.",
  refused: "The vote store refused this vote. It only counts under “My votes”.",
  named: "One answer gave a model name away, so this vote cannot be published. It only counts under “My votes”.",
};

/** Two different random models, without those in `avoid` as long as enough others remain. */
function pickPair(models, avoid = []) {
  const others = models.filter(({ id }) => !avoid.includes(id));
  const pool = others.length >= 2 ? others : [...models];
  const take = () => pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
  return [take(), take()];
}

/** A pane with a random model. It shows nothing that could give the model away until `reveal()`. */
class BlindPane extends Pane {
  constructor() {
    super();
    this.find(".choice").remove();
    this.secret = this.find(".secret");
    this.secretText = this.secret.textContent;
    this.reset();
  }

  reset() {
    super.reset();
    this.blind = true;
    this.secret.textContent = this.secretText;
  }

  reveal(id) {
    this.blind = false;
    this.secret.replaceChildren(...modelCard(session.model(id)));
    this.draw();
    this.offerExchange();
  }
}

/** Two unnamed models answer the same prompt, the user votes, then the names appear. */
export class Arena extends Bench {
  round = null;

  constructor(root, votes) {
    super(root);
    this.votes = votes;
    this.sections = { results: $(".results", root), next: $(".next", root) };
    this.steps = [...root.querySelectorAll(".step p")];
    this.voteButtons = [...root.querySelectorAll(".votes button")];
    this.publishButtons = [...root.querySelectorAll(".publish button")];
    this.remember = $("[name=remember]", root);
    this.arrange([new BlindPane(), new BlindPane()]);

    // While somebody writes a prompt there is time for it: no round starts with models that are long gone.
    this.input.addEventListener("input", () => session.refresh(LIST_AGE));
    for (const button of this.voteButtons) button.addEventListener("click", () => this.vote(button.value));
    for (const button of this.publishButtons) button.addEventListener("click", () => this.answer(button.value));
    this.remember.addEventListener("change", () => {
      if (!this.remember.checked) localStorage.removeItem(PUBLISH);
      this.#drawVote();
    });
    window.addEventListener("storage", () => this.#drawVote()); // answered in another tab
    document.addEventListener("keydown", (event) => this.#onKey(event));
    session.addEventListener("connection", () => !session.connected && this.reset());
    $(".retry", root).addEventListener("click", () => {
      $("h2", this.sections.results).focus({ preventScroll: true }); // the button goes away
      this.#publish();
    });
    $(".new-prompt", root).addEventListener("click", () => this.#startOver());
    $(".new-models", root).addEventListener("click", () => this.ask(this.round.prompt, this.round.models));
  }

  #button(result) {
    return this.voteButtons.find(({ value }) => value === result);
  }

  #show(...names) {
    for (const [name, section] of Object.entries(this.sections)) section.hidden = !names.includes(name);
  }

  /**
   * The vote bar is always there, with both steps: vote, then publish or not. "wait" for the answers, vote
   * "now", then it may "ask" whether to publish. Afterwards it is "done".
   */
  #setVote(state) {
    this.state = state;
    if (state === "ask") this.remember.checked = false;
    this.#drawVote();
  }

  #drawVote() {
    const { state, round } = this;
    const remembered = localStorage.getItem(PUBLISH);
    for (const step of this.steps) {
      step.hidden = step.dataset.state !== state;
      for (const text of step.querySelectorAll("[data-answer]")) text.hidden = text.dataset.answer !== remembered;
    }
    const draw = (buttons, enabled, chosen) => {
      for (const button of buttons) {
        button.disabled = !enabled;
        button.setAttribute("aria-pressed", String(button.value === chosen));
      }
    };
    draw(this.voteButtons, state === "now", round?.vote?.result);
    draw(this.publishButtons, state === "ask", state === "done" ? round.publish : remembered);
    // Without a remembered answer it belongs to the question, otherwise it is the way to be asked again.
    this.remember.disabled = !remembered && state !== "ask";
    if (remembered || state !== "ask") this.remember.checked = Boolean(remembered);
  }

  reset() {
    this.round = null;
    this.#show();
    this.#setVote("wait");
    for (const pane of this.panes) pane.reset();
  }

  #startOver() {
    this.reset();
    this.input.value = "";
    this.drawReady();
    this.input.focus();
    window.scrollTo({ top: 0 });
  }

  async ask(prompt, avoid = []) {
    const models = pickPair(session.models, avoid).map(({ id }) => id);
    const running = this.run(
      prompt,
      models.map((model) => ({ model })),
      { together: true },
    );
    // Not started because of a limit: leave the last round as it is.
    if (!this.controller) return;
    this.input.blur(); // so that the keys for voting work
    const round = { id: newRoundId(), prompt, models };
    this.round = round;
    this.#show();
    this.#setVote("wait");

    const outcomes = await running;
    if (this.round !== round) return;
    if (outcomes.every((outcome) => outcome === "finished")) this.#setVote("now");
    else this.#giveUp(outcomes.includes("failed"));
  }

  /** A round without two answers: there is nothing to vote on. */
  #giveUp(failed) {
    if (failed) session.refresh(); // SAIA may have retired the model
    for (const pane of this.panes) pane.offerExchange();
    this.#show("next");
    $("[role=status]", this.sections.next).textContent = failed
      ? "A model failed, so this round does not count."
      : "You stopped this round, so it does not count.";
    this.sections.next.scrollIntoView({ block: "nearest" });
  }

  /** Keeps the vote in this browser. The names stay hidden until it is clear whether it gets published. */
  vote(result) {
    if (this.state !== "now") return;
    const { round } = this;
    const [a, b] = round.models;
    round.vote = { round: round.id, a, b, result };
    this.votes.add(round.vote);
    const remembered = localStorage.getItem(PUBLISH);
    if (this.#isNamed()) this.#finish("named");
    else if (remembered) this.answer(remembered);
    else this.#askToPublish();
  }

  /** Whether an answer gave its model away. If the prompt did it already, the answers may only repeat it. */
  #isNamed() {
    return !introducesItself(this.round.prompt) && this.panes.some(({ result }) => introducesItself(result.text));
  }

  #askToPublish() {
    this.#setVote("ask");
    const question = $("#publish-question");
    $(".voted", question).textContent = `You voted “${this.#button(this.round.vote.result).lastChild.textContent}”.`;
    // Not to a button: a second Enter must not publish anything.
    question.focus({ preventScroll: true });
  }

  /** "yes" or "no" */
  answer(publish) {
    if (this.remember.checked) localStorage.setItem(PUBLISH, publish);
    this.round.publish = publish;
    this.#finish(publish === "yes" ? "publishing" : "private");
  }

  /** Shows the names and the result, and what happens to the vote: a key of VOTE_OUTCOMES. */
  #finish(state) {
    this.#setVote("done");
    const { round, panes } = this;
    panes.forEach((pane, i) => pane.reveal(round.models[i]));

    const { results, next } = this.sections;
    const heading = $("h2", results);
    heading.replaceChildren("You voted: ", ...this.#button(round.vote.result).cloneNode(true).childNodes);
    $(".numbers", results).replaceChildren(resultTable(panes, round.models));
    $("#sent-vote").textContent = voteBody(round.vote);
    $(".sent", results).open = false;
    $("[role=status]", next).textContent = "";
    this.#show("results", "next");
    heading.focus({ preventScroll: true });
    results.scrollIntoView({ block: "nearest" });
    if (state === "publishing") this.#publish();
    else this.#tell(state);
  }

  async #publish() {
    const { round } = this;
    this.#tell("publishing");
    const state = await this.votes.publish(round.vote);
    if (this.round === round) this.#tell(state);
  }

  #tell(state) {
    const { results } = this.sections;
    $("[role=status]", results).textContent = VOTE_OUTCOMES[state];
    $(".retry", results).hidden = state !== "failed";
    $(".sent", results).hidden = !["published", "refused"].includes(state);
  }

  #onKey(event) {
    if (this.state !== "now" || this.root.hidden) return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
    if (event.target.closest?.("input, textarea, select, [popover], dialog")) return;
    const button = this.voteButtons.find(({ ariaKeyShortcuts }) => ariaKeyShortcuts === event.key.toUpperCase());
    if (!button) return;
    event.preventDefault();
    this.vote(button.value);
  }
}

// SPDX-FileCopyrightText: Thomas Breitner
//
// SPDX-License-Identifier: EUPL-1.2

// Starts the page: the views, and which of them is open. Everything else is in js/.

import { Arena } from "./js/arena.js";
import { Compare } from "./js/compare.js";
import { $ } from "./js/dom.js";
import { KeyDialog, showLimits } from "./js/header.js";
import { Leaderboard } from "./js/leaderboard.js";
import { session } from "./js/session.js";
import { Votes } from "./js/votes.js";

const { content: store } = $("meta[name=vote-store]"); // filled by the server, if the votes go to another one
const votes = new Votes({ store });
const views = {
  arena: new Arena($("#view-arena"), votes),
  compare: new Compare($("#view-compare")),
  leaderboard: new Leaderboard($("#view-leaderboard"), votes),
  about: { root: $("#view-about") },
};

/** Where the votes go, and who runs this instance. */
function describeInstance() {
  const { host } = store ? new URL(store) : location;
  for (const element of document.querySelectorAll(".vote-store")) element.textContent = host;
  $("#this-server").textContent = location.host;
  $("#other-store").hidden = !store;
  if (store) $("#other-store a").href = `${store}/#about-data`;
  // The server fills in the imprint if it knows who runs this instance. Only then there is an access log, and somebody
  // to write to.
  for (const element of document.querySelectorAll(".with-imprint")) element.hidden = !$("#imprint").textContent;
}

/** Opens the view that the address names: #about-key is the section "key" of the view "about". */
function route() {
  const [name, query = ""] = location.hash.slice(1).split("?");
  const [view] = name.split("-");
  const current = Object.hasOwn(views, view) ? view : "arena";
  const { root } = views[current];
  for (const other of Object.values(views)) other.root.hidden = other.root !== root;
  for (const link of document.querySelectorAll(".views a, .site-footer a[href='#about']")) {
    if (link.hash === `#${current}`) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  document.title = `${$("h1", root).textContent} | SAIA Arena`;
  if (current === "compare") views.compare.open(new URLSearchParams(query));
  if (current === "leaderboard") views.leaderboard.show();
  window.scrollTo({ top: 0 });
  const heading = $(`[id="${CSS.escape(name)}"] > h2`, root);
  heading?.scrollIntoView();
  heading?.focus({ preventScroll: true });
}

/** A link to a section leads out of the dialog, also if the section is already open behind it. */
function leaveDialog({ target, ctrlKey, metaKey }) {
  if (!ctrlKey && !metaKey) target.closest?.("dialog a[href^='#']")?.closest("dialog").close();
}

describeInstance();
new KeyDialog();
showLimits();
document.addEventListener("click", leaveDialog);
window.addEventListener("hashchange", route);
route();
session.restore().catch((error) => {
  const text = error.status === 401 ? "SAIA no longer accepts the saved API key. Add a new one." : error.message;
  for (const view of [views.arena, views.compare]) view.say(text);
});

// SPDX-FileCopyrightText: Thomas Breitner
//
// SPDX-License-Identifier: EUPL-1.2

// Model answers are untrusted text. Markdown becomes markup, HTML in the answer is
// shown as text (apart from a few harmless tags), and DOMPurify has the last word.
// The page's Content-Security-Policy is the second line of defence. Nothing here loads
// anything: what a pasted text makes a model write must not reach others without a click.

import DOMPurify from "../vendor/purify.es.js";
import { Marked } from "../vendor/marked.esm.js";
import { h } from "./dom.js";

const HARMLESS = /^<\/?(br|sub|sup|kbd|b|i|em|strong|u|mark)\s*\/?>$/i;
const escape = (text) => text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

const markdown = new Marked({
  gfm: true,
  renderer: {
    html: ({ text }) => (HARMLESS.test(text.trim()) ? text : escape(text)),
    // An image would be loaded from anywhere: show where it points instead.
    image: ({ href, text }) => `<a href="${escape(href)}">${escape(text || href)}</a>`,
  },
});

const ALLOWED = {
  ALLOWED_TAGS: [
    "a",
    "b",
    "blockquote",
    "br",
    "code",
    "del",
    "em",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "hr",
    "i",
    "kbd",
    "li",
    "mark",
    "ol",
    "p",
    "pre",
    "strong",
    "sub",
    "sup",
    "table",
    "tbody",
    "td",
    "th",
    "thead",
    "tr",
    "u",
    "ul",
  ],
  ALLOWED_ATTR: ["href", "start", "align"],
  ALLOWED_URI_REGEXP: /^(?:https?|mailto):/i,
  // Not addresses, so the rule above must not drop them: without `start`, the answer
  // "56." (a list to Markdown) would read "1.".
  ADD_URI_SAFE_ATTR: ["start", "align"],
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
  RETURN_DOM_FRAGMENT: true,
};

export function renderMarkdown(text) {
  let fragment;
  try {
    fragment = DOMPurify.sanitize(markdown.parse(text), ALLOWED);
  } catch {
    // Thousands of nested quotes or lists are too much for the parser. The answer still has to appear.
    return h("div", { class: "plain" }, text);
  }
  for (const link of fragment.querySelectorAll("a[href]")) {
    const url = URL.parse(link.getAttribute("href"));
    if (!url) {
      link.removeAttribute("href");
      continue;
    }
    link.href = url.href;
    link.title = url.href;
    link.target = "_blank";
    link.rel = "noopener noreferrer nofollow";
    const target = hiddenTarget(link.textContent, url);
    // <bdi>: characters in the text that reverse the writing direction do not reach the address.
    if (target) link.append(" ", h("bdi", { class: "target" }, `(${target})`));
  }
  // Wide code and tables scroll sideways; the keyboard has to get there, too.
  for (const block of fragment.querySelectorAll("pre, table")) block.tabIndex = 0;
  return fragment;
}

/**
 * Where a link in an answer really leads, or null if its text is that address already.
 * "[https://gwdg.de](https://evil.example)" must not pass for a link to GWDG.
 */
export function hiddenTarget(text, url) {
  if (url.protocol === "mailto:") return text === url.pathname ? null : url.pathname;
  const shown = /\s/.test(text) ? null : URL.parse(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  if (shown?.host !== url.host) return url.host;
  // "https://gwdg.de@evil.example" leads to evil.example. A host with lookalike letters shows as "xn--…".
  const isAddress = !shown.username && !shown.password && text.toLowerCase().includes(url.host);
  return isAddress ? null : url.host;
}

// SPDX-FileCopyrightText: Thomas Breitner
//
// SPDX-License-Identifier: EUPL-1.2

// What the text of an answer says about itself: that it will not end, or who wrote it. No page code.

import { FAMILIES, LONGEST } from "../../config/arena.js";

// Some answers never end: the model is stuck in a loop, or writes a jumble of tokens (likely with temp 2). SAIA
// would send them until the context of the model is full, so the page cuts them off. All limits are in characters.

/** The end of the text is the same passage again and again: at least 4 times, and 5,000 characters. */
function isLoop(text) {
  if (text.length < 5000) return false;
  const end = text.slice(-100);
  const before = text.lastIndexOf(end, text.length - end.length - 1);
  const period = text.length - end.length - before;
  const length = Math.max(5000, 4 * period);
  if (before < 0 || text.length < length) return false;
  const tail = text.slice(-length);
  return tail.slice(period) === tail.slice(0, -period);
}

const SCRIPTS = [
  "Cyrillic",
  "Greek",
  "Arabic",
  "Hebrew",
  "Thai",
  "Hangul",
  "Devanagari",
  "Bengali",
  "Tamil",
  "Telugu",
  "Georgian",
  "Armenian",
]
  .map((name) => `\\p{Script=${name}}`)
  .concat("[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}]")
  .map((script) => new RegExp(script, "u"));
const BESIDE_LATIN = /(?<=\p{Script=Latin})(?!\p{Script=Latin})\p{L}|(?!\p{Script=Latin})\p{L}(?=\p{Script=Latin})/gu;

/**
 * Words like "burning制订" and "seemingвели", in many scripts at once. Real text in several languages has something
 * between them, a space at least: in 2,000 characters a jumble has about 100 such places, other text hardly any.
 */
function isJumble(text) {
  const letters = text.slice(-2000).match(BESIDE_LATIN) ?? [];
  return letters.length >= 40 && SCRIPTS.filter((script) => letters.some((letter) => script.test(letter))).length >= 4;
}

/** Why a growing text will not come to a good end: "loop", "jumble", "long", or null if it still may. */
export function runaway(text, longest = LONGEST.text) {
  if (isLoop(text)) return "loop";
  if (isJumble(text)) return "jumble";
  return text.length > longest ? "long" : null;
}

const INTRODUCTION = new RegExp(
  "\\b(i am|i['’]m|my name is|i was (?:made|built|developed|created|trained) by|" +
    "ich bin|ich hei(?:ß|ss)e|mein name ist|ich wurde von)\\b" +
    `[^.!?\\n]{0,60}?\\b(${FAMILIES.map(RegExp.escape).join("|")})`,
  "i",
);

/** Whether an answer introduces its author, which ends the blindness of a round. */
export function introducesItself(text) {
  return INTRODUCTION.test(text);
}

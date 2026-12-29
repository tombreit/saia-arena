// SPDX-FileCopyrightText: Thomas Breitner
//
// SPDX-License-Identifier: EUPL-1.2

// What may change although the code does not, and is the same for all instances. The server and the page both load this
// file, so nothing in here can be secret. The server also writes these values into the texts of site/index.html.
//
// What differs between instances are environment variables (README.md, "Run it yourself"). The addresses of this
// project are in package.json.

// ---------------------------------------------------------------- SAIA: changes when GWDG changes something

/** The API key is only ever sent to `api`. The others are links in the page. */
export const SAIA = {
  api: "https://chat-ai.academiccloud.de/v1",
  keys: "https://saia.gwdg.de/keys",
  privacy: "https://gwdg.de/data-protection-notice/",
  chat: "https://chat-ai.academiccloud.de/chat/",
};

// SAIA has no field for "external". Its documentation names the suffix "(External)"
// as the mark; the id prefixes are a safety net in case a name lacks it.
export const COMMERCIAL = /^(gpt-(?!oss)|chatgpt|o\d(-|$)|claude|gemini|grok)/i;

// SAIA does not say which levels a model knows, and some models refuse all others with an error.
// These are the choices of GWDG's Chat AI, tried out in December 2026.
export const REASONING = {
  "deepseek-v4-flash-0731": ["none", "low", "medium", "high"],
  "deepseek-v4.1-flash-1017": ["none", "low", "high", "xhigh", "max"],
  "glm-5.3": ["low", "high", "max"], // cannot be switched off
  "glm-5.3-flash": ["low", "high", "max"],
  "mistral-large-4-1t-a52b": ["low", "medium", "high"],
  "qwen3.6-35b-a3b": ["none", "on"], // thinks, although SAIA's list does not say so
  "qwen3.8-27b": ["none", "low", "medium", "xhigh"],
};

/** Models and their makers. An answer that introduces itself with one of these names ends the blindness of a round. */
export const FAMILIES = [
  "qwen",
  "alibaba",
  "tongyi",
  "llama",
  "meta ai",
  "gemma",
  "gemini",
  "google",
  "mistral",
  "deepseek",
  "glm",
  "zhipu",
  "z.ai",
  "eurollm",
  "openai",
  "chatgpt",
  "gpt",
  "claude",
  "anthropic",
];

// ---------------------------------------------------------------- Our own rules

/** The default of GWDG's Chat AI, so that models answer here as they do there. */
export const SYSTEM_PROMPT = "You are a helpful assistant.";

/**
 * Where the settings in Compare start, as in Chat AI. Temperature and top_p are always sent from there, so that
 * the sliders tell the truth: SAIA's documentation does not say which values it uses without them.
 */
export const DEFAULTS = { system: SYSTEM_PROMPT, temperature: 0.5, top_p: 0.5, reasoning: "" };

/** Votes before a model gets a rank. */
export const NEEDED = { everyone: 10, mine: 3 };

/** Models in the shared leaderboard, those with the most votes. More than SAIA offers, so only made-up ones are left out. */
export const MOST_MODELS = 100;

/** So many days after SAIA has added it, a model counts as new. */
export const NEW_DAYS = 60;

/** Longer answers are cut off. In characters. */
export const LONGEST = { text: 40_000, thinking: 100_000 };

/** Votes that the server accepts in a day: from one address (instances may set another number), and from all. */
export const VOTES_PER_DAY = { address: 300, all: 3000 };

/** Requests of any kind that the server answers for one address. A first visit takes 22, and many people may share one. */
export const REQUESTS_PER_MINUTE = 3000;

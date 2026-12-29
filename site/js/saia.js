// SPDX-FileCopyrightText: Thomas Breitner
//
// SPDX-License-Identifier: EUPL-1.2

// Everything about SAIA's API: which models there are, asking one of them, and reading its answer. No page code.

import { COMMERCIAL, DEFAULTS, LONGEST, NEW_DAYS, REASONING, SAIA, SYSTEM_PROMPT } from "../../config/arena.js";
import { runaway } from "./answer.js";

/** GWDG's word for the open-weight models that it runs itself. The others are external. */
export function isInternal({ id, name = "" }) {
  return !/\(external\)/i.test(name) && !COMMERCIAL.test(id);
}

/** Internal, and turns text into text. */
export function isOffered(model) {
  const { input = ["text"], output = ["text"] } = model;
  return isInternal(model) && input.includes("text") && output.includes("text");
}

/** Accepts requests at the moment, too. */
export const isPlayable = (model) => isOffered(model) && (model.status ?? "ready") === "ready";

/**
 * What the leaderboard says about a model: "new" on SAIA, "gone", or null. `offered` is SAIA's list. A model that is
 * only unavailable is still on it. An empty list means that we do not know SAIA's, not that all models are gone.
 */
export function standing(id, offered, now = Date.now()) {
  if (!offered.length) return null;
  const model = offered.find((other) => other.id === id);
  if (!model) return "gone";
  return now - model.created * 1000 < NEW_DAYS * 24 * 60 * 60 * 1000 ? "new" : null;
}

/** How busy a model is, on the scale of SAIA's own model list; null if SAIA does not say. */
export function loadOf({ demand }) {
  if (typeof demand !== "number") return null;
  if (demand <= 1) return "low";
  if (demand <= 3) return "medium";
  return demand <= 5 ? "high" : "very high";
}

/** "DeepSeek V4 Flash" belongs to "DeepSeek". */
export const familyOf = ({ id, name }) => (name ?? id).split(/[\s-]/, 1)[0];

/** The models that fit what someone types. Each word has to be in the name or the id; "glm5.3" finds "GLM 5.3", too. */
export function findModels(models, query) {
  const dense = (text) => text.toLowerCase().replace(/[\s-]/g, "");
  const words = query.split(/\s+/).map(dense).filter(Boolean);
  const fits = ({ id, name = "" }, word) => dense(name).includes(word) || dense(id).includes(word);
  return models.filter((model) => words.every((word) => fits(model, word)));
}

/** The reasoning levels to choose from. On and off are safe for all: a model that does not know them ignores them. */
export function reasoningLevels({ id, output = [] }) {
  return REASONING[id] ?? (output.includes("thought") ? ["none", "on"] : []);
}

function reasoningFields(model, level) {
  if (!level) return {};
  if (model.startsWith("mistral")) return { reasoning_effort: level };
  if (level === "none") return { chat_template_kwargs: { enable_thinking: false } };
  return { chat_template_kwargs: { enable_thinking: true, ...(level === "on" ? {} : { reasoning_effort: level }) } };
}

/** Only the settings that differ from the defaults. */
export function changedSettings(settings) {
  return Object.fromEntries(Object.entries(settings).filter(([name, value]) => value !== DEFAULTS[name]));
}

/**
 * What is sent to SAIA. `settings` may hold system, reasoning, temperature and top_p. An empty `system`
 * sends no system prompt; reasoning, temperature and top_p stay at the model's default if they are missing.
 */
export function chatBody({ model, prompt, settings: { system = SYSTEM_PROMPT, reasoning, ...sampling } = {} }) {
  return {
    ...sampling,
    ...reasoningFields(model, reasoning),
    model,
    messages: [...(system ? [{ role: "system", content: system }] : []), { role: "user", content: prompt }],
    stream: true,
    stream_options: { include_usage: true },
  };
}

/**
 * The same request for a terminal. The API key is not in here, only the name of a variable.
 * A single quote inside a quoted shell string has to be written as '\''.
 */
export function curlCommand(body) {
  const json = JSON.stringify(body, null, 2).replaceAll("'", "'\\''");
  return [
    `curl -i --no-buffer ${SAIA.api}/chat/completions`,
    '-H "Authorization: Bearer $SAIA_API_KEY"',
    '-H "Content-Type: application/json"',
    `-d '${json}'`,
  ].join(" \\\n  ");
}

/** A response the way `curl -i` prints it, with the headers that SAIA lets a web page read. */
export function responseText({ status, headers, raw }) {
  if (!status) return "No response arrived.";
  return [`HTTP ${status}`, ...headers.map((header) => header.join(": ")), "", raw].join("\n");
}

export class SaiaError extends Error {
  constructor(message, { status = 0, retryAfter = null, scope = null } = {}) {
    super(message);
    this.name = "SaiaError";
    this.status = status;
    this.retryAfter = retryAfter;
    this.scope = scope;
  }
}

async function errorFrom(response, onRaw = () => {}) {
  let detail = "";
  try {
    const text = await response.text();
    onRaw(text);
    detail = JSON.parse(text).error?.message ?? "";
  } catch {
    // Not JSON (a proxy's error page, for example): the status has to do.
  }
  const retryAfter = Number.parseInt(response.headers.get("retry-after"), 10);
  const options = {
    status: response.status,
    retryAfter: Number.isNaN(retryAfter) ? null : retryAfter,
    scope: response.headers.get("x-ratelimit-scope"),
  };
  return new SaiaError(messageFor(response.status, detail), options);
}

function messageFor(status, detail) {
  if (status === 401) return "SAIA does not accept this API key.";
  if (status === 429) return detail || "A request limit of this API key is used up.";
  if (status >= 500) return `SAIA cannot serve this model right now (error ${status}).`;
  return detail ? `SAIA answered: ${detail}` : `SAIA answered with error ${status}.`;
}

/** The only place that sends the API key. `SAIA.api` is a constant, and a redirect cannot lead the key anywhere else. */
async function request(path, apiKey, init = {}) {
  try {
    return await fetch(SAIA.api + path, {
      ...init,
      headers: { ...init.headers, Authorization: `Bearer ${apiKey}` },
      redirect: "error",
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
  } catch (error) {
    if (error.name === "AbortError") throw error;
    throw new SaiaError("SAIA cannot be reached. Check your connection.");
  }
}

/** The internal models that SAIA offers for this key, sorted by name. Some may be unavailable: see `isPlayable`. */
export async function fetchModels(apiKey, signal) {
  const response = await request("/models", apiKey, { signal });
  if (!response.ok) throw await errorFrom(response);
  const { data } = await response.json();
  return data.filter(isOffered).sort((a, b) => (a.name ?? a.id).localeCompare(b.name ?? b.id));
}

/** The `data:` payloads of a server-sent event stream, wherever its chunks are cut. `onRaw` gets all of its text. */
export async function* readEvents(stream, onRaw = () => {}) {
  const decoder = new TextDecoder();
  const reader = stream.getReader();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      const text = done ? decoder.decode() : decoder.decode(value, { stream: true });
      onRaw(text);
      buffer += text;
      const lines = buffer.split(/\r?\n/);
      buffer = done ? "" : lines.pop();
      for (const line of lines) {
        if (line.startsWith("data:")) yield line.slice(5).trim();
      }
      if (done) return;
    }
  } finally {
    // Whoever stops reading ends the request, too. After the end, or an error, this does nothing.
    reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

/** Some models write their thinking into the answer as <think>…</think>. */
export function splitThinking(text) {
  const match = /^\s*<think>([\s\S]*?)(?:<\/think>|$)/.exec(text);
  return match ? { thinking: match[1].trim(), text: text.slice(match[0].length).trimStart() } : { thinking: "", text };
}

/** What one `data:` payload says. Something that is not JSON says nothing; an error from SAIA is thrown. */
function readChunk(payload) {
  let chunk;
  try {
    chunk = JSON.parse(payload);
  } catch {
    return {};
  }
  if (chunk.error) throw new SaiaError(`SAIA stopped the answer: ${chunk.error.message ?? "unknown error"}`);
  const choice = chunk.choices?.[0];
  const delta = choice?.delta ?? {};
  return {
    usage: chunk.usage,
    finish: choice?.finish_reason,
    thought: delta.reasoning ?? delta.reasoning_content ?? "",
    text: delta.content ?? "",
  };
}

const CHECK_EVERY = 500; // characters between two looks at whether the answer still makes sense

const NO_ANSWER = {
  text: "",
  thinking: "",
  usage: null, // token counts, at the end of the stream
  finish: null, // why the model stopped
  cut: null, // why the answer was cut off here (`runaway`): then `usage` never arrives
  pieces: 0, // chunks of the stream: close to the number of tokens until `usage` arrives with the real one
  firstToken: null, // milliseconds since the start, like `total`
  total: null,
};

/** Collects a chat stream into an object like NO_ANSWER. `onUpdate` gets it each time it grows. */
export async function collect(stream, options = {}) {
  const { onUpdate = () => {}, onRaw, now = () => performance.now(), started = now() } = options;
  const result = { ...NO_ANSWER };
  let content = "";
  let reasoning = "";
  let checked = 0;
  let complete = false;

  for await (const payload of readEvents(stream, onRaw)) {
    if (payload === "[DONE]") {
      complete = true;
      break;
    }
    const { usage, finish, thought, text } = readChunk(payload);
    if (usage) result.usage = usage;
    if (finish) result.finish = finish;
    if (!thought && !text) continue;

    result.firstToken ??= now() - started;
    result.pieces += 1;
    reasoning += thought;
    content += text;
    const split = splitThinking(content);
    result.text = split.text;
    result.thinking = reasoning + split.thinking;
    onUpdate(result);

    const length = reasoning.length + content.length;
    if (length - checked < CHECK_EVERY) continue;
    checked = length;
    result.cut = runaway(result.text) ?? runaway(result.thinking, LONGEST.thinking);
    if (result.cut) break;
  }

  if (!complete && !result.finish && !result.cut) {
    throw new SaiaError("The connection ended before the answer was complete.");
  }
  result.total = now() - started;
  return result;
}

/**
 * One prompt to one model, with the settings of `chatBody`. `onUpdate` receives the growing result of `collect`.
 * `onHeaders` receives the response headers (request limits). `onSend` receives the exchange:
 * what is sent and, as it arrives, what comes back. The API key is not part of it.
 */
export async function chat({ apiKey, model, prompt, settings, signal, onUpdate, onSend, onHeaders }) {
  const exchange = { body: chatBody({ model, prompt, settings }), status: null, headers: [], raw: "" };
  const onRaw = (text) => {
    exchange.raw += text;
  };
  onSend(exchange);
  const started = performance.now();
  const response = await request("/chat/completions", apiKey, {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(exchange.body),
  });
  exchange.status = response.status;
  exchange.headers = [...response.headers];
  onHeaders(response.headers);
  if (!response.ok) throw await errorFrom(response, onRaw);
  try {
    return await collect(response.body, { onUpdate, onRaw, started });
  } catch (error) {
    if (error.name === "AbortError" || error instanceof SaiaError) throw error;
    throw new SaiaError("The connection broke off before the answer was complete.");
  }
}

/** Token counts and speed of a finished answer. Unknown values are null. */
export function measure({ usage, thinking, firstToken, total }) {
  const output = usage?.completion_tokens ?? null;
  const reported = usage?.completion_tokens_details?.reasoning_tokens;
  // Without a reported number, "no thinking text" means zero; otherwise the split is unknown.
  const thought = reported ?? (thinking ? null : 0);
  const seconds = total !== null && firstToken !== null ? (total - firstToken) / 1000 : 0;
  return {
    prompt: usage?.prompt_tokens ?? null,
    output,
    thinking: thought,
    answer: output !== null && thought !== null ? output - thought : null,
    firstToken,
    total,
    // Too short a stream says nothing about speed.
    speed: output > 1 && seconds > 0.05 ? output / seconds : null,
  };
}

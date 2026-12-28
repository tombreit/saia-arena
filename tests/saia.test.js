// SPDX-FileCopyrightText: Thomas Breitner
//
// SPDX-License-Identifier: EUPL-1.2

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { DEFAULTS, NEW_DAYS, SYSTEM_PROMPT } from "../config/arena.js";
import { introducesItself, runaway } from "../site/js/answer.js";
import { hiddenTarget } from "../site/js/markdown.js";
import {
  changedSettings,
  chatBody,
  collect,
  curlCommand,
  familyOf,
  findModels,
  isOffered,
  isOpenWeight,
  isPlayable,
  loadOf,
  measure,
  readEvents,
  reasoningLevels,
  responseText,
  SaiaError,
  splitThinking,
  standing,
} from "../site/js/saia.js";

const stream = (...parts) =>
  new ReadableStream({
    start(controller) {
      for (const part of parts) controller.enqueue(typeof part === "string" ? new TextEncoder().encode(part) : part);
      controller.close();
    },
  });
const event = (value) => `data: ${typeof value === "string" ? value : JSON.stringify(value)}\n\n`;
const delta = (value, finish = null) => event({ choices: [{ index: 0, delta: value, finish_reason: finish }] });

test("external models are recognised by name, commercial ones also by id", () => {
  assert.equal(isOpenWeight({ id: "claude-fable-5", name: "Anthropic Claude Fable 5 (External)" }), false);
  assert.equal(isOpenWeight({ id: "some-new-model", name: "Some New Model (external)" }), false);
  for (const id of ["gpt-5.5", "o3", "o3-mini", "claude-sonnet-5", "gemini-3-pro"])
    assert.equal(isOpenWeight({ id, name: id }), false, id);
  for (const id of [
    "gpt-oss-120b",
    "qwen3.8-27b",
    "gemma-4-31b-it",
    "glm-5.3",
    "mistral-large-4-1t-a52b",
    "olmo-3-32b",
  ]) {
    assert.equal(isOpenWeight({ id, name: id }), true, id);
  }
});

test("only ready text models take part", () => {
  const model = {
    id: "qwen3.8-27b",
    name: "Qwen",
    status: "ready",
    input: ["text", "image"],
    output: ["text", "thought"],
  };
  assert.equal(isPlayable(model), true);
  assert.equal(isPlayable({ ...model, status: "unavailable" }), false);
  assert.equal(isPlayable({ ...model, output: ["image"] }), false);
  assert.equal(isPlayable({ ...model, input: ["audio"] }), false);
});

test("a model that is unavailable is still offered, others than text models are not", () => {
  const model = {
    id: "qwen3.8-27b",
    name: "Qwen",
    status: "ready",
    input: ["text", "image"],
    output: ["text", "thought"],
  };
  assert.equal(isOffered(model), true);
  assert.equal(isOffered({ ...model, status: "unavailable" }), true);
  assert.equal(isOffered({ ...model, output: ["image"] }), false);
  assert.equal(isOffered({ ...model, name: "Qwen (External)" }), false);
});

test("a model is new for some weeks, and gone when SAIA no longer lists it", () => {
  const now = Date.UTC(2026, 11, 26, 12);
  const added = (days) => (now - days * 86_400_000) / 1000;
  const offered = [
    { id: "today", created: added(0) },
    { id: "almost", created: added(NEW_DAYS - 0.01) },
    { id: "over", created: added(NEW_DAYS) },
    { id: "old", created: added(300) },
    { id: "down", created: added(300), status: "unavailable" },
    { id: "undated" },
    { id: "empty", created: null },
  ];
  const all = Object.fromEntries([...offered, { id: "missing" }].map(({ id }) => [id, standing(id, offered, now)]));
  assert.deepEqual(all, {
    today: "new",
    almost: "new",
    over: null,
    old: null,
    down: null,
    undated: null,
    empty: null,
    missing: "gone",
  });
  assert.equal(standing("missing", [], now), null, "without a list we do not know");
});

test("the load of a model follows SAIA's own scale", () => {
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 6, 40].map((demand) => loadOf({ demand })),
    ["low", "low", "medium", "medium", "high", "high", "very high", "very high"],
  );
  assert.equal(loadOf({}), null);
  assert.equal(loadOf({ demand: null }), null);
});

test("models are found by words from name or id, however they are spaced", () => {
  const models = [
    { id: "glm-5.3", name: "GLM 5.3" },
    { id: "glm-5.3-flash", name: "GLM 5.3 Flash" },
    { id: "qwen3.8-27b", name: "Qwen 3.8 27B" },
    { id: "nameless-1" },
  ];
  const found = (query) => findModels(models, query).map(({ id }) => id);
  assert.equal(found("").length, 4);
  assert.deepEqual(found("glm"), ["glm-5.3", "glm-5.3-flash"]);
  assert.deepEqual(found(" flash GLM "), ["glm-5.3-flash"]);
  assert.deepEqual(found("qwen3.8"), ["qwen3.8-27b"]);
  assert.deepEqual(found("Qwen 3.8"), ["qwen3.8-27b"]);
  assert.deepEqual(found("glm5"), ["glm-5.3", "glm-5.3-flash"]);
  assert.deepEqual(found("name"), ["nameless-1"]);
  assert.deepEqual(found("claude"), []);
  assert.deepEqual(found("(.*"), []);
});

test("reasoning levels depend on the model", () => {
  assert.deepEqual(reasoningLevels({ id: "glm-5.3", output: ["text", "thought"] }), ["low", "high", "max"]);
  assert.deepEqual(reasoningLevels({ id: "new-model", output: ["text", "thought"] }), ["none", "on"]);
  assert.deepEqual(reasoningLevels({ id: "meta-llama-3.1-8b-instruct", output: ["text"] }), []);
});

test("only settings that are set are sent, in the form each model expects", () => {
  const body = (model, settings) => {
    const { stream, stream_options, ...rest } = chatBody({ model, prompt: "Hi", settings });
    assert.deepEqual({ stream, stream_options }, { stream: true, stream_options: { include_usage: true } });
    return rest;
  };
  const user = { role: "user", content: "Hi" };
  const messages = [{ role: "system", content: SYSTEM_PROMPT }, user];
  assert.deepEqual(body("glm-5.3"), { model: "glm-5.3", messages });
  assert.deepEqual(body("glm-5.3", { temperature: 0, top_p: 0.5 }), {
    model: "glm-5.3",
    messages,
    temperature: 0,
    top_p: 0.5,
  });
  assert.deepEqual(body("glm-5.3", { system: "Be brief." }).messages, [{ role: "system", content: "Be brief." }, user]);
  assert.deepEqual(body("glm-5.3", { system: "" }).messages, [user]);
  assert.deepEqual(body("qwen3.8-27b", { reasoning: "none" }).chat_template_kwargs, { enable_thinking: false });
  assert.deepEqual(body("gemma-4-31b-it", { reasoning: "on" }).chat_template_kwargs, { enable_thinking: true });
  assert.deepEqual(body("glm-5.3", { reasoning: "high" }).chat_template_kwargs, {
    enable_thinking: true,
    reasoning_effort: "high",
  });
  assert.deepEqual(body("mistral-large-4-1t-a52b", { reasoning: "low" }), {
    model: "mistral-large-4-1t-a52b",
    messages,
    reasoning_effort: "low",
  });
});

test("Compare sends what its sliders show, also untouched; only changes count as changed", () => {
  const { temperature, top_p, ...rest } = chatBody({ model: "glm-5.3", prompt: "Hi", settings: DEFAULTS });
  assert.deepEqual({ temperature, top_p }, { temperature: 0.5, top_p: 0.5 });
  assert.deepEqual(rest, chatBody({ model: "glm-5.3", prompt: "Hi" })); // the Arena leaves both to the model
  assert.deepEqual(changedSettings(DEFAULTS), {});
  assert.deepEqual(changedSettings({ ...DEFAULTS, system: "", temperature: 0, reasoning: "low" }), {
    system: "",
    temperature: 0,
    reasoning: "low",
  });
});

test("the curl command sends the same request, whatever the prompt contains", () => {
  const body = chatBody({
    model: "glm-5.3",
    prompt: `It's "5 $" & \`date\` $(id)\n\\n 'Grüße'!`,
    settings: { temperature: 0 },
  });
  // A shell function takes the place of curl and prints its arguments.
  const script = `curl() { printf '%s\\0' "$@"; }\n${curlCommand(body)}`;
  const args = execFileSync("sh", ["-c", script], { encoding: "utf8", env: { SAIA_API_KEY: "secret" } }).split("\0");
  assert.deepEqual(JSON.parse(args[args.indexOf("-d") + 1]), body);
  assert.ok(args.includes("https://chat-ai.academiccloud.de/v1/chat/completions"));
  assert.ok(args.includes("Authorization: Bearer secret"));
  assert.equal(args.length, 10); // nothing fell apart into further arguments
});

test("the raw response stays as it came, also inside a character and when it breaks off", async () => {
  const text = `: comment\r\n${delta({ content: "Grüße" })}${event("not json")}data: {"cut`;
  const bytes = new TextEncoder().encode(text);
  for (let cut = 1; cut < bytes.length; cut += 1) {
    let raw = "";
    await assert.rejects(
      collect(stream(bytes.slice(0, cut), bytes.slice(cut)), { onRaw: (part) => (raw += part) }),
      SaiaError,
    );
    assert.equal(raw, text, `cut at ${cut}`);
  }
  assert.equal(
    responseText({ status: 200, headers: [["content-type", "text/event-stream"]], raw: "data: x\n\n" }),
    "HTTP 200\ncontent-type: text/event-stream\n\ndata: x\n\n",
  );
  assert.equal(responseText({ status: null, headers: [], raw: "" }), "No response arrived.");
});

test("the family is the first word of the name", () => {
  assert.equal(familyOf({ id: "deepseek-v4-flash-0731", name: "DeepSeek V4 Flash 0731" }), "DeepSeek");
  assert.equal(familyOf({ id: "glm-5.3" }), "glm");
});

test("a link shows where it leads, unless its text is that address", () => {
  const target = (text, href) => hiddenTarget(text, new URL(href));
  for (const text of ["https://gwdg.de", "https://gwdg.de/a?b#c", "http://gwdg.de/", "gwdg.de", "GWDG.de/a"])
    assert.equal(target(text, "https://gwdg.de/a"), null, text);
  for (const text of [
    "GWDG",
    "",
    "https://gwdg.de",
    "gwdg.de",
    "https://gwdg.de@evil.example",
    "gwdg.de@evil.example",
    "https://evil.example.gwdg.de",
    "https://gwdg.de .evil.example",
    "https://gwdg.de\n.evil.example",
    "evil.example or gwdg.de",
    "\u202Eelpmaxe.live",
  ]) {
    assert.equal(target(text, "https://evil.example/login"), "evil.example", text);
  }
  assert.equal(target("https://gwdg.de@evil.example", "https://gwdg.de@evil.example"), "evil.example");
  assert.equal(target("https://gwdg.de", "https://gwdg.de:8443"), "gwdg.de:8443");
  assert.match(target("https://gwd\u0261.de", "https://gwd\u0261.de"), /^xn--/); // looks like gwdg.de
  assert.equal(target("me@gwdg.de", "mailto:me@gwdg.de"), null);
  assert.equal(target("Support", "mailto:me@evil.example"), "me@evil.example");
});

test("events survive any cut, also inside a character", async () => {
  const bytes = new TextEncoder().encode('data: {"x":"Grüße"}\r\n\r\ndata: [DONE]\n\n');
  for (let cut = 1; cut < bytes.length; cut += 1) {
    const events = [];
    for await (const payload of readEvents(stream(bytes.slice(0, cut), bytes.slice(cut)))) events.push(payload);
    assert.deepEqual(events, ['{"x":"Grüße"}', "[DONE]"], `cut at ${cut}`);
  }
});

test("an answer with thinking and usage", async () => {
  let clock = 0;
  const usage = { prompt_tokens: 63, completion_tokens: 123, completion_tokens_details: { reasoning_tokens: 111 } };
  const result = await collect(
    stream(
      delta({ role: "assistant", content: "" }),
      delta({ reasoning: "The user " }),
      delta({ reasoning: "asks" }),
      delta({ content: "7 × 8 " }),
      delta({ content: "is 56." }),
      delta({}, "stop"),
      event({ choices: [], usage }),
      event("[DONE]"),
    ),
    { started: 0, now: () => (clock += 500) },
  );
  assert.equal(result.text, "7 × 8 is 56.");
  assert.equal(result.thinking, "The user asks");
  assert.equal(result.finish, "stop");
  assert.equal(result.cut, null);
  assert.equal(result.firstToken, 500);
  assert.equal(result.total, 1000);
  const { prompt, output, thinking, answer, speed } = measure(result);
  assert.deepEqual(
    { prompt, output, thinking, answer, speed },
    { prompt: 63, output: 123, thinking: 111, answer: 12, speed: 246 },
  );
});

test("thinking inside the answer text is separated", () => {
  assert.deepEqual(splitThinking("<think>\nhm"), { thinking: "hm", text: "" });
  assert.deepEqual(splitThinking("<think>hm</think>\n\nYes."), { thinking: "hm", text: "Yes." });
  assert.deepEqual(splitThinking("Use <think> tags"), { thinking: "", text: "Use <think> tags" });
});

test("broken streams are errors, not short answers", async () => {
  await assert.rejects(collect(stream(delta({ content: "Half an ans" }))), SaiaError);
  await assert.rejects(
    collect(stream(delta({ content: "x" }), event({ error: { message: "engine died" } }))),
    /engine died/,
  );
});

/** Different on every call, the same in every run. */
const dice =
  (seed = 1) =>
  (sides) =>
    (seed = (seed * 48271) % 2147483647) % sides;
const jumble = (length) => {
  const roll = dice();
  const parts =
    "burning 制订 вели calibration 政务服务 ් outpatient нагрузки <|place_1|> เช AB こと syndrome ניות def λεί surg كتب _tree/> Portugal".split(
      " ",
    );
  let text = "";
  while (text.length < length) text += parts[roll(parts.length)] + (roll(3) ? "" : " ");
  return text;
};

test("answers that will not end are recognised", () => {
  for (const passage of [
    "a",
    "ha ",
    "I will check that again. ",
    "| --- ",
    `${"Wait, let me think about this once more, step by step. ".repeat(20)}So:\n`,
  ]) {
    assert.equal(
      runaway("A good start.\n" + passage.repeat(Math.ceil(7000 / passage.length))),
      "loop",
      passage.slice(0, 30),
    );
  }
  assert.equal(runaway("A good start, and then: " + jumble(3000)), "jumble");
  const roll = dice();
  const essay = Array.from({ length: 9000 }, () => "word".slice(roll(3)) + roll(1000)).join(" ");
  assert.equal(runaway(essay.slice(0, 40_000)), null);
  assert.equal(runaway(essay.slice(0, 40_001)), "long");
});

test("long, monotonous and multilingual answers are left alone", () => {
  const greetings = [
    "Hello",
    "Привет",
    "你好",
    "こんにちは",
    "안녕하세요",
    "مرحبا",
    "שלום",
    "สวัสดี",
    "नमस्ते",
    "Γειά σου",
    "হ্যালো",
    "வணக்கம்",
    "გამარჯობა",
    "Բարեւ",
  ];
  const answers = {
    "100 lines to write at school": "I will not talk in class.\n".repeat(100),
    "all numbers to 3,000": Array.from({ length: 3000 }, (_, i) => i + 1).join(", "),
    "a table with many equal cells":
      "| Name | Value |\n" + Array.from({ length: 300 }, (_, i) => `| row ${i} | 0 | 0 | 0 |\n`).join(""),
    "greetings in many languages": greetings
      .map((word, i) => `| Language ${i} | **${word}** | \`${word}\` |\n`)
      .join("")
      .repeat(3),
    "the same as code": greetings.map((word) => `print("Hi\\n${word}\\n")\n`).join(""),
    "Chinese with English terms": "使用React和Node构建Web应用，然后部署到Docker容器。".repeat(80),
    "Greek letters in formulas": "Δt = 2πr, λx + μy = σz; ".repeat(100),
  };
  for (const [name, text] of Object.entries(answers)) {
    for (let length = 500; length < text.length + 500; length += 500)
      assert.equal(runaway(text.slice(0, length)), null, name);
  }
});

test("an answer without an end is cut off, and so is its request", async () => {
  for (const [field, passage, cut] of [
    ["content", "And again. ", "loop"],
    ["reasoning", "Wait. ", "loop"],
    ["content", jumble(6000), "jumble"],
  ]) {
    let sent = 0;
    let cancelled = false;
    const endless = new ReadableStream({
      pull(controller) {
        const part = passage.length > 1000 ? passage.slice(sent * 20, sent * 20 + 20) : passage;
        sent += 1;
        assert.ok(sent < 5000, "it goes on");
        controller.enqueue(new TextEncoder().encode(delta({ [field]: part })));
      },
      cancel() {
        cancelled = true;
      },
    });
    const result = await collect(endless);
    assert.equal(result.cut, cut);
    assert.equal(cancelled, true);
    assert.equal(measure(result).output, null);
    assert.ok(field === "content" ? result.text : result.thinking && !result.text);
  }
});

test("missing numbers stay unknown", () => {
  const base = { usage: null, thinking: "", firstToken: null, total: null };
  assert.equal(measure(base).output, null);
  assert.equal(measure(base).speed, null);
  const split = measure({ ...base, thinking: "hm", usage: { completion_tokens: 10 } });
  assert.deepEqual([split.thinking, split.answer], [null, null]);
});

test("answers that name their author", () => {
  for (const text of [
    "I'm Qwen, created by Alibaba.",
    "Hello! I am a large language model called Gemma.",
    "Ich bin DeepSeek.",
    "I was trained by Google.",
  ]) {
    assert.equal(introducesItself(text), true, text);
  }
  for (const text of [
    "The llama is a domesticated animal.",
    "Android was developed by Google.",
    "I am sure. Google it.",
    "Mistral winds are cold.",
  ]) {
    assert.equal(introducesItself(text), false, text);
  }
});

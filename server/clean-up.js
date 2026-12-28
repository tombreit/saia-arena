// SPDX-FileCopyrightText: Thomas Breitner
//
// SPDX-License-Identifier: EUPL-1.2

// Shows the models that have votes, but that SAIA does not offer, and deletes the votes for those you choose.
// Runs on your own computer: it asks SAIA with the API key in SAIA_API_KEY, and nobody else gets this key.
//   node server/clean-up.js                  the votes in data/
//   node server/clean-up.js depp exec --     the votes on a server: this comes before the command that runs there

import { spawnSync } from "node:child_process";
import { on, once } from "node:events";
import { clearScreenDown, emitKeypressEvents, moveCursor } from "node:readline";
import { styleText } from "node:util";
import { fetchModels } from "../site/js/saia.js";

const MODELS = `
  SELECT model, count(*) AS votes, min(created_at) AS first, max(created_at) AS last
  FROM (SELECT model_a AS model, created_at FROM votes UNION ALL SELECT model_b, created_at FROM votes)
  GROUP BY model ORDER BY first DESC, model`;
const DELETE = `
  DELETE FROM votes
  WHERE model_a IN (SELECT value FROM json_each(?1)) OR model_b IN (SELECT value FROM json_each(?1))`;

const { stdin, stdout } = process;
const { SAIA_API_KEY: apiKey, ...env } = process.env;
const [program, ...options] = [...process.argv.slice(2), "node", "server/sql.js"];

function stop(message) {
  console.error(message);
  process.exit(1);
}

function sql(...query) {
  const {
    error,
    status,
    stdout: output,
  } = spawnSync(program, [...options, ...query], {
    env,
    encoding: "utf8",
    maxBuffer: Number.POSITIVE_INFINITY,
    stdio: ["ignore", "pipe", "inherit"],
  });
  if (error) stop(`Cannot run ${program}: ${error.message}`);
  if (status !== 0) stop("Cannot read or change the votes.");
  return output;
}

/** Deletes the votes for these models, in portions: one argument of a program cannot be longer than 128 KB. */
function remove(names) {
  for (let i = 0; i < names.length; i += 1000)
    console.log(sql(DELETE, JSON.stringify(names.slice(i, i + 1000))).trim());
}

/** Draws as many models as fit into the window, over the `drawn` lines from before. Returns the number of lines. */
function draw(models, { at, chosen, drawn }) {
  const size = Math.min(models.length, Math.max(1, stdout.rows - 8));
  const from = Math.min(Math.max(0, at - Math.floor(size / 2)), models.length - size);
  moveCursor(stdout, 0, -drawn);
  clearScreenDown(stdout);
  for (const entry of models.slice(from, from + size)) {
    const { model, votes, first, last } = entry;
    const [start, end] = [first, last].map((time) => time.slice(0, 16).replace("T", " "));
    const isHere = entry === models[at];
    const box = `${isHere ? ">" : " "} [${chosen.has(entry) ? "x" : " "}]`;
    const text = `${box}  ${start} to ${end}  ${String(votes).padStart(5)} votes  ${model}`;
    const line = text.slice(0, stdout.columns - 1); // without a line break, or `drawn` would be wrong
    console.log(isHere ? styleText("bold", line) : line);
  }
  return size;
}

/** The names of the models that the user chooses. */
async function choose(models) {
  const chosen = new Set();
  let at = 0;
  let drawn = draw(models, { at, chosen, drawn: 0 });
  for await (const [, { name, ctrl }] of on(stdin, "keypress")) {
    if (name === "return") break;
    if (name === "q" || name === "escape" || (ctrl && name === "c")) return [];
    if (name === "up") at = Math.max(0, at - 1);
    if (name === "down") at = Math.min(models.length - 1, at + 1);
    if (name === "space" && !chosen.delete(models[at])) chosen.add(models[at]);
    if (name === "a") {
      const rest = models.filter((model) => !chosen.has(model));
      if (rest.length) for (const model of rest) chosen.add(model);
      else chosen.clear();
    }
    drawn = draw(models, { at, chosen, drawn });
  }
  return models.filter((model) => chosen.has(model)).map(({ model }) => model);
}

if (!apiKey) stop("Set SAIA_API_KEY to your SAIA API key: it says which models SAIA offers.");
if (!stdin.isTTY || !stdout.isTTY) stop("This needs a terminal.");
const offered = await fetchModels(apiKey, AbortSignal.timeout(10_000)).catch((error) => stop(error.message));
if (!offered.length) stop("SAIA offers no models for this API key, so nothing can be compared.");
const ids = new Set(offered.map(({ id }) => id));
const gone = JSON.parse(sql(MODELS)).filter(({ model }) => !ids.has(model));
if (!gone.length) {
  console.log("Nothing to clean up: SAIA offers all models that have votes.");
  process.exit();
}

console.log(
  "These models have votes, but SAIA does not offer them. Made-up ones should go, but retired ones should stay.",
);
console.log("Many votes within minutes point to a script. Times are in UTC.\n");
console.log("Up/Down: move   Space: choose   A: all   Enter: delete   Q: quit\n");
emitKeypressEvents(stdin);
stdin.setRawMode(true);
const names = await choose(gone);
if (names.length) {
  const which = names.length > 10 ? `these ${names.length} models` : names.join(", ");
  stdout.write(`\nDelete all votes for ${which}? This cannot be undone. y/N `);
  const [, { name }] = await once(stdin, "keypress");
  console.log(name === "y" ? "" : "\nNothing deleted.");
  if (name === "y") remove(names);
} else {
  console.log("\nNothing deleted.");
}
stdin.setRawMode(false);
stdin.pause();

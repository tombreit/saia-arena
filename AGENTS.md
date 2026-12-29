<!--
SPDX-FileCopyrightText: Thomas Breitner

SPDX-License-Identifier: CC0-1.0
-->

# saia-arena

Blind comparisons and a shared leaderboard for the internal models on SAIA (GWDG). See `README.md`.

## Tech stack

- `site/`: `index.html`, `app.css`, `app.js` (starts the page) and native modules in `js/`, one topic each. No framework, no
  build step, not minified, no npm dependencies, no TypeScript, no fonts
- `server/server.js`: Node 24, `node:http` and `node:sqlite` only. Serves `site/` and the vote API: one server, one
  address. Cross-site access to the vote API only for the pages listed in `config/instances.conf`
- `config/`: `arena.js` (a module for Node and browsers, the only file outside of `site/` that the server hands out) and
  `instances.conf`. Because of its path the app has to be at the root of its host
- Vendored: `site/vendor/` (marked, DOMPurify). Update by replacing the files

## Entrypoints

- `npm start` (port 8080), `npm test` (`node --test`, no network)
- `Containerfile`, `.github/workflows/test.yml`. The documented way is Podman. Only the workflow uses Docker, which needs
  `-f Containerfile`
- `pre-commit run --all-files`: Biome, patterns for API keys, licences and white space, tests. Everything about these checks
  is in `.pre-commit-config.yaml`: no config file per tool, nothing in `package.json`. Biome is the only download, and a new
  check should be a pattern, not another tool

## Rules

- The credential is called "SAIA API key"; "token" only means a unit of text
- The API key goes to SAIA only. The vote store never sees API keys, prompts or answers: it gets `voteBody()`,
  which the Arena shows after publishing. Keep the texts about this (key dialog, question, About, README) true
- The key has one way, and README describes it ("The way of the API key"): `header.js` reads it, `session.js` keeps it in
  `#apiKey` and in the browser's storage, `request()` in `saia.js` sends it. No other file may mention it: `tests/key.test.js`
  checks that. Only the last check of a key counts: a late answer about a forgotten or replaced key changes nothing
- The server has no API key, contacts nobody and does not know which models exist. `server/clean-up.js` does: it runs on the
  operator's computer with their key, reaches the votes through `server/sql.js`, for example with `depp exec --` in front, and does
  not pass the key on. Retired and made-up models look the same there, so a person decides, and nothing is chosen in advance
- Scripts can always imitate the page. Do not claim otherwise, and add nothing that only looks like protection: what helps
  is to limit (`RateLimit`) and to be able to delete (`instance`, `server/sql.js`, `server/clean-up.js`). Only a valid vote counts
  for the limit of votes: nonsense must not lock others out. Nothing about the sender is stored
- Made-up models must cost visitors and server nothing: the leaderboard has the `MOST_MODELS` models with the most votes, and
  the database a largest size (`MAX_PAGES`)
- Other instances join through a pull request for `config/instances.conf` and `VOTE_STORE`. A vote goes to one store, never to two
- Publishing a vote is the only request that sends our server anything, and only the user's consent starts it: no
  request on page load, no retries on its own. Opening the leaderboard loads the counts
- The Arena asks about publishing before it shows the names, so that nobody can publish only the votes they like. The
  question must not name the models either. Both answers look the same: no nudging
- The browser stores the API key in `sessionStorage`, or in `localStorage` with "Remember on this device"; never in a
  cookie. The key dialog says it in one sentence, `#about-key` in full: change them together
- Before the vote, nothing in the Arena may give a model away: no names, thinking, token counts or measured
  times. Only the seconds since the prompt count up in both panes. "Inspect" names the model, so it appears only after
  the vote, or when a failed or stopped round cannot be voted on
- "Inspect" shows an answer's `exchange`: the body that was sent and the response as it arrived, never a rebuilt version.
  It stays in memory, and the API key never becomes part of it
- Model output is untrusted: only through `renderMarkdown` or `textContent`. It may load nothing and look up no host
  before a click, and a link shows its real host (`hiddenTarget`). Trusted Types in the CSP make other ways to markup fail
- No third-party requests, no inline scripts or styles: the CSP in `server/server.js` forbids them
- Anybody can run an instance as described in `README.md` ("Run it yourself"): no step more, no required setting
- `depp/` is only about saia-arena.thms.de, deployed with depp: nobody needs it for an instance of their own. Git ignores all
  of it, also the imprint in `depp/.env`: never commit it, and nothing in the repository may depend on it or describe that
  server. Before you change anything there, read `depp/README.md`
- Explanations belong in About (`#view-about`), a view, so that a round goes on while somebody reads. The tools keep one
  sentence and a link to a section (`#about-key`). But what somebody needs in order to decide stays beside the decision:
  where the key goes (key dialog), what is sent (question before publishing)
- The leaderboard shows the win share (`rate`), a number that says itself what it means: no points, no Elo. About explains
  in everyday words first; technical names come last, in one sentence for experts
- Models come and go. Missing from SAIA's list means "no longer offered"; `unavailable` means still offered, but not in the
  Arena right now; no list (no API key) means unknown, so no badge and no date (`standing`). Retired models keep their votes
  and rank. All playable models have the same chance in the Arena, new ones too
- The badges come from the visitor's own list, not from our server. The date is `created`, "on SAIA since": never call it a
  release date
- `Session.refresh` replaces the list while the page is open. It must not touch a running round, an answer on the screen or
  a chosen model, and a failed request must not look like "not connected"
- One place for each value that may change without the code. What differs between instances: an environment variable, with a
  default. SAIA facts and our own rules, the same for all: `config/arena.js`. Instances that may vote here:
  `config/instances.conf`. Addresses of this project: `package.json`. Timeouts, patterns and storage keys are no settings:
  they stay beside the code that uses them. Nothing in `config/` is secret
- `index.html` repeats none of these values. It has placeholders such as `{{new-days}}`, which the server fills (`complete`).
  The words around them have to stay true: change them together with the code, also which rounds count and what is stored.
  `README.md` has no placeholders and repeats some numbers
- The privacy notice (`#about-data`, "Your data") describes what the software does. Change both together. What is only
  true for a public instance (imprint, access log, rights) is marked `with-imprint` and appears only if `IMPRINT` is set
- Current browsers only: prefer native elements (`<dialog>`, `<details>`, popovers) to own code. The model chooser is
  the exception (`ModelChooser`, an editable combobox): no native element can be searched and shows all choices
- In Compare, the settings of all panes open and close together; each pane keeps its own values
- Fixed markup belongs in `index.html`, not in JavaScript
- Classes say what something is, attributes say in which state it is (`hidden`, `disabled`, `aria-*`, `data-*`). JavaScript
  never finds an element by its look (`.primary`, `.scroll`), but by id, role, type, name or a class for the part
- Biome formats JavaScript and CSS, with up to 120 characters per line. Never format by hand or switch it off for a part
- `app.css` follows the page from top to bottom. Everything about a part stands in one place, also its `@media` rules,
  nested. What most parts need is set once in the base, and a layout for certain widths only in its own `@media` block,
  so that nothing has to be undone
- Simple CSS wins over polishing: a few pixels are not worth a value or a rule of their own. All distances are 0.25, 0.5,
  0.75, 1, 1.25 or 2rem (in answers em), there is one corner radius (`--round`), and emojis have two sizes beside text size
- These modules stay free of page code, so that Node can test them: `saia.js`, `answer.js`, `limits.js`, `rating.js`,
  `votes.js`, `format.js` and `hiddenTarget` in `markdown.js`. `server/clean-up.js` imports `saia.js`, too
- Modules import `../../config/arena.js`. In the browser that is `/config/arena.js`: an address cannot go above the root
- Arena and Compare share one layout (`Bench`, `Pane`): prompt centered on top, panes below from the start. What
  differs is the configure block of a pane
- The vote bar is always visible and holds both steps, vote and publish. What is not possible yet is grey, the note says
  why, and what was chosen stays marked. On wide screens the bar keeps its height through all steps
- Enter sends the prompt, Shift + Enter starts a new line. On-screen keyboards have no Shift + Enter: there Enter starts
  a new line
- Answers that do not end are cut off by the page (`runaway`), the same way for all models and by length, not by time: a
  busy server says nothing about a model. A cut-off answer counts as finished, so that one can vote. A new rule there
  must not hit real text: long lists, code, tables, many languages. The request has no `max_tokens`
- Arena models always answer with their default settings: votes compare models, not settings. The system prompt is the
  same for all (`SYSTEM_PROMPT`, the default of Chat AI); Compare starts with it, too
- The sliders of Compare follow Chat AI: words, ranges and default (`DEFAULTS`). Compare always sends the values they
  show; the Arena sends neither temperature nor top_p. The tooltips are our own words: Chat AI is under the GPL
- The look follows the SAIA dashboard (`saia.gwdg.de`): its colours, shapes and model entries, written fresh as the
  variables on top of `app.css`. No code from there, no SAIA or GWDG logo, and "unofficial" stays next to the name: the
  page asks for API keys and must not pass for the official site
- This is a toy for getting a feeling for models, and no competitor of GWDG's Chat AI, which can do far more. README,
  `#about-purpose` and the footer say so and link to Chat AI (`SAIA.chat`); the footer also links to `#about-purpose`
- The models here are "internal", as GWDG calls them, in contrast to "(External)": use this word everywhere. Only About
  (`#about-key`) and README ("How it decides") explain it: open-weight models that run on GWDG's own hardware
- No advertising for SAIA. About says what somebody needs to get and use a key, and nothing that GWDG does not say itself.
  Apart from Chat AI, the footer is about this project only: name, purpose, "not a service of GWDG", licence, About, "Your
  data", imprint, source code. README and About also say that its author's employer does not endorse it, without a name
- One sheet, one axis: the panes are one sheet with a line in the middle; vote bar and result table keep to that line.
  It is the only thing that may stand out. Keep the views compact: prompt and answers belong at the top
- Four text sizes, and 600 only for headings, model names and chosen values (see the variables in `app.css`)
- The server also writes `IMPRINT` into `index.html`, as text in which only `https://` addresses become links, and the commit
  into the link to the source code, read from `.git` without the `git` program. `.containerignore` lets these few files into the
  image, so that nobody has to pass a build argument
- Two accents. Amber, the hue of "unofficial", means "press this next": strong in a main button (`.primary`), pale in a
  group of equal answers, and pale without a glow for warnings. Violet means "you are here" and "you chose this": view,
  focus, links, chosen vote. Green to red only for the load bars. Badges of models are neutral (`.badge`). A and B differ
  by letter and place, not colour
- One glow at a time, always on the next step: "Ask" while the prompt has no answers yet, then the votes, then the
  question whether to publish. Beside answers it stops after a few seconds
- The prompt and its buttons are one field (`.composer`). "Stop" appears beside "Ask", which keeps its place. "Clear" is
  there while there is text, and empties only the field: answers, vote and a running round stay
- After every vote, also a private one, the result links to the leaderboard. It is no main button: that is "New prompt"
- The limits share one frame with the API key they belong to: a row per limit with period, bar and used/limit. Header,
  tooltip and panel all count used requests, so that the bars fill up; violet, amber when little is left. What is still
  possible stands in sentences ("Enough for 194 more Arena rounds")
- System font
- SPDX headers without year. A `NEWS.md` entry for every significant change
- You may suggest commit messages, but do not commit on your own

## SAIA API, as observed in December 2026

- `demand` of a model is its load. The dashboard shows up to 1 as low, up to 3 as medium, up to 5 as high (`loadOf`)
- `GET /v1/models`: `created` is when a model was added to the list (Unix time in seconds, differs per model; the oldest
  three share one minute in March 2026). `status` is `ready` or `unavailable`. No field says that a model is or will be
  retired: it is just no longer there. The list depends on the account
- `GET /v1/models` sends no limit headers; chat responses do: `x-ratelimit-{limit,remaining,reset}-requests-{10s,hour,day}`,
  reset in seconds. Its CORS headers also name `requests-month`, `budget-hour` and `budget-day`, not sent for every key.
  The hour's reset can be almost two hours away
- Streams end with a chunk without choices that carries `usage` (`completion_tokens_details.reasoning_tokens`)
- Thinking arrives in `delta.reasoning`; `output` of a model then usually lists `thought`
- Reasoning is set with `chat_template_kwargs` (`enable_thinking`, `reasoning_effort`), for Mistral with
  `reasoning_effort`. The levels differ between models and are not in `GET /v1/models`: some models refuse unknown
  levels with error 400, others ignore them. New models get "on" and "off" until they are added to
  `REASONING` in `config/arena.js`. A new family of models belongs into `FAMILIES`, too
- CORS is open, and the limit headers are exposed to browsers

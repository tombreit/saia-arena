<!--
SPDX-FileCopyrightText: Thomas Breitner

SPDX-License-Identifier: EUPL-1.2
-->

# SAIA Arena

![Two speech bubbles that look at each other](logo-thumbnail.png)

Compare the internal models on [SAIA](https://docs.ai.gwdg.de/en/services/saia/), the AI platform of GWDG: two blind
answers, your vote, one shared leaderboard.

This is a toy project. It helps you to get a feeling for language models, above all for those at GWDG: how differently they
answer, in what tone, and what they know. And you can play with the settings that change how a model behaves.

**It does not compete with [Chat AI](https://chat-ai.academiccloud.de/chat/)**, GWDG's own service, which is far more powerful
and useful: with tools such as web search, answers from your own documents (RAG) and much more. For real work, use Chat AI, or
SAIA's API in your own programs.

- **Arena**: two random models answer the same prompt. You vote, then you see their names, tokens and times. Your vote
  stays in your browser unless you publish it.
- **Compare**: two to four models of your choice, each with its own settings (system prompt, temp, top_p,
  reasoning). Search them by name; you see how busy each one is and what it can do. The models are in the URL.
- **Inspect**: every answer comes with its request, as a `curl` command without your API key, and SAIA's raw response. In
  the Arena you see them after your vote.
- **Leaderboard**: how many of 100 votes each model would win against the others, from everyone's published votes or only from
  yours. Select a model to see how certain that is, and its results against each of the others. With your API key, it also
  shows since when SAIA has had each model, and which ones are new or no longer offered.
- **Limits**: the header always shows how many requests your API key has used this hour and today. Select it for all
  limits and their reset times. SAIA sends them with every answer.

Users bring their own SAIA API key. Best take a separate one for this app: you can create and revoke keys in the
[SAIA API keys dashboard](https://saia.gwdg.de/keys). External models are left out.

Use it at **<https://saia-arena.thms.de>**, or run your own instance.

## Run it yourself

You need [Node](https://nodejs.org) 24 or newer. There is nothing to install or build:

```bash
git clone https://github.com/tombreit/saia-arena
cd saia-arena
npm start
```

Or run it in a container, with [Podman](https://podman.io):

```bash
git clone https://github.com/tombreit/saia-arena
cd saia-arena
podman build -t saia-arena .
podman run --rm -p 127.0.0.1:8080:8080 -v saia-arena:/data saia-arena
```

Open <http://127.0.0.1:8080> and add your SAIA API key. Ctrl + C stops it.

Without other settings, your instance has its own leaderboard and contacts nobody but SAIA. "Source code" in the footer names the commit it runs.
The votes are in `data/votes.sqlite`, or in the volume `saia-arena`, and stay there when you update: `git pull`, then
start or build again.

Settings are environment variables, for example `PORT=9000 npm start`, or `-e VOTES_PER_DAY=100` for the container:

| Setting | Default | Meaning |
| --- | --- | --- |
| `PORT` | `8080` | Port of the server (in the container, change the first number of `-p` instead) |
| `HOST` | `127.0.0.1` | `0.0.0.0` lets other computers connect (container: leave out `127.0.0.1:` in `-p`) |
| `DATA_DIR` | `data` | Directory of the vote database |
| `VOTES_PER_DAY` | `300` | Votes per network address |
| `PROXY_HOPS` | `0` | Your reverse proxies in front of the server. `1` behind nginx, Caddy or Apache, or all visitors share one vote limit |
| `IMPRINT` | none | Who runs this instance. Shows the imprint and the notes for a public instance in "Your data". `\|` starts a new line, and an address with `https://` becomes a link, for example to an imprint that you already have |
| `VOTE_STORE` | none | Another server that gets the votes, see "Join the shared leaderboard" |

A mistake in a setting stops the server with a message.

If others should use your instance, put a reverse proxy with HTTPS in front of it: people enter an API key there. It needs a
host name of its own, not a path such as `/arena/`. Set `IMPRINT`, and check that the privacy notice in `site/index.html` is
true for your server.

## Join the shared leaderboard

An instance keeps its own votes. If you want those of your users to count on <https://saia-arena.thms.de> instead:

1. Your instance needs a fixed `https://` address. It may be in a closed network: the votes come from the browsers of your
   users, not from your server.
2. Open a pull request that adds this address to [`config/instances.conf`](config/instances.conf), on a line of its own, in
   alphabetical order. No other file needs to change.
3. Once it is merged and online, start your instance with `VOTE_STORE=https://saia-arena.thms.de`.

Your page then sends published votes there, and its leaderboard shows the votes of all instances. Your users are still asked
before a vote is published, and the question and "Your data" name the server that gets it. That server sees the IP
addresses of those who publish a vote or open the leaderboard, and stores with each vote which instance it came from. The votes
your instance has already collected stay where they are.

If a listed instance sends nonsense, its line and its votes are removed.

## How it fits together

```txt
Browser ── API key, prompts ──> SAIA API
   └── votes you publish ─────> server/server.js (vote store, SQLite), or the one in VOTE_STORE
```

`site/` holds the page: `index.html`, `app.css`, and `app.js`, which starts it. No framework, no build step, nothing
minified. `js/` holds one module per topic:

- `saia.js` asks SAIA, `answer.js` notices answers that do not end or name their model, `limits.js` keeps the request limits,
  `rating.js` turns votes into win shares, `votes.js` keeps and publishes votes, `markdown.js` shows answers safely,
  `format.js` writes numbers
- `arena.js`, `compare.js` and `leaderboard.js` are the views. Arena and Compare share `bench.js` (the prompt and its panes),
  `pane.js` (one answer) and `model-chooser.js`. `header.js` is API key and limits, `session.js` the connection to SAIA,
  `dom.js` a few helpers

`vendor/` holds the two libraries that turn Markdown answers into safe HTML. The site uses current browser features
(`<dialog>`, popovers, CSS nesting) and does not support old browsers.

What may change without the code changing has its own place:

- `config/arena.js`: SAIA's addresses, what is known about its models, and the rules of the Arena, for example how many votes a
  model needs for a rank. The page and the server both load it, and the server writes its values into `index.html`
- `config/instances.conf`: the instances that may send their votes here
- `package.json`: the addresses of this project
- Environment variables: what differs between instances, see "Run it yourself"

`server/server.js` serves the site and keeps the votes: one Node file without dependencies. The browser talks to SAIA
directly, so API keys and prompts never pass through it. Once loaded, the page contacts this server in two cases only: you
publish a vote (`POST /api/votes`), or you open the leaderboard (`GET /api/results`, which sends nothing about you).

```bash
npm run dev    # like npm start, restarts when server.js changes
npm test
```

If you want to change something, see [CONTRIBUTING.md](CONTRIBUTING.md).

## The way of the API key

A visitor's key never reaches the server. In the browser, three files in `site/js/` handle it, and no other:

1. `header.js` takes it from the key dialog and hands it over once. The form cannot send anything by itself
   (`method="dialog"`), even if a script does not load.
2. `session.js` keeps it: in the private field `#apiKey`, which no other file can read, and in the browser's storage, in one
   place. "Forget API key" removes both, also in other tabs, and stops a check that is still running.
3. `saia.js` sends it: only `request()` does, as the `Authorization` header, only to `SAIA.api` in `config/arena.js`, and it
   refuses redirects.

`tests/key.test.js` checks all three steps, and fails if another file mentions the key. The Content-Security-Policy in
`server/server.js` lets the page run no scripts from elsewhere, and connect only to SAIA, this server and `VOTE_STORE`.

Whoever runs an instance could change its page. So visitors have to trust them, as with any website.

## Data

- The API key is sent to SAIA only. The browser stores it in `sessionStorage` (this tab), or in `localStorage` (this
  device) if the user ticks "Remember on this device". Not in a cookie, not encrypted.
- Votes stay in the browser (`localStorage`). After each vote the Arena asks whether to publish it, before it shows the
  names: nobody can publish only the votes they like. The answer can be remembered and changed at any time.
- For a published vote, the vote store receives round id, both models and result, and adds the time and, for a vote from
  another instance, the address of that instance. The Arena shows the exact message. No prompts, answers, API keys or addresses. If publishing fails, nothing is sent again on its own.
- To limit requests and votes, the server keeps addresses in memory only: for a minute after a request, for up to a day after
  a vote. A web server in front of it usually logs addresses, too.

## Who can vote

- **Other websites cannot.** Browsers say which page a request comes from, and the server only accepts its own page and the
  instances in `config/instances.conf`.
- **Scripts can.** The page is public, so a script can do everything the page does, and claim to come from any page. The network
  address is real, but it is the voter's computer and says nothing about the page.
- **So the server limits what a flood achieves**: 300 votes per network address and day, 3,000 votes per day in total, one vote
  per round, and 3,000 requests of any kind per address and minute. With IPv6, a home network (/56) counts as one address.
  Votes above a limit stay in the browser and only count under "My votes".
- **The server does not know which models exist.** It has no API key and never asks SAIA, so a script can also vote for
  models that it made up. The leaderboard shows the 100 models with the most votes, so that made-up ones cannot slow it down.
- **The database stops growing at 100 MB**, more than 600,000 votes. After that, new votes stay in the browsers until you delete
  some here.

So a determined person can still skew the ranking. After a flood, find the time, delete the votes of that time, and restart the
server, which also forgets the limits:

```bash
node server/sql.js "SELECT date(created_at) AS day, count(*) AS votes FROM votes GROUP BY day ORDER BY day DESC LIMIT 14"
node server/sql.js "DELETE FROM votes WHERE created_at BETWEEN '2026-12-24T13:00' AND '2026-12-24T15:30'"
```

To remove made-up models, choose them from a list:

```bash
read -rs SAIA_API_KEY && export SAIA_API_KEY         # paste your key: like this, it is not in the shell history
node server/clean-up.js                               # the votes in data/
node server/clean-up.js podman exec your-container    # the votes in a container
```

It runs on your computer, asks SAIA with your key, and shows the models that have votes but are not on SAIA's list. Retired
models are among them, and their votes should stay: the dates help to tell them apart. No restart is needed.

To look at votes, or to remove those of an instance:

```bash
node server/sql.js "SELECT * FROM votes ORDER BY created_at DESC LIMIT 20"
node server/sql.js "DELETE FROM votes WHERE instance = 'https://arena.example.edu'"
```

## How it decides

- **Internal**: GWDG's word for open-weight models that run on its own hardware. External models run at commercial
  providers. SAIA has no field for this. Its documentation says external models carry "(External)" in their name; that is
  the rule, plus a list of commercial id prefixes as a safety net (`COMMERCIAL` in `config/arena.js`).
- **New, no longer offered**: SAIA says when it added a model (`created`), and that counts as new for 60 days. A retired model
  is missing from its list; one that is only `unavailable` is still offered (`standing` in `site/js/saia.js`). The list may differ
  between API keys, and without a key the page does not know it. Votes for retired models still count.
- **Win share**: Bradley–Terry, the model that Arena (formerly LMSYS) uses, too (`rate` in `site/js/rating.js`). Instead of points
  on the Elo scale, the leaderboard shows the expected share of votes won against all other models. A model gets a rank
  after 10 votes. Close neighbours may be equally good; the 95 % interval of each model shows how certain its win share is.
- **Settings**: in the Arena, all models answer with their defaults, so that votes compare models and not settings. The
  system prompt is the one of GWDG's Chat AI, "You are a helpful assistant." Compare starts with it, too, and with Chat
  AI's temp and top_p of 0.5 each. It always sends both, because SAIA does not document what it uses without them.
- **Cut off**: answers that do not come to an end (`runaway` in `site/js/answer.js`), because they repeat the same passage for 5,000
  characters, mix many scripts within words, or are longer than 40,000 characters (100,000 for the thinking). The page then
  ends the request. In the Arena one can still vote: a model that does not find an end may lose.
- **Not counted**: rounds in which a model failed, and rounds in which an answer introduces itself ("I am Qwen").

## Deploy with depp

One option if you have a server of your own; "Run it yourself" is enough, too. [depp](https://github.com/tombreit/depp)
builds the image on your computer, sends it to the server and starts it there with rootless Podman, behind Apache with HTTPS.
<https://saia-arena.thms.de> runs this way.

Your settings belong in `depp/`, which git ignores. depp's README describes the files; this app needs:

- `depp.toml`: `listen_port = 8080`, and `health_path = "/healthz"` under `[deploy]`
- `kube.yaml`: a volume at `/data` for the votes, and `PROXY_HOPS` set to `1`, because Apache is in front
- `.env`: `IMPRINT`

The commands under "Who can vote" work through depp, too:

```bash
depp backup                              # copies the votes to depp/backups/
node server/clean-up.js depp exec --     # made-up models: your key stays on your computer
depp exec -- node server/sql.js "SELECT * FROM votes ORDER BY created_at DESC LIMIT 20"
depp restart                             # forgets the limits, after a flood
```

## Licence

EUPL-1.2. Included third-party work: [marked](https://marked.js.org) (MIT) and
[DOMPurify](https://github.com/cure53/DOMPurify) (Apache-2.0 or MPL-2.0).

An independent project, not a service of GWDG and not endorsed by its author's employer.

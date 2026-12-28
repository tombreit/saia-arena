<!--
SPDX-FileCopyrightText: Thomas Breitner

SPDX-License-Identifier: EUPL-1.2
-->

# Contributing

Bug reports, ideas and pull requests are welcome. If you only want the votes of your own instance to count, see
[Join the shared leaderboard](README.md#join-the-shared-leaderboard).

**Never put an API key into an issue, a commit or a screenshot.** If it happened, revoke the key in the
[SAIA API keys dashboard](https://saia.gwdg.de/keys): deleting the text is not enough.

## Report a bug, suggest something

Open an [issue](https://github.com/tombreit/saia-arena/issues). For a bug, say what you did, what happened, and in which
browser. If it is about an answer, "Inspect" shows the request and SAIA's response. Your API key is not in there, but your
prompt is.

Please open an issue before a larger change, too, so that you do not work for nothing. Small fixes need none.

## Set up

You need [Node](https://nodejs.org) 24 or newer. There is nothing to install or build:

```bash
git clone https://github.com/tombreit/saia-arena
cd saia-arena
npm run dev    # http://127.0.0.1:8080, restarts when the server changes
npm test       # needs no network and no API key
```

Only asking models needs a SAIA API key. How the parts fit together is in the [README](README.md#how-it-fits-together).

## Checks before each commit

[pre-commit](https://pre-commit.com) formats the code, looks for mistakes and runs the tests. Set it up once:

```bash
pipx install pre-commit    # or: uv tool install pre-commit
pre-commit install
```

[prek](https://github.com/j178/prek) reads the same file and works as well. The only tool it downloads is
[Biome](https://biomejs.dev), about 80 MB, into a cache outside of the project. The checks are:

- Biome formats JavaScript and CSS, and finds unknown and unused names and unknown CSS properties
- nothing looks like an API key
- each file names its licence
- no white space at the end of a line
- `npm test`

If Biome has changed a file, the commit stops: look at the change, `git add` the file and commit again.

`pre-commit run --all-files` checks all files, not only what you changed. GitHub does the same for each pull request. If
the pattern for API keys is wrong about a line, correct it in [.pre-commit-config.yaml](.pre-commit-config.yaml).

## What matters here

[AGENTS.md](AGENTS.md) has all rules of this project. Coding agents read it, but it is for people, too. The most important ones:

- No dependencies, no framework, no build step, no TypeScript. Current browsers only
- API key, prompts and answers go to SAIA and to nobody else. What the page says about this has to stay true
- Before the vote, nothing in the Arena may give a model away
- Simple code wins over polishing
- What works without a page gets a test in `tests/`. Look at visible changes in more than one browser, on a narrow screen,
  and in light and dark
- A line in [NEWS.md](NEWS.md) for every significant change
- New files start with the same licence header as the others, with your name and without a year.

## Pull requests

- One topic per pull request, against `main`
- The first line of a commit message says what the commit does: "Remove dead code", not "Removed" or "fix: dead code"
- Say how you checked it. A picture helps if something looks different

Your contribution is published under the licence of the project, the [EUPL-1.2](LICENSE).

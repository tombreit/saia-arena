<!--
SPDX-FileCopyrightText: Thomas Breitner

SPDX-License-Identifier: EUPL-1.2
-->

# News

## Small improvements, December 2026

- Arena: after each vote, a link leads to the leaderboard
- Arena and Compare: "Clear" empties the prompt field
- About, footer and README say what this project is for: a toy to get a feeling for language models, no competitor of GWDG's
  [Chat AI](https://chat-ai.academiccloud.de/chat/), which can do far more
- The open-weight models are now called "internal" models, as GWDG calls them

## First public version, December 2026

- Arena: two random open-weight models answer the same prompt. You vote, then you see their names, tokens and times
- Compare: two to four models of your choice, each with its own system prompt, temp, top_p and reasoning
- Leaderboard: how many of 100 votes each model would win, from everyone's published votes or only from yours. With an API key,
  it also shows which models are new or no longer offered
- Inspect: the request of every answer as a `curl` command without the API key, and SAIA's raw response
- Limits: how many requests your API key has used, and when the limits reset
- Your API key goes to SAIA only. Votes stay in your browser unless you publish them, and never contain prompts or answers
- Your own instance with Node or Podman, with its own leaderboard or as part of the shared one

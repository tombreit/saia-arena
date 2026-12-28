# SPDX-FileCopyrightText: Thomas Breitner
#
# SPDX-License-Identifier: EUPL-1.2

# SAIA Arena: page and votes.
# Nothing to install or compile: Node brings the web server and SQLite.
FROM docker.io/library/node:24-trixie-slim

# A new volume takes over the owner of the directory it is mounted on.
RUN mkdir /data && chown node:node /data

WORKDIR /app
# Only what .containerignore lets through.
COPY . .

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080 \
    DATA_DIR=/data

LABEL org.opencontainers.image.title="SAIA Arena" \
      org.opencontainers.image.licenses="EUPL-1.2"

USER node
EXPOSE 8080
CMD ["node", "server/server.js"]

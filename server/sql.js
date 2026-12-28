// SPDX-FileCopyrightText: Thomas Breitner
//
// SPDX-License-Identifier: EUPL-1.2

// Looks into the vote database, or cleans it up. Values for a ? in the query come after it:
//   node server/sql.js "SELECT * FROM votes ORDER BY created_at DESC LIMIT 20"
//   node server/sql.js "DELETE FROM votes WHERE instance = ?" https://arena.example.edu
// Prints a table in a terminal, and JSON for a program such as clean-up.js.

import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const [query, ...values] = process.argv.slice(2);
if (!query) {
  console.error('Usage: node server/sql.js "SELECT count(*) FROM votes"');
  process.exit(2);
}
const db = new DatabaseSync(join(process.env.DATA_DIR ?? "data", "votes.sqlite"));
db.exec("PRAGMA busy_timeout = 5000");
const statement = db.prepare(query);
if (!statement.columns().length) console.log(`${statement.run(...values).changes} rows changed`);
else if (process.stdout.isTTY) console.table(statement.all(...values).map((row) => ({ ...row })));
else console.log(JSON.stringify(statement.all(...values)));
db.close();

import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { GitHubIssue } from "./github.js";
import { legacyInventory } from "./legacy-state.js";
import { Outbox } from "./outbox.js";
import { pilotConfig } from "./pilot-config.js";

const [database, issueNumber, mode, ...extra] = process.argv.slice(2);
const number = Number(issueNumber);
if (!database || !/^[1-9]\d*$/.test(issueNumber ?? "") || !Number.isSafeInteger(number) ||
    (mode !== undefined && mode !== "--enqueue") || extra.length) {
  throw new Error("Usage: node dist/legacy-start.js <legacy workflow.sqlite> <Issue number> [--enqueue]");
}

const row = legacyInventory(database).find(item => item.issueNumber === number);
if (row?.cutoverAction !== "check-github-before-start") {
  throw new Error(`Issue requires reconciliation: ${row?.cutoverAction ?? "missing legacy record"}`);
}

const config = await pilotConfig();
if (!config.profiles.has(number)) throw new Error("Issue has no TypeScript execution profile");
const issue = { repository: config.github.repository, number };
const path = config.github.issuePath(issue);
const current = await config.github.repo<GitHubIssue>(path);
if (current.state !== "open" || current.pull_request) throw new Error("Issue is not open");
for await (const comment of config.github.comments(issue)) {
  if (comment.user?.type === "Bot" || /<!--\s*loom[-:]/i.test(comment.body)) {
    throw new Error("Issue has automation comments and requires reconciliation");
  }
}
type TimelineEvent = { event: string; source?: { issue?: { pull_request?: unknown } } };
for await (const event of config.github.pages<TimelineEvent>(`${path}/timeline`)) {
  if (event.event === "cross-referenced" && event.source?.issue?.pull_request) {
    throw new Error("Issue has a related pull request and requires reconciliation");
  }
}

if (mode === "--enqueue") {
  await mkdir(config.data, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(config.data, "pilot.sqlite"));
  try {
    db.exec("PRAGMA busy_timeout=5000");
    new Outbox(db).enqueue({ kind: "start", issue, delivery: `legacy-start:${issue.repository.toLowerCase()}:${number}` });
    console.log("TypeScript start recorded in outbox", issue.repository, number);
  } finally {
    db.close();
  }
} else {
  console.log("Issue eligible for TypeScript start", issue.repository, number);
}

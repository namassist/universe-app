#!/usr/bin/env bun
// commit-msg hook (see .husky/commit-msg). Git passes the path of the message
// file; a message that carries a Co-Authored-By or Claude-Session trailer is
// refused. The owner's rule is no such trailers, while the agent harness tells
// agents to add them, so the rule lives here instead of in every prompt.
import { readFileSync } from "node:fs";

const FORBIDDEN = /^\s*(Co-Authored-By|Claude-Session)\s*:/i;

const file = process.argv[2];
if (!file) {
  console.error("usage: check-commit-msg.ts <commit-message-file>");
  process.exit(2);
}

const offending = readFileSync(file, "utf8")
  .split(/\r?\n/)
  // Git's own comment lines (editor template) are stripped before the commit.
  .filter((line) => !line.startsWith("#"))
  .filter((line) => FORBIDDEN.test(line));

if (offending.length > 0) {
  console.error(
    [
      "Commit refused: the message carries a forbidden trailer.",
      ...offending.map((line) => `  ${line.trim()}`),
      "",
      "Commits in this repo carry no Co-Authored-By and no Claude-Session",
      "trailer (docs/workflow.md, step 7). Remove the line and commit again.",
    ].join("\n")
  );
  process.exit(1);
}

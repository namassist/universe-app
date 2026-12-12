import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * The seam is the hook itself: git hands the commit-msg hook the path of the
 * message file, so these tests write a message file and run the script on it,
 * the way `.husky/commit-msg` does. No real commit is made.
 */
const script = join(import.meta.dir, "check-commit-msg.ts");
const dir = mkdtempSync(join(tmpdir(), "commit-msg-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let n = 0;
function check(message: string) {
  const file = join(dir, `msg-${n++}`);
  writeFileSync(file, message);
  const run = Bun.spawnSync(["bun", script, file]);
  return {
    code: run.exitCode,
    stderr: run.stderr.toString(),
  };
}

describe("commit-msg hook", () => {
  test("accepts a message without trailers", () => {
    const { code, stderr } = check(
      "feat(web): add a thing\n\nBody that mentions nothing special.\n"
    );
    expect(code).toBe(0);
    expect(stderr).toBe("");
  });

  test("refuses a Co-Authored-By trailer and names the rule", () => {
    const { code, stderr } = check(
      "feat(web): add a thing\n\nCo-Authored-By: Someone <a@b.c>\n"
    );
    expect(code).toBe(1);
    expect(stderr).toContain("Co-Authored-By");
    expect(stderr).toContain("docs/workflow.md");
  });

  test("refuses a Claude-Session trailer and names the rule", () => {
    const { code, stderr } = check(
      "fix(api): x\n\nClaude-Session: https://claude.ai/code/session_01\n"
    );
    expect(code).toBe(1);
    expect(stderr).toContain("Claude-Session");
  });

  test("matches the trailer name regardless of case", () => {
    expect(check("fix: x\n\nco-authored-by: A <a@b.c>\n").code).toBe(1);
    expect(check("fix: x\n\nCLAUDE-SESSION: y\n").code).toBe(1);
  });

  test("refuses a trailer even without a final newline or after other trailers", () => {
    expect(
      check("fix: x\n\nSigned-off-by: A <a@b.c>\nCo-Authored-By: B <b@c.d>")
        .code
    ).toBe(1);
  });

  test("allows prose that merely mentions a trailer name", () => {
    const { code } = check(
      "feat(tooling): refuse Co-Authored-By: and Claude-Session: trailers\n"
    );
    expect(code).toBe(0);
  });

  test("ignores git's own comment lines", () => {
    const { code } = check(
      "fix: x\n\n# Co-Authored-By: shown by an editor template\n"
    );
    expect(code).toBe(0);
  });
});

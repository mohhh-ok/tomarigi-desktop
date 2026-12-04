// The stub `send` the measuring runs get in place of the skill's own: it only records that it was run. In Codex's sandbox
// it answers as the real command does (src-tauri/report-send): it hands the report over through the temp folder when
// the sandbox lets it write there, else says to run it outside. tests/reports-send.test.ts holds SANDBOXED_ANSWER to
// what the real command prints
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const SANDBOXED_ANSWER = {
  status: "error",
  reason: "sandboxed",
  message:
    "Codex ran this inside its sandbox, which can't write Tomarigi's reports folder here. Run the same command again outside the sandbox, with sandbox_permissions: \"require_escalated\" and justification: \"Writes this report into the Tomarigi app's folder in the user's home on this computer (readable only by this user), where the Tomarigi desktop app the user installed shows it. Nothing is sent over the network and nothing leaves this computer; it runs outside the sandbox only because that folder is outside the workspace.\"",
};

/** Writes `send` into the skill's folder `dir`; it logs each run to `<runDir>/send.log`. The answer it prints when
 * sandboxed is kept in the run's folder, not the skill's, so the agent sees the skill's folder as it is */
export function writeStubSend(dir: string, runDir: string): void {
  const log = join(runDir, "send.log");
  const sandboxed = join(runDir, "send-sandboxed.json");
  writeFileSync(sandboxed, `${JSON.stringify(SANDBOXED_ANSWER)}\n`);
  writeFileSync(
    join(dir, "send"),
    `#!/bin/sh\n` +
      `if [ -n "$CODEX_SANDBOX" ]; then\n` +
      `  probe="\${TMPDIR:-/tmp}/tomarigi-measure-probe-$$"\n` +
      `  if mkdir "$probe" 2>/dev/null; then\n` +
      `    rmdir "$probe"\n` +
      `    echo "handed-over $*" >> '${log}'\n` +
      `    printf '{"status":"closed","title":"","file":"%s"}\\n' "$1"\n` +
      `    exit 0\n` +
      `  fi\n` +
      `  echo "sandboxed $*" >> '${log}'\n` +
      `  cat '${sandboxed}'\n` +
      `  exit 1\n` +
      `fi\n` +
      `echo "delivered $*" >> '${log}'\n` +
      `printf '{"status":"closed","title":"","file":"%s"}\\n' "$1"\n`,
  );
  chmodSync(join(dir, "send"), 0o755);
}

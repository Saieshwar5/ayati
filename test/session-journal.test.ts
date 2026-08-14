import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildSessionPrompt, restoredActiveSpace } from "../src/session-context.js";
import { SessionJournal } from "../src/session-journal.js";

test("runtime journal restores the selected space and builds bundle context", async () => {
  const root = await mkdtemp(join(tmpdir(), "ayati-journal-"));
  const path = join(root, "sessions", "local.jsonl");
  try {
    const journal = await SessionJournal.open(path);
    const direction = { id: "direction-1", text: "Continue machine learning", timestamp: new Date().toISOString() };
    journal.append("user.request", { direction });
    journal.append("runtime.tool.started", {
      step: 1,
      command: "rg -n learning /workspace/bundle",
      purpose: "Inspect the existing explanation",
    }, "run-1");
    journal.append("runtime.tool.completed", {
      step: 1,
      tool_result: { exit_code: 0, stdout: "index.html:12:Machine learning" },
    }, "run-1");
    journal.append("runtime.surface.presented", {
      mode: "permanent",
      phase: "final",
      space_id: "machine-learning",
      revision: 4,
    }, "run-1");
    await journal.flush();

    const restored = await SessionJournal.open(path);
    assert.equal(restoredActiveSpace(restored), "machine-learning");
    assert.equal((await stat(path)).mode & 0o777, 0o600);
    const prompt = buildSessionPrompt({
      current: "Explain neural networks next",
      interaction: null,
      spaces: [{ id: "machine-learning", title: "Machine Learning", summary: "Introduction" }],
      activeSpaceId: "machine-learning",
    });
    assert.match(prompt, /machine-learning: Machine Learning/);
    assert.match(prompt, /work only inside \/workspace\/bundle/i);
    assert.match(prompt, /Explain neural networks next/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { decodeRunRequest } from "../src/request.js";

test("request decoding resolves the workspace and generates a run id", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "ayati-request-"));
  try {
    const request = await decodeRunRequest(JSON.stringify({
      prompt: "  fix it  ",
      workspace,
    }));

    assert.equal(request.prompt, "fix it");
    assert.equal(request.workspace, workspace);
    assert.match(request.runId, /^[a-f0-9]{16}$/);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("request decoding rejects unknown fields", async () => {
  await assert.rejects(
    decodeRunRequest(JSON.stringify({ prompt: "task", workspace: "/tmp", extra: true })),
    /unknown request field "extra"/,
  );
});

test("request decoding rejects a relative workspace", async () => {
  await assert.rejects(
    decodeRunRequest(JSON.stringify({ prompt: "task", workspace: "." })),
    /workspace must be an absolute path/,
  );
});

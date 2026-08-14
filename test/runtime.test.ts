import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runAgent } from "../src/harness/loop.js";
import type { EventSink, EventType } from "../src/events.js";
import { FireworksClient } from "../src/provider/fireworks.js";
import { BubblewrapShell, SandboxUnavailableError } from "../src/sandbox.js";
import type { RuntimeLimits } from "../src/types.js";

class MemoryEvents implements EventSink {
  readonly types: EventType[] = [];

  emit(type: EventType): void {
    this.types.push(type);
  }
}

const limits: RuntimeLimits = {
  maxSteps: 3,
  runTimeoutMs: 5_000,
  modelTimeoutMs: 1_000,
  shellTimeoutMs: 1_000,
  maxToolOutputBytes: 4_096,
};

test("one-shot runtime changes a real workspace through Bubblewrap", async (context) => {
  const workspace = await mkdtemp(join(tmpdir(), "ayati-runtime-"));
  const shell = new BubblewrapShell(workspace, {
    bwrapPath: "/usr/bin/bwrap",
    shellPath: "/bin/bash",
    timeoutMs: limits.shellTimeoutMs,
    maxOutputBytes: limits.maxToolOutputBytes,
  });
  try {
    try {
      await shell.preflight(new AbortController().signal);
    } catch (error) {
      if (error instanceof SandboxUnavailableError) {
        context.skip(`host cannot create the required namespaces: ${error.message}`);
        return;
      }
      throw error;
    }

    const requests: Record<string, unknown>[] = [];
    const responses = [
      {
        choices: [{
          message: {
            role: "assistant",
            content: null,
            tool_calls: [{
              id: "call-1",
              type: "function",
              function: {
                name: "shell",
                arguments: "{\"command\":\"printf changed > result.txt\",\"purpose\":\"Create the result\"}",
              },
            }],
          },
          finish_reason: "tool_calls",
        }],
      },
      {
        choices: [{
          message: { role: "assistant", content: "Created result.txt." },
          finish_reason: "stop",
        }],
      },
    ];
    const mockFetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      requests.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response(JSON.stringify(responses.shift()), { status: 200 });
    }) as typeof fetch;
    const model = new FireworksClient({
      apiKey: "test-secret",
      model: "test-model",
      fetch: mockFetch,
    });
    const events = new MemoryEvents();

    const outcome = await runAgent({
      request: { runId: "integration", prompt: "create result", workspace },
      modelName: "test-model",
      model,
      shell,
      events,
      limits,
      signal: new AbortController().signal,
    });

    assert.equal(outcome.status, "completed");
    assert.equal(await readFile(join(workspace, "result.txt"), "utf8"), "changed");
    assert.equal(requests.length, 2);
    assert.match(JSON.stringify(requests[1]), /"role":"tool"/);
    assert.deepEqual(events.types, [
      "run.started", "tool.started", "tool.completed", "run.completed",
    ]);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

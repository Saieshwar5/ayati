import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FireworksClient } from "../src/provider/fireworks.js";
import { BubblewrapShell, SandboxUnavailableError } from "../src/sandbox.js";
import { LocalSession } from "../src/session.js";
import type { ServerMessage } from "../src/web-protocol.js";

test("clicked surface context drives a persistent Bubblewrap UI edit", async (context) => {
  const workspace = await mkdtemp(join(tmpdir(), "ayati-mvp-"));
  const appPath = join(workspace, "index.html");
  await writeFile(appPath, "<main>Earth</main>\n", "utf8");
  const shell = new BubblewrapShell(workspace, {
    bwrapPath: "/usr/bin/bwrap",
    shellPath: "/bin/bash",
    timeoutMs: 1_000,
    maxOutputBytes: 4_096,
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

    let providerCall = 0;
    const mockFetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as { messages: Array<{ content?: string }> };
      if (providerCall++ === 0) {
        assert.match(JSON.stringify(request.messages), /planet-earth/);
        assert.match(JSON.stringify(request.messages), /Earth/);
        return jsonResponse({
          choices: [{
            message: {
              role: "assistant",
              content: null,
              tool_calls: [{
                id: "call-1",
                type: "function",
                function: {
                  name: "shell",
                  arguments: JSON.stringify({
                    command: "printf \"<main>Earth is our home world.</main>\\n\" > index.html",
                    purpose: "Expand the selected planet",
                  }),
                },
              }],
            },
            finish_reason: "tool_calls",
          }],
        });
      }
      return jsonResponse({
        choices: [{
          message: { role: "assistant", content: "Added more information about Earth." },
          finish_reason: "stop",
        }],
      });
    }) as typeof fetch;

    const session = new LocalSession({
      modelName: "test-model",
      model: new FireworksClient({ apiKey: "test-secret", model: "test-model", fetch: mockFetch }),
      shell,
      workspace,
      limits: {
        maxSteps: 3,
        runTimeoutMs: 5_000,
        modelTimeoutMs: 1_000,
        shellTimeoutMs: 1_000,
        maxToolOutputBytes: 4_096,
      },
      initialSurface: {
        status: "validated",
        mode: "permanent",
        phase: "final",
        revision: 1,
        url: "http://127.0.0.1:5173/__ayati/spaces/home/1/index.html",
        reused: false,
        spaceId: "home",
      },
    });
    const events: ServerMessage[] = [];
    session.subscribe((message) => events.push(message));
    await session.handle({
      type: "surface.interaction",
      surfaceId: "main",
      revision: 1,
      action: "click",
      target: { id: "planet-earth", component: "PlanetCard", data: { planet: "Earth" } },
    }, (message) => events.push(message));
    await session.handle({ type: "chat.send", text: "Tell me more about this one." }, (message) => events.push(message));

    assert.match(await readFile(appPath, "utf8"), /Earth is our home world/);
    assert(events.some((message) => (
      message.type === "direction.added"
      && message.direction.text === "Tell me more about this one."
    )));
    const snapshot = session.snapshot();
    assert.equal(snapshot.type, "session.ready");
    if (snapshot.type === "session.ready") {
      assert.equal(snapshot.lastInteraction, null);
      assert.deepEqual(snapshot.directions.map((direction) => direction.text), [
        "Tell me more about this one.",
      ]);
    }
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

function jsonResponse(value: unknown): Response {
  return new Response(JSON.stringify(value), { status: 200 });
}

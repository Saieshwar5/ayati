import assert from "node:assert/strict";
import test from "node:test";
import WebSocket from "ws";
import { LocalSession } from "../src/session.js";
import { startWebServer } from "../src/web-server.js";
import {
  emptyUsage,
  type ModelClient,
  type ModelDecision,
  type ShellRunner,
} from "../src/types.js";
import type { ServerMessage } from "../src/web-protocol.js";
import type { SurfaceController } from "../src/surface-workspace.js";
import type { SurfaceCheckpoint } from "../src/types.js";

const checkpoint = {
  status: "validated",
  mode: "permanent",
  spaceId: "home",
  phase: "final",
  revision: 2,
  url: "http://127.0.0.1:5173/__ayati/spaces/home/2/index.html",
  reused: false,
} as const;

const surfaceWorkspace: SurfaceController = {
  beginRun: async () => {},
  catalog: async () => [{ id: "home", title: "Home", summary: "" }],
  listSpaces: async () => [{ id: "home", title: "Home", summary: "" }],
  createSpace: async () => { throw new Error("not used"); },
  selectSpace: async () => { throw new Error("not used"); },
  commit: async (_value: Extract<SurfaceCheckpoint, { status: "validated" }>) => {},
};

test("web server requires both the launch token and host origin", async () => {
  const server = await startWebServer({ session: createSession(), token: "launch-token", port: 0 });
  try {
    await assert.rejects(openSocket(server.port, "wrong-token", "http://127.0.0.1:3000"), /401/);
    await assert.rejects(openSocket(server.port, "launch-token", "http://evil.test"), /401/);
    const localhost = await openSocket(server.port, "launch-token", "http://localhost:3000");
    localhost.terminate();
  } finally {
    await server.close();
  }
});

test("web server carries a user direction and surface runtime response", async () => {
  const server = await startWebServer({ session: createSession(), token: "launch-token", port: 0 });
  let socket: WebSocket | undefined;
  try {
    socket = await openSocket(server.port, "launch-token", "http://127.0.0.1:3000");
    const received: ServerMessage[] = [];
    socket.on("message", (data) => received.push(JSON.parse(data.toString()) as ServerMessage));
    socket.send(JSON.stringify({ type: "chat.send", text: "hello" }));
    await waitUntil(() => received.some((message) => message.type === "agent.status" && message.status === "idle"));

    assert(received.some((message) => (
      message.type === "direction.added" && message.direction.text === "hello"
    )));
    assert(received.some((message) => message.type === "runtime.event" && message.eventType === "run.completed"));
  } finally {
    socket?.terminate();
    await server.close();
  }
});

function createSession(): LocalSession {
  const model: ModelClient = {
    complete: async (): Promise<ModelDecision> => {
      const toolCall = {
        id: "surface-call",
        type: "function" as const,
        function: { name: "shell", arguments: JSON.stringify({ command: "true", purpose: "Present the surface" }) },
      };
      return {
        message: { role: "assistant", content: null, tool_calls: [toolCall] },
        text: "",
        toolCall: { id: toolCall.id, name: "shell", command: "true", purpose: "Present the surface" },
        stopReason: "tool_calls",
        requestId: "request",
        usage: emptyUsage(),
      };
    },
  };
  const shell: ShellRunner = {
    run: async () => ({
      stdout: "",
      stderr: "",
      exitCode: 0,
      durationMs: 1,
      timedOut: false,
      stdoutTruncated: false,
      stderrTruncated: false,
      stdoutBytes: 0,
      stderrBytes: 0,
      surfaceCheckpoint: checkpoint,
    }),
  };
  return new LocalSession({
    modelName: "test-model",
    model,
    shell,
    workspace: "/workspace",
    limits: {
      maxSteps: 2,
      runTimeoutMs: 1_000,
      modelTimeoutMs: 500,
      shellTimeoutMs: 500,
      maxToolOutputBytes: 1_024,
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
    surfaceWorkspace,
    spaces: [{ id: "home", title: "Home", summary: "" }],
  });
}

function openSocket(port: number, token: string, origin: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${token}`, { origin });
    socket.once("open", () => resolve(socket));
    socket.once("unexpected-response", (_request, response) => {
      socket.terminate();
      reject(new Error(`WebSocket returned ${response.statusCode}`));
    });
    socket.once("error", reject);
  });
}

async function waitUntil(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (!condition()) {
    if (Date.now() >= deadline) throw new Error("timed out waiting for WebSocket message");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

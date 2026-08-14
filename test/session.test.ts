import assert from "node:assert/strict";
import test from "node:test";
import { LocalSession } from "../src/session.js";
import {
  emptyUsage,
  type ChatMessage,
  type ModelClient,
  type ModelDecision,
  type ShellResult,
  type ShellRunner,
  type ValidatedPermanentSurface,
} from "../src/types.js";
import type { ServerMessage } from "../src/web-protocol.js";
import type { SurfaceController } from "../src/surface-workspace.js";

const workingCheckpoint = {
  status: "validated",
  mode: "permanent",
  spaceId: "home",
  phase: "working",
  revision: 2,
  url: "http://127.0.0.1:5173/__ayati/spaces/home/2/index.html",
  reused: false,
} as const;

const finalCheckpoint = {
  status: "validated",
  mode: "permanent",
  spaceId: "home",
  phase: "final",
  revision: 3,
  url: "http://127.0.0.1:5173/__ayati/spaces/home/3/index.html",
  reused: false,
} as const;

class FakeSurfaceController implements SurfaceController {
  readonly committed: ValidatedPermanentSurface[] = [];
  readonly spaces = [{ id: "home", title: "Home", summary: "" }];

  async beginRun(): Promise<void> {}
  async catalog() { return this.spaces; }
  async listSpaces() { return this.spaces; }
  async createSpace() {
    const id = "untitled-space";
    const space = { id, title: "Untitled space", summary: "" };
    this.spaces.push(space);
    return {
      presentation: permanentPresentation(id, 10, false),
      spaces: this.spaces,
    };
  }
  async selectSpace(spaceId: string) {
    return {
      presentation: permanentPresentation(spaceId, 11, true),
      spaces: this.spaces,
    };
  }
  async commit(checkpoint: ValidatedPermanentSurface): Promise<void> {
    this.committed.push(checkpoint);
  }
}

function permanentPresentation(spaceId: string, revision: number, reused: boolean): ValidatedPermanentSurface {
  return {
    status: "validated",
    mode: "permanent",
    phase: "final",
    revision,
    url: `http://127.0.0.1:5173/__ayati/spaces/${spaceId}/${revision}/index.html`,
    reused,
    spaceId,
  };
}

class RecordingModel implements ModelClient {
  readonly calls: ChatMessage[][] = [];

  async complete(messages: readonly ChatMessage[]): Promise<ModelDecision> {
    this.calls.push(structuredClone([...messages]));
    if (this.calls.length === 1) {
      const toolCall = {
        id: "surface-call",
        type: "function" as const,
        function: { name: "shell", arguments: JSON.stringify({ command: "true", purpose: "Check the surface" }) },
      };
      return {
        message: { role: "assistant", content: null, tool_calls: [toolCall] },
        text: "",
        toolCall: { id: toolCall.id, name: "shell", command: "true", purpose: "Check the surface" },
        stopReason: "tool_calls",
        requestId: "request",
        usage: emptyUsage(),
      };
    }
    const toolCall = {
      id: "final-call",
      type: "function" as const,
      function: { name: "shell", arguments: JSON.stringify({ command: "present final", purpose: "Present the answer" }) },
    };
    return {
      message: { role: "assistant", content: null, tool_calls: [toolCall] },
      text: "",
      toolCall: { id: toolCall.id, name: "shell", command: "present final", purpose: "Present the answer" },
      stopReason: "tool_calls",
      requestId: "request",
      usage: emptyUsage(),
    };
  }
}

test("session adds the latest semantic interaction to the agent request", async () => {
  const model = new RecordingModel();
  const session = createSession(model);
  const emitted: ServerMessage[] = [];
  session.subscribe((message) => emitted.push(message));

  await session.handle({
    type: "surface.interaction",
    surfaceId: "main",
    revision: 1,
    action: "click",
    target: { id: "planet-earth", component: "PlanetCard", data: { planet: "Earth" } },
  }, (message) => emitted.push(message));
  await session.handle({ type: "chat.send", text: "Tell me more about this one." }, (message) => emitted.push(message));

  const prompt = model.calls[0]?.find((message) => message.role === "user")?.content ?? "";
  assert.match(prompt, /Tell me more about this one/);
  assert.match(prompt, /planet-earth/);
  assert.match(prompt, /Earth/);
  assert(emitted.some((message) => message.type === "surface.interaction.accepted"));
  assert(emitted.some((message) => (
    message.type === "surface.published"
      && message.phase === "working"
      && message.revision === 2
  )));
  assert(emitted.some((message) => (
    message.type === "surface.published"
      && message.phase === "final"
      && message.revision === 3
  )));
  assert(emitted.some((message) => (
    message.type === "activity.updated"
      && message.activity.stage === "executing"
      && message.activity.title === "Check the surface"
  )));
  assert(emitted.some((message) => (
    message.type === "activity.updated" && message.activity.stage === "complete"
  )));
  const directions = emitted.filter((message) => message.type === "direction.added");
  assert.deepEqual(directions.map((message) => message.direction.text), ["Tell me more about this one."]);
});

test("a next-step interaction records the request and starts the agent", async () => {
  const model = new RecordingModel();
  const session = createSession(model);
  const emitted: ServerMessage[] = [];
  session.subscribe((message) => emitted.push(message));

  await session.handle({
    type: "surface.interaction",
    surfaceId: "main",
    revision: 1,
    action: "agent.request",
    target: {
      id: "fractions-practice",
      component: "NextStep",
      data: {
        request: "Create an interactive three-question fractions exercise.",
        context: "The user completed the fractions introduction.",
      },
    },
  }, (message) => emitted.push(message));

  const prompt = model.calls[0]?.find((message) => message.role === "user")?.content ?? "";
  assert.match(prompt, /three-question fractions exercise/);
  assert.match(prompt, /fractions-practice/);
  assert.match(prompt, /completed the fractions introduction/);
  assert(emitted.some((message) => (
    message.type === "surface.interaction.accepted" && message.interaction.action === "agent.request"
  )));
  assert.deepEqual(
    emitted.filter((message) => message.type === "direction.added").map((message) => message.direction.text),
    ["Create an interactive three-question fractions exercise."],
  );
  assert(emitted.some((message) => message.type === "surface.published" && message.phase === "final"));
});

test("session rejects stale interactions", async () => {
  const session = createSession(new RecordingModel());
  const replies: ServerMessage[] = [];

  await session.handle({
    type: "surface.interaction",
    surfaceId: "main",
    revision: 9,
    action: "click",
    target: { id: "stale" },
  }, (message) => replies.push(message));

  assert.deepEqual(replies, [{
    type: "error",
    code: "stale_interaction",
    message: "The surface changed before this interaction was received.",
  }]);
});

test("user creates and selects spaces while the agent stays inside the active bundle", async () => {
  const controller = new FakeSurfaceController();
  const session = createSession(new RecordingModel(), controller);
  const emitted: ServerMessage[] = [];
  session.subscribe((message) => emitted.push(message));

  await session.handle({ type: "chat.send", text: "Remember this home direction." }, (message) => emitted.push(message));
  await session.handle({ type: "space.create" }, (message) => emitted.push(message));
  assert.equal(session.snapshot().activeSpaceId, "untitled-space");
  assert.deepEqual(session.snapshot().directions, []);
  assert(session.snapshot().spaces.some((space) => space.id === "untitled-space"));
  assert(emitted.some((message) => (
    message.type === "spaces.updated"
      && message.activeSpaceId === "untitled-space"
      && message.selectionChanged
  )));

  await session.handle({ type: "space.select", spaceId: "home" }, (message) => emitted.push(message));
  assert.equal(session.snapshot().activeSpaceId, "home");
  assert.equal(session.snapshot().surfaceRevision, 11);
  assert.deepEqual(session.snapshot().directions.map((direction) => direction.text), ["Remember this home direction."]);
  assert(emitted.some((message) => (
    message.type === "spaces.updated"
      && message.activeSpaceId === "home"
      && message.directions.some((direction) => direction.text === "Remember this home direction.")
  )));
});

function createSession(model: ModelClient, controller = new FakeSurfaceController()): LocalSession {
  let shellCalls = 0;
  const successfulShell: ShellRunner = {
    run: async (): Promise<ShellResult> => ({
      stdout: "",
      stderr: "",
      exitCode: 0,
      durationMs: 1,
      timedOut: false,
      stdoutTruncated: false,
      stderrTruncated: false,
      stdoutBytes: 0,
      stderrBytes: 0,
      surfaceCheckpoint: shellCalls++ === 0 ? workingCheckpoint : finalCheckpoint,
    }),
  };
  return new LocalSession({
    modelName: "test-model",
    model,
    shell: successfulShell,
    workspace: "/workspace",
    limits: {
      maxSteps: 3,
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
    surfaceWorkspace: controller,
    spaces: controller.spaces,
  });
}

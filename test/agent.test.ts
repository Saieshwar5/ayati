import assert from "node:assert/strict";
import test from "node:test";
import { runAgent } from "../src/harness/loop.js";
import type { EventSink, EventType } from "../src/events.js";
import {
  emptyUsage,
  type ChatMessage,
  type ModelClient,
  type ModelDecision,
  type RuntimeLimits,
  type ShellResult,
  type ShellRunner,
} from "../src/types.js";

class ScriptedModel implements ModelClient {
  readonly calls: Array<{ messages: readonly ChatMessage[]; toolsEnabled: boolean }> = [];

  constructor(private readonly decisions: ModelDecision[]) {}

  async complete(messages: readonly ChatMessage[], toolsEnabled: boolean): Promise<ModelDecision> {
    this.calls.push({ messages: structuredClone(messages), toolsEnabled });
    const decision = this.decisions.shift();
    if (decision === undefined) throw new Error("no scripted model decision");
    return decision;
  }
}

class FakeShell implements ShellRunner {
  readonly commands: string[] = [];

  constructor(private readonly result: ShellResult) {}

  async run(command: string): Promise<ShellResult> {
    this.commands.push(command);
    return this.result;
  }
}

class MemoryEvents implements EventSink {
  readonly events: Array<{ type: EventType; fields: Record<string, unknown> }> = [];

  emit(type: EventType, fields: Record<string, unknown> = {}): void {
    this.events.push({ type, fields });
  }
}

const limits: RuntimeLimits = {
  maxSteps: 3,
  runTimeoutMs: 1_000,
  modelTimeoutMs: 500,
  shellTimeoutMs: 500,
  maxToolOutputBytes: 1_024,
};

const shellResult: ShellResult = {
  stdout: "",
  stderr: "not found",
  exitCode: 7,
  durationMs: 2,
  timedOut: false,
  stdoutTruncated: false,
  stderrTruncated: false,
  stdoutBytes: 0,
  stderrBytes: 9,
};

test("agent feeds one shell result back and completes", async () => {
  const model = new ScriptedModel([toolDecision("check", "call-1"), textDecision("done")]);
  const shell = new FakeShell(shellResult);
  const events = new MemoryEvents();
  const outcome = await runAgent(agentOptions(model, shell, events));
  assert.equal(outcome.status, "completed");
  assert.equal(outcome.toolCalls, 1);
  assert.deepEqual(shell.commands, ["check"]);
  assert.deepEqual(events.events.map((event) => event.type), [
    "run.started", "tool.started", "tool.completed", "run.completed",
  ]);
  assert.match(model.calls[0]?.messages[0]?.content ?? "", /visual AI agent/);
  assert.match(model.calls[0]?.messages[0]?.content ?? "", /belongs inside the selected/);
  assert.match(model.calls[0]?.messages[0]?.content ?? "", /\/workspace\/bundle/);
  assert.match(model.calls[0]?.messages[0]?.content ?? "", /Never create, delete, or switch spaces/);
  assert.match(model.calls[0]?.messages[0]?.content ?? "", /temporary title beginning with "Untitled space"/);
  const observation = model.calls[1]?.messages.at(-1);
  assert.equal(observation?.role, "tool");
  assert.match(observation?.content ?? "", /"exit_code":7/);
});

test("agent redirects a prose-only answer to the surface", async () => {
  const model = new ScriptedModel([
    textDecision("Here is the answer."),
    toolDecision("ayati-surface publish /workspace/bundle --phase final", "call-1"),
  ]);
  const shell = new FakeShell({
    ...shellResult,
    exitCode: 0,
    surfaceCheckpoint: {
      status: "validated",
      mode: "permanent",
      spaceId: "home",
      phase: "final",
      revision: 2,
      url: "http://127.0.0.1:5173/__ayati/spaces/home/2/index.html",
      reused: false,
    },
  });
  const outcome = await runAgent({
    ...agentOptions(model, shell, new MemoryEvents()),
    requireFinalSurface: true,
  });

  assert.equal(outcome.status, "completed");
  assert.deepEqual(shell.commands, ["ayati-surface publish /workspace/bundle --phase final"]);
  assert.equal(outcome.surfaceValidated, true);
  assert.equal(outcome.finalSurfacePresented, true);
  assert.match(
    model.calls[1]?.messages.at(-1)?.content ?? "",
    /no validated final publication has been made/,
  );
});

test("agent repairs an invalid checkpoint before completing", async () => {
  const model = new ScriptedModel([
    toolDecision("write broken UI", "call-1"),
    textDecision("surface-ready"),
    toolDecision("repair UI and present final", "call-2"),
  ]);
  let shellCall = 0;
  const shell: ShellRunner = {
    run: async () => ({
      ...shellResult,
      exitCode: 0,
      surfaceCheckpoint: shellCall++ === 0
        ? { status: "invalid", phase: "working", error: "JSX is incomplete" }
        : {
            status: "validated",
            mode: "permanent",
            spaceId: "home",
            phase: "final",
            revision: 2,
            url: "http://127.0.0.1:5173/__ayati/spaces/home/2/index.html",
            reused: false,
          },
    }),
  };
  const options = {
    ...agentOptions(model, shell, new MemoryEvents()),
    requireFinalSurface: true,
  };
  options.limits = { ...limits, maxSteps: 4 };
  const outcome = await runAgent(options);
  assert.equal(outcome.status, "completed");
  assert.equal(outcome.surfaceValidated, true);
  assert.equal(outcome.finalSurfacePresented, true);
  assert.match(
    model.calls[2]?.messages.at(-1)?.content ?? "",
    /publication failed validation/,
  );
});

test("agent can present multiple working expressions before its final surface", async () => {
  const model = new ScriptedModel([
    toolDecision("present intent", "call-1"),
    toolDecision("present progress", "call-2"),
    toolDecision("present result", "call-3"),
  ]);
  let revision = 1;
  const shell: ShellRunner = {
    run: async () => {
      revision++;
      return {
        ...shellResult,
        exitCode: 0,
        surfaceCheckpoint: {
          status: "validated",
          mode: "permanent",
          spaceId: "home",
          phase: revision === 4 ? "final" : "working",
          revision,
          url: `http://surface/${revision}`,
          reused: false,
        },
      };
    },
  };
  const presented: Array<{ phase: string; revision: number }> = [];
  const outcome = await runAgent({
    ...agentOptions(model, shell, new MemoryEvents()),
    requireFinalSurface: true,
    onSurfacePresented: async (surface) => {
      presented.push({ phase: surface.phase, revision: surface.revision });
    },
  });

  assert.equal(outcome.status, "completed");
  assert.equal(outcome.modelCalls, 3);
  assert.deepEqual(presented, [
    { phase: "working", revision: 2 },
    { phase: "working", revision: 3 },
    { phase: "final", revision: 4 },
  ]);
});

test("agent reserves a tool-disabled final handoff after the last step", async () => {
  const model = new ScriptedModel([
    toolDecision("touch result", "call-1"),
    textDecision("Created result; verification was not run."),
  ]);
  const events = new MemoryEvents();
  const options = agentOptions(model, new FakeShell({ ...shellResult, exitCode: 0 }), events);
  options.limits = { ...limits, maxSteps: 1 };

  const outcome = await runAgent(options);

  assert.equal(outcome.status, "exhausted");
  assert.equal(outcome.finalized, true);
  assert.match(outcome.final, /Created result/);
  assert.deepEqual(model.calls.map((call) => call.toolsEnabled), [true, false]);
  assert.equal(events.events.at(-1)?.type, "run.exhausted");
});

test("agent reports cancellation with one terminal event", async () => {
  const controller = new AbortController();
  controller.abort();
  const model: ModelClient = {
    complete: async (_messages, _enabled, signal) => {
      assert.equal(signal.aborted, true);
      throw new Error("aborted");
    },
  };
  const events = new MemoryEvents();

  const outcome = await runAgent({
    ...agentOptions(model, new FakeShell(shellResult), events),
    signal: controller.signal,
  });

  assert.equal(outcome.status, "cancelled");
  assert.deepEqual(events.events.map((event) => event.type), ["run.started", "run.cancelled"]);
});

function agentOptions(model: ModelClient, shell: ShellRunner, events: EventSink) {
  return {
    request: { runId: "run-test", prompt: "do the task", workspace: "/workspace" },
    modelName: "test-model",
    model,
    shell,
    events,
    limits: { ...limits },
    signal: new AbortController().signal,
  };
}

function toolDecision(command: string, id: string): ModelDecision {
  const toolCall = {
    id,
    type: "function" as const,
    function: { name: "shell", arguments: JSON.stringify({ command }) },
  };
  return {
    message: { role: "assistant", content: null, tool_calls: [toolCall] },
    text: "",
    toolCall: { id, name: "shell", command, purpose: `Run ${command}` },
    stopReason: "tool_calls",
    requestId: "request",
    usage: emptyUsage(),
  };
}

function textDecision(text: string): ModelDecision {
  return {
    message: { role: "assistant", content: text },
    text,
    stopReason: "stop",
    requestId: "request",
    usage: emptyUsage(),
  };
}

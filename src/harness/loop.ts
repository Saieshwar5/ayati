import {
  limitFields,
  outcomeFields,
  shellResultFields,
  type EventSink,
} from "../events.js";
import { SandboxCancelledError } from "../sandbox.js";
import {
  finalizationPrompt,
  surfaceRequiredPrompt,
  surfaceValidationPrompt,
  systemPrompt,
} from "../surface-prompt.js";
import {
  emptyUsage,
  type ChatMessage,
  type ModelClient,
  type RunOutcome,
  type RunRequest,
  type RuntimeLimits,
  type ShellResult,
  type ShellRunner,
  type SurfaceCheckpoint,
  type Usage,
} from "../types.js";
import { createRunSignal, withTimeout } from "./timeouts.js";

export interface AgentOptions {
  request: RunRequest;
  modelName: string;
  model: ModelClient;
  shell: ShellRunner;
  events: EventSink;
  limits: RuntimeLimits;
  signal: AbortSignal;
  requireFinalSurface?: boolean;
  onSurfacePresented?: (presentation: Extract<SurfaceCheckpoint, { status: "validated" }>) => Promise<void>;
}

interface RunState {
  steps: number;
  toolCalls: number;
  modelCalls: number;
  finalized: boolean;
  usage: Usage;
  lastResult?: ShellResult;
  surfaceValidated: boolean;
  finalSurfacePresented: boolean;
  presentedSurfaces: Set<string>;
}

export async function runAgent(options: AgentOptions): Promise<RunOutcome> {
  validateLimits(options.limits);
  const started = performance.now();
  const state: RunState = {
    steps: 0,
    toolCalls: 0,
    modelCalls: 0,
    finalized: false,
    usage: emptyUsage(),
    surfaceValidated: false,
    finalSurfacePresented: false,
    presentedSurfaces: new Set(),
  };
  const run = createRunSignal(options.signal, options.limits.runTimeoutMs);
  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt },
    { role: "user", content: options.request.prompt },
  ];

  options.events.emit("run.started", {
    model: options.modelName,
    workspace: options.request.workspace,
    limits: limitFields(options.limits),
  });

  const finish = (
    status: RunOutcome["status"],
    final: string,
    reason: string,
  ): RunOutcome => {
    const outcome: RunOutcome = {
      runId: options.request.runId,
      model: options.modelName,
      status,
      final,
      reason,
      steps: state.steps,
      toolCalls: state.toolCalls,
      modelCalls: state.modelCalls,
      finalized: state.finalized,
      usage: state.usage,
      durationMs: Math.round(performance.now() - started),
      surfaceValidated: state.surfaceValidated,
      finalSurfacePresented: state.finalSurfacePresented,
    };
    options.events.emit(`run.${status}`, { outcome: outcomeFields(outcome) });
    return outcome;
  };

  const present = async (presentation: Extract<SurfaceCheckpoint, { status: "validated" }>): Promise<void> => {
    const key = `${presentation.mode}:${presentation.phase}:${presentation.revision}`;
    if (state.presentedSurfaces.has(key)) return;
    state.presentedSurfaces.add(key);
    state.surfaceValidated = true;
    if (presentation.phase === "final") state.finalSurfacePresented = true;
    await options.onSurfacePresented?.(presentation);
    options.events.emit("surface.presented", {
      mode: presentation.mode,
      phase: presentation.phase,
      revision: presentation.revision,
      url: presentation.url,
      reused: presentation.reused,
      space_id: presentation.spaceId,
    });
  };

  try {
    for (let step = 1; step <= options.limits.maxSteps; step++) {
      const decision = await nextDecision(options, state, messages, true, run.signal);
      state.steps = step;
      addUsage(state.usage, decision.usage);

      if (decision.toolCall === undefined) {
        if (decision.text === "") {
          return finish("failed", fallback("provider returned an empty decision", state), "provider returned an empty decision");
        }
        if (state.toolCalls === 0 || (options.requireFinalSurface && !state.finalSurfacePresented)) {
          const reason = state.toolCalls === 0
            ? "agent completed without using the surface"
            : "agent completed without a final surface presentation";
          if (step === options.limits.maxSteps) {
            return finish("failed", fallback(reason, state), reason);
          }
          messages.push(decision.message, {
            role: "user",
            content: state.lastResult?.surfaceCheckpoint?.status === "invalid"
              ? surfaceValidationPrompt
              : surfaceRequiredPrompt,
          });
          continue;
        }
        return finish("completed", decision.text, "");
      }

      messages.push(decision.message);
      const { command, id, purpose } = decision.toolCall;
      options.events.emit("tool.started", { step, command, purpose });
      const result = await options.shell.run(command, run.signal, present);
      state.toolCalls++;
      state.lastResult = result;
      const resultFields = shellResultFields(result);
      options.events.emit("tool.completed", { step, tool_result: resultFields });
      messages.push({
        role: "tool",
        tool_call_id: id,
        content: JSON.stringify(resultFields),
      });

      const presentation = result.surfaceCheckpoint;
      if (presentation?.status === "validated") {
        await present(presentation);
        if (presentation.phase === "final") {
          return finish("completed", "final surface presented", "");
        }
      }

      if (step === options.limits.maxSteps) {
        if (options.requireFinalSurface && !state.finalSurfacePresented) {
          const reason = "maximum work steps reached without a final surface presentation";
          return finish("failed", fallback(reason, state), reason);
        }
        const reason = "maximum work steps reached";
        const final = await finalize(options, state, messages, run.signal, reason);
        return finish("exhausted", final, reason);
      }
    }
    return finish("exhausted", fallback("maximum work steps reached", state), "maximum work steps reached");
  } catch (error) {
    if (run.timedOut()) {
      const reason = "run timeout reached";
      return finish("exhausted", fallback(reason, state, error), reason);
    }
    if (options.signal.aborted || error instanceof SandboxCancelledError) {
      const reason = "run cancelled";
      return finish("cancelled", fallback(reason, state, error), reason);
    }
    const reason = message(error);
    return finish("failed", fallback(reason, state, error), reason);
  } finally {
    run.dispose();
  }
}

async function nextDecision(
  options: AgentOptions,
  state: RunState,
  messages: readonly ChatMessage[],
  toolsEnabled: boolean,
  signal: AbortSignal,
) {
  state.modelCalls++;
  return withTimeout(
    options.limits.modelTimeoutMs,
    signal,
    (requestSignal) => options.model.complete(messages, toolsEnabled, requestSignal),
  );
}

async function finalize(
  options: AgentOptions,
  state: RunState,
  messages: ChatMessage[],
  signal: AbortSignal,
  reason: string,
): Promise<string> {
  if (signal.aborted) throw signal.reason ?? new Error("run stopped");
  try {
    const finalMessages = [...messages, { role: "user" as const, content: finalizationPrompt }];
    const decision = await nextDecision(options, state, finalMessages, false, signal);
    addUsage(state.usage, decision.usage);
    if (decision.toolCall !== undefined || decision.text === "") {
      throw new Error("provider returned an invalid tool-disabled final response");
    }
    state.finalized = true;
    return decision.text;
  } catch (error) {
    if (signal.aborted) throw error;
    return fallback(reason, state, error);
  }
}

function fallback(reason: string, state: RunState, error?: unknown): string {
  let text = `Run stopped: ${reason}. Completed ${state.steps} model steps and ${state.toolCalls} shell calls.`;
  if (state.lastResult !== undefined) {
    text += ` Last shell result: exit code ${state.lastResult.exitCode}${state.lastResult.timedOut ? ", timed out" : ""}. Exact output is in the JSONL event stream.`;
  }
  if (error !== undefined && message(error) !== reason) {
    text += ` Final handoff unavailable: ${message(error)}.`;
  }
  return text;
}

function addUsage(total: Usage, next: Usage): void {
  total.inputTokens += next.inputTokens;
  total.outputTokens += next.outputTokens;
  total.totalTokens += next.totalTokens;
  total.cachedTokens += next.cachedTokens;
}

function validateLimits(limits: RuntimeLimits): void {
  for (const [name, value] of Object.entries(limits)) {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new Error(`${name} must be a positive integer`);
    }
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

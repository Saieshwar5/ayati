import type { RunOutcome, RuntimeLimits, ShellResult } from "./types.js";

export type EventType =
  | "run.started"
  | "tool.started"
  | "tool.completed"
  | "surface.presented"
  | "run.completed"
  | "run.exhausted"
  | "run.failed"
  | "run.cancelled";

export interface RuntimeEvent extends Record<string, unknown> {
  version: 1;
  seq: number;
  timestamp: string;
  type: EventType;
  run_id: string;
}

export interface EventSink {
  emit(type: EventType, fields?: Record<string, unknown>): void;
}

export class JsonlEventSink implements EventSink {
  #sequence = 0;

  constructor(
    private readonly runId: string,
    private readonly write: (line: string) => void,
  ) {}

  emit(type: EventType, fields: Record<string, unknown> = {}): void {
    const event: RuntimeEvent = {
      version: 1,
      seq: ++this.#sequence,
      timestamp: new Date().toISOString(),
      type,
      run_id: this.runId,
      ...fields,
    };
    this.write(`${JSON.stringify(event)}\n`);
  }
}

export function limitFields(limits: RuntimeLimits): Record<string, number> {
  return {
    max_steps: limits.maxSteps,
    run_timeout_ms: limits.runTimeoutMs,
    model_timeout_ms: limits.modelTimeoutMs,
    shell_timeout_ms: limits.shellTimeoutMs,
    max_tool_output_bytes: limits.maxToolOutputBytes,
  };
}

export function shellResultFields(result: ShellResult): Record<string, unknown> {
  return {
    stdout: result.stdout,
    stderr: result.stderr,
    exit_code: result.exitCode,
    duration_ms: result.durationMs,
    timed_out: result.timedOut,
    ...(result.signal === undefined ? {} : { signal: result.signal }),
    stdout_truncated: result.stdoutTruncated,
    stderr_truncated: result.stderrTruncated,
    stdout_bytes: result.stdoutBytes,
    stderr_bytes: result.stderrBytes,
    ...(result.surfaceCheckpoint === undefined
      ? {}
      : { surface_checkpoint: result.surfaceCheckpoint }),
  };
}

export function outcomeFields(outcome: RunOutcome): Record<string, unknown> {
  return {
    run_id: outcome.runId,
    model: outcome.model,
    status: outcome.status,
    final: outcome.final,
    reason: outcome.reason,
    steps: outcome.steps,
    tool_calls: outcome.toolCalls,
    model_calls: outcome.modelCalls,
    finalized: outcome.finalized,
    usage: {
      input_tokens: outcome.usage.inputTokens,
      output_tokens: outcome.usage.outputTokens,
      total_tokens: outcome.usage.totalTokens,
      cached_tokens: outcome.usage.cachedTokens,
    },
    duration_ms: outcome.durationMs,
    surface_validated: outcome.surfaceValidated,
    final_surface_presented: outcome.finalSurfacePresented,
  };
}

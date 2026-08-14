export interface RunRequest {
  runId: string;
  prompt: string;
  workspace: string;
}

export interface ToolCall {
  id: string;
  name: "shell";
  command: string;
  purpose: string;
}

export interface ChatToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content?: string | null;
  reasoning_content?: string | null;
  tool_calls?: ChatToolCall[];
  tool_call_id?: string;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cachedTokens: number;
}

export const emptyUsage = (): Usage => ({
  inputTokens: 0,
  outputTokens: 0,
  totalTokens: 0,
  cachedTokens: 0,
});

export interface ModelDecision {
  message: ChatMessage;
  text: string;
  toolCall?: ToolCall;
  stopReason: string;
  requestId: string;
  usage: Usage;
}

export interface ModelClient {
  complete(
    messages: readonly ChatMessage[],
    toolsEnabled: boolean,
    signal: AbortSignal,
  ): Promise<ModelDecision>;
}

export interface ShellResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
  timedOut: boolean;
  signal?: NodeJS.Signals;
  stdoutTruncated: boolean;
  stderrTruncated: boolean;
  stdoutBytes: number;
  stderrBytes: number;
  surfaceCheckpoint?: SurfaceCheckpoint;
}

export type SurfaceMode = "permanent";

export type SurfaceCheckpoint =
  | { status: "unchanged" }
  | {
      status: "validated";
      mode: "permanent";
      phase: SurfacePhase;
      revision: number;
      url: string;
      reused: boolean;
      spaceId: string;
    }
  | {
      status: "invalid";
      mode?: SurfaceMode;
      phase?: SurfacePhase;
      error: string;
    };

export type SurfacePhase = "working" | "final";

export interface ShellRunner {
  run(
    command: string,
    signal: AbortSignal,
    onSurfacePresented?: SurfacePresentationObserver,
  ): Promise<ShellResult>;
}

export type ValidatedSurface = Extract<SurfaceCheckpoint, { status: "validated" }>;
export type ValidatedPermanentSurface = ValidatedSurface;
export type SurfacePresentationObserver = (presentation: ValidatedSurface) => Promise<void>;

export interface RuntimeLimits {
  maxSteps: number;
  runTimeoutMs: number;
  modelTimeoutMs: number;
  shellTimeoutMs: number;
  maxToolOutputBytes: number;
}

export const defaultLimits: RuntimeLimits = {
  maxSteps: 30,
  runTimeoutMs: 30 * 60_000,
  modelTimeoutMs: 5 * 60_000,
  shellTimeoutMs: 2 * 60_000,
  maxToolOutputBytes: 16 * 1024,
};

export type RunStatus = "completed" | "exhausted" | "failed" | "cancelled";

export interface RunOutcome {
  runId: string;
  model: string;
  status: RunStatus;
  final: string;
  reason: string;
  steps: number;
  toolCalls: number;
  modelCalls: number;
  finalized: boolean;
  usage: Usage;
  durationMs: number;
  surfaceValidated: boolean;
  finalSurfacePresented: boolean;
}

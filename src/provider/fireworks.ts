import type {
  ChatMessage,
  ChatToolCall,
  ModelClient,
  ModelDecision,
  Usage,
} from "../types.js";

const defaultEndpoint = "https://api.fireworks.ai/inference/v1/chat/completions";
const maximumResponseBytes = 8 * 1024 * 1024;

export interface FireworksConfig {
  apiKey: string;
  model: string;
  endpoint?: string;
  maxOutputTokens?: number;
  fetch?: typeof globalThis.fetch;
}

export class FireworksError extends Error {
  override name = "FireworksError";
}

export class FireworksClient implements ModelClient {
  readonly #apiKey: string;
  readonly #model: string;
  readonly #endpoint: string;
  readonly #maxOutputTokens: number;
  readonly #fetch: typeof globalThis.fetch;

  constructor(config: FireworksConfig) {
    if (config.apiKey.trim() === "") throw new Error("FIREWORKS_API_KEY is required");
    if (config.model.trim() === "") throw new Error("FIREWORKS_MODEL is required");
    this.#apiKey = config.apiKey;
    this.#model = config.model;
    this.#endpoint = config.endpoint ?? defaultEndpoint;
    this.#maxOutputTokens = config.maxOutputTokens ?? 8192;
    this.#fetch = config.fetch ?? globalThis.fetch;
  }

  async complete(
    messages: readonly ChatMessage[],
    toolsEnabled: boolean,
    signal: AbortSignal,
  ): Promise<ModelDecision> {
    const body: Record<string, unknown> = {
      model: this.#model,
      messages,
      max_tokens: this.#maxOutputTokens,
      stream: false,
      temperature: 0.1,
    };
    if (toolsEnabled) {
      body.tools = [shellToolDefinition];
      body.tool_choice = "auto";
      body.parallel_tool_calls = false;
    }

    let response: Response;
    try {
      response = await this.#fetch(this.#endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.#apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal,
      });
    } catch (error) {
      throw new FireworksError(`Fireworks request failed: ${message(error)}`);
    }

    const text = await readLimitedBody(response, maximumResponseBytes);
    if (!response.ok) {
      const safeBody = redact(compact(text), this.#apiKey);
      throw new FireworksError(`Fireworks returned ${response.status}: ${safeBody}`);
    }

    let decoded: unknown;
    try {
      decoded = JSON.parse(text);
    } catch (error) {
      throw new FireworksError(`Fireworks returned invalid JSON: ${message(error)}`);
    }
    return parseDecision(decoded, toolsEnabled, response.headers);
  }
}

const shellToolDefinition = {
  type: "function",
  function: {
    name: "shell",
    description: "Execute a shell program in the prepared sandboxed workspace.",
    strict: true,
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: "The shell program to execute." },
        purpose: {
          type: "string",
          description: "A concise user-visible description of the observable work being done.",
        },
      },
      required: ["command", "purpose"],
      additionalProperties: false,
    },
  },
};

function parseDecision(value: unknown, toolsEnabled: boolean, headers: Headers): ModelDecision {
  const root = record(value, "response");
  if (!Array.isArray(root.choices) || root.choices.length === 0) {
    throw new FireworksError("Fireworks returned no choices");
  }
  const choice = record(root.choices[0], "choice");
  const rawMessage = record(choice.message, "choice.message");
  const content = rawMessage.content === null || rawMessage.content === undefined
    ? null
    : string(rawMessage.content, "choice.message.content");
  const toolCalls = parseToolCalls(rawMessage.tool_calls);
  if (toolCalls.length > 1) {
    throw new FireworksError(`Fireworks returned ${toolCalls.length} tool calls; Ayati permits one`);
  }
  if (!toolsEnabled && toolCalls.length !== 0) {
    throw new FireworksError("Fireworks returned a tool call while tools were disabled");
  }

  const messageValue: ChatMessage = {
    role: "assistant",
    content,
    ...(typeof rawMessage.reasoning_content === "string"
      ? { reasoning_content: rawMessage.reasoning_content }
      : {}),
    ...(toolCalls.length === 0 ? {} : { tool_calls: toolCalls }),
  };
  const call = toolCalls[0];
  const usage = parseUsage(root.usage);
  return {
    message: messageValue,
    text: content?.trim() ?? "",
    ...(call === undefined ? {} : { toolCall: parseShellCall(call) }),
    stopReason: typeof choice.finish_reason === "string" ? choice.finish_reason : "",
    requestId: headers.get("x-request-id") ?? headers.get("request-id") ?? stringOrEmpty(root.id),
    usage,
  };
}

function parseToolCalls(value: unknown): ChatToolCall[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new FireworksError("choice.message.tool_calls must be an array");
  return value.map((item, index) => {
    const call = record(item, `tool_calls[${index}]`);
    if (call.type !== "function") {
      throw new FireworksError(`tool_calls[${index}].type must be "function"`);
    }
    const fn = record(call.function, `tool_calls[${index}].function`);
    return {
      id: string(call.id, `tool_calls[${index}].id`),
      type: "function",
      function: {
        name: string(fn.name, `tool_calls[${index}].function.name`),
        arguments: string(fn.arguments, `tool_calls[${index}].function.arguments`),
      },
    };
  });
}

function parseShellCall(call: ChatToolCall): {
  id: string;
  name: "shell";
  command: string;
  purpose: string;
} {
  if (call.type !== "function" || call.function.name !== "shell") {
    throw new FireworksError(`Fireworks requested unknown tool ${JSON.stringify(call.function.name)}`);
  }
  let value: unknown;
  try {
    value = JSON.parse(call.function.arguments);
  } catch (error) {
    throw new FireworksError(`invalid shell arguments: ${message(error)}`);
  }
  const args = record(value, "shell arguments");
  if (Object.keys(args).some((key) => key !== "command" && key !== "purpose")) {
    throw new FireworksError("shell arguments contain unknown fields");
  }
  const command = string(args.command, "shell arguments.command").trim();
  if (command === "") throw new FireworksError("shell command is empty");
  const purpose = string(args.purpose, "shell arguments.purpose").trim();
  if (purpose === "") throw new FireworksError("shell purpose is empty");
  if ([...purpose].length > 160) throw new FireworksError("shell purpose exceeds 160 characters");
  return { id: call.id, name: "shell", command, purpose };
}

function parseUsage(value: unknown): Usage {
  if (value === undefined || value === null) {
    return { inputTokens: 0, outputTokens: 0, totalTokens: 0, cachedTokens: 0 };
  }
  const usage = record(value, "usage");
  const details = isRecord(usage.prompt_tokens_details) ? usage.prompt_tokens_details : {};
  return {
    inputTokens: numberOrZero(usage.prompt_tokens),
    outputTokens: numberOrZero(usage.completion_tokens),
    totalTokens: numberOrZero(usage.total_tokens),
    cachedTokens: numberOrZero(details.cached_tokens),
  };
}

async function readLimitedBody(response: Response, maximum: number): Promise<string> {
  if (response.body === null) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maximum) {
      await reader.cancel();
      throw new FireworksError(`Fireworks response exceeds ${maximum} bytes`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value)) throw new FireworksError(`${label} must be an object`);
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function string(value: unknown, label: string): string {
  if (typeof value !== "string") throw new FireworksError(`${label} must be a string`);
  return value;
}

function stringOrEmpty(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function numberOrZero(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function compact(value: string): string {
  const trimmed = value.trim();
  return trimmed.length <= 1000 ? trimmed : `${trimmed.slice(0, 1000)}...`;
}

function redact(value: string, secret: string): string {
  return secret === "" ? value : value.replaceAll(secret, "[REDACTED]");
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

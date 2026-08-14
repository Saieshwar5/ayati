import { randomBytes } from "node:crypto";
import { realpath, stat } from "node:fs/promises";
import { isAbsolute } from "node:path";
import type { RunRequest } from "./types.js";

const maximumRequestBytes = 4 * 1024 * 1024;
const allowedFields = new Set(["version", "run_id", "prompt", "workspace"]);

export async function readRunRequest(
  input: AsyncIterable<Buffer | string>,
): Promise<RunRequest> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of input) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buffer.length;
    if (total > maximumRequestBytes) {
      throw new Error(`request exceeds ${maximumRequestBytes} bytes`);
    }
    chunks.push(buffer);
  }
  return decodeRunRequest(Buffer.concat(chunks).toString("utf8"));
}

export async function decodeRunRequest(json: string): Promise<RunRequest> {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch (error) {
    throw new Error(`invalid request JSON: ${errorMessage(error)}`);
  }
  if (!isRecord(value)) throw new Error("request must be a JSON object");

  for (const key of Object.keys(value)) {
    if (!allowedFields.has(key)) throw new Error(`unknown request field ${JSON.stringify(key)}`);
  }
  if (value.version !== undefined && value.version !== 1) {
    throw new Error(`unsupported request version ${String(value.version)}`);
  }
  if (typeof value.prompt !== "string" || value.prompt.trim() === "") {
    throw new Error("prompt is required");
  }
  if (typeof value.workspace !== "string" || !isAbsolute(value.workspace)) {
    throw new Error("workspace must be an absolute path");
  }
  if (value.run_id !== undefined && (typeof value.run_id !== "string" || value.run_id.trim() === "")) {
    throw new Error("run_id must be a non-empty string");
  }

  const workspace = await realpath(value.workspace);
  if (!(await stat(workspace)).isDirectory()) throw new Error("workspace is not a directory");
  return {
    runId: typeof value.run_id === "string" ? value.run_id.trim() : randomBytes(8).toString("hex"),
    prompt: value.prompt.trim(),
    workspace,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

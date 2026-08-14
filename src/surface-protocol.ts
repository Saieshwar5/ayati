import type { SurfacePhase } from "./types.js";

export interface PresentationRequest {
  mode: "permanent";
  path: string;
  phase: SurfacePhase;
}

export function parsePresentationRequest(raw: string): PresentationRequest {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error("surface presentation request is not valid JSON");
  }
  if (!isRecord(value)) throw new Error("surface presentation request must be an object");
  exactKeys(value, ["action", "mode", "path", "phase", "version"]);
  if (value.version !== 2 || value.action !== "present" || value.mode !== "permanent") {
    throw new Error("unsupported surface presentation request");
  }
  const phase = surfacePhase(value.phase);
  if (typeof value.path !== "string" || value.path !== "/workspace/bundle") {
    throw new Error("permanent surface path must be /workspace/bundle");
  }
  return { mode: "permanent", phase, path: value.path };
}

function surfacePhase(value: unknown): SurfacePhase {
  if (value !== "working" && value !== "final") {
    throw new Error("surface phase must be working or final");
  }
  return value;
}

function exactKeys(value: Record<string, unknown>, expected: string[]): void {
  if (Object.keys(value).sort().join(",") !== [...expected].sort().join(",")) {
    throw new Error("surface presentation request contains unknown or missing fields");
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

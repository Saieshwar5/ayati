#!/usr/bin/env node

import { randomBytes } from "node:crypto";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

interface SurfaceRequest extends Record<string, unknown> {
  version: 2;
  action: "present";
  mode: "permanent";
  phase: "working" | "final";
  path: "/workspace/bundle";
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length !== 4 || args[0] !== "publish" || args[1] !== "/workspace/bundle" || args[2] !== "--phase") {
    throw new Error(usage());
  }
  const phase = parsePhase(args[3]);
  const request: SurfaceRequest = {
    version: 2,
    action: "present",
    mode: "permanent",
    path: "/workspace/bundle",
    phase,
  };
  await sendRequest(request);
  process.stdout.write(`Requested ${phase} publication of /workspace/bundle\n`);
}

async function sendRequest(request: SurfaceRequest): Promise<void> {
  const outbox = process.env.AYATI_SURFACE_OUTBOX?.trim() ?? "";
  if (outbox === "") throw new Error("surface presentation channel is unavailable");
  await mkdir(outbox, { recursive: true, mode: 0o700 });
  const name = `${process.hrtime.bigint().toString().padStart(20, "0")}-${process.pid}-${randomBytes(6).toString("hex")}`;
  const temporary = join(outbox, `.${name}.tmp`);
  const destination = join(outbox, `${name}.json`);
  await writeFile(temporary, `${JSON.stringify(request)}\n`, { encoding: "utf8", mode: 0o600 });
  await rename(temporary, destination);
}

function parsePhase(value: string | undefined): "working" | "final" {
  if (value !== "working" && value !== "final") throw new Error(usage());
  return value;
}

function usage(): string {
  return "usage: ayati-surface publish /workspace/bundle --phase working|final";
}

try {
  await main();
} catch (error) {
  process.stderr.write(`ayati-surface: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}

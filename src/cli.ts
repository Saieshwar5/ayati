#!/usr/bin/env node

import { runAgent } from "./harness/loop.js";
import { JsonlEventSink } from "./events.js";
import { FireworksClient } from "./provider/fireworks.js";
import { readRunRequest } from "./request.js";
import { BubblewrapShell, SandboxCancelledError } from "./sandbox.js";
import { defaultLimits } from "./types.js";

async function main(): Promise<number> {
  if (process.argv.length !== 3 || process.argv[2] !== "run") {
    process.stderr.write("usage: ayati-runtime run < request.json\n");
    return 2;
  }

  const apiKey = process.env.FIREWORKS_API_KEY?.trim() ?? "";
  const modelName = process.env.FIREWORKS_MODEL?.trim() ?? "";
  if (apiKey === "") {
    process.stderr.write("error: FIREWORKS_API_KEY is required\n");
    return 2;
  }
  if (modelName === "") {
    process.stderr.write("error: FIREWORKS_MODEL is required\n");
    return 2;
  }

  const controller = new AbortController();
  const cancel = (): void => {
    controller.abort(new Error("run cancelled"));
    process.stdin.destroy();
  };
  process.once("SIGINT", cancel);
  process.once("SIGTERM", cancel);

  try {
    const request = await readRunRequest(process.stdin);
    const shell = new BubblewrapShell(request.workspace, {
      bwrapPath: "/usr/bin/bwrap",
      shellPath: "/bin/bash",
      timeoutMs: defaultLimits.shellTimeoutMs,
      maxOutputBytes: defaultLimits.maxToolOutputBytes,
    });
    await shell.preflight(controller.signal);

    const model = new FireworksClient({ apiKey, model: modelName });
    const events = new JsonlEventSink(request.runId, (line) => process.stdout.write(line));
    const outcome = await runAgent({
      request,
      modelName,
      model,
      shell,
      events,
      limits: defaultLimits,
      signal: controller.signal,
    });
    if (outcome.status === "completed") return 0;
    if (outcome.status === "cancelled") return 130;
    return 1;
  } catch (error) {
    if (error instanceof SandboxCancelledError || controller.signal.aborted) return 130;
    process.stderr.write(`error: ${message(error)}\n`);
    return 2;
  } finally {
    process.removeListener("SIGINT", cancel);
    process.removeListener("SIGTERM", cancel);
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

process.exitCode = await main();

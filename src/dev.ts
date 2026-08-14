import { randomBytes } from "node:crypto";
import { realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import { FireworksClient } from "./provider/fireworks.js";
import { BubblewrapShell } from "./sandbox.js";
import { LocalSession } from "./session.js";
import { restoredActiveSpace } from "./session-context.js";
import { SessionJournal } from "./session-journal.js";
import { ValidatedSurfaceShell } from "./surface-shell.js";
import { SurfaceWorkspace } from "./surface-workspace.js";
import { startSurfaceServer } from "./surface-server.js";
import { defaultLimits } from "./types.js";
import { startWebVite } from "./vite-host.js";
import { startWebServer } from "./web-server.js";

async function main(): Promise<void> {
  const apiKey = process.env.FIREWORKS_API_KEY?.trim() ?? "";
  const modelName = process.env.FIREWORKS_MODEL?.trim() ?? "";
  if (apiKey === "") throw new Error("FIREWORKS_API_KEY is required");
  if (modelName === "") throw new Error("FIREWORKS_MODEL is required");

  const projectRoot = await realpath(process.cwd());
  const surfaceRoot = await realpath(process.env.AYATI_SURFACE_DIR ?? resolve(projectRoot, "surface"));
  const webPort = readPort("AYATI_WEB_PORT", 3000);
  const surfacePort = readPort("AYATI_SURFACE_PORT", 5173);
  const daemonPort = readPort("AYATI_DAEMON_PORT", 8787);
  const token = randomBytes(32).toString("base64url");
  const journal = await SessionJournal.open(join(projectRoot, ".ayati", "sessions", "local.jsonl"));
  const preferredSpaceId = restoredActiveSpace(journal);
  const surfaceWorkspace = await SurfaceWorkspace.create({
    surfaceRoot,
    baseUrl: `http://127.0.0.1:${surfacePort}`,
    ...(preferredSpaceId === undefined ? {} : { preferredSpaceId }),
  });
  const bubblewrap = new BubblewrapShell(surfaceWorkspace.draftSource, {
    bwrapPath: "/usr/bin/bwrap",
    shellPath: "/bin/bash",
    timeoutMs: defaultLimits.shellTimeoutMs,
    maxOutputBytes: defaultLimits.maxToolOutputBytes,
    surfaceCommand: {
      nodePath: process.execPath,
      modulePath: surfaceWorkspace.commandModulePath,
      binRoot: surfaceWorkspace.commandBinRoot,
      controlRoot: surfaceWorkspace.controlRoot,
    },
  });
  await bubblewrap.preflight(new AbortController().signal);
  const shell = new ValidatedSurfaceShell(bubblewrap, surfaceWorkspace);

  const session = new LocalSession({
    modelName,
    model: new FireworksClient({ apiKey, model: modelName }),
    shell,
    workspace: surfaceWorkspace.draftSource,
    limits: defaultLimits,
    initialSurface: surfaceWorkspace.initialPresentation,
    surfaceWorkspace,
    journal,
    spaces: await surfaceWorkspace.listSpaces(),
  });
  const server = await startWebServer({
    session,
    token,
    port: daemonPort,
    allowedOrigins: [
      `http://127.0.0.1:${webPort}`,
      `http://localhost:${webPort}`,
    ],
  });
  let web: Awaited<ReturnType<typeof startWebVite>> | undefined;
  let surface: Awaited<ReturnType<typeof startSurfaceServer>> | undefined;
  try {
    web = await startWebVite({
      projectRoot,
      token,
      webPort,
      surfacePort,
      daemonPort,
    });
    surface = await startSurfaceServer({
      versionsRoot: surfaceWorkspace.versionsRoot,
      initialUrl: surfaceWorkspace.initialPresentation.url,
      port: surfacePort,
      webPort,
    });
  } catch (error) {
    await Promise.allSettled([web?.close(), surface?.close()]);
    await server.close();
    await surfaceWorkspace.close();
    throw error;
  }

  process.stdout.write(`Ayati is running at http://127.0.0.1:${webPort}\n`);
  process.stdout.write(`Space workspace: ${surfaceRoot}\n`);
  process.stdout.write(`Fireworks model: ${modelName}\n`);
  await waitForShutdown();
  await Promise.all([web.close(), surface.close(), server.close()]);
  await journal.flush();
  await surfaceWorkspace.close();
}

function waitForShutdown(): Promise<void> {
  return new Promise((resolveShutdown) => {
    const stop = (): void => resolveShutdown();
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
}

try {
  await main();
} catch (error) {
  process.stderr.write(`error: ${errorMessage(error)}\n`);
  process.exitCode = 1;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function readPort(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (raw === undefined || raw === "") return fallback;
  const port = Number(raw);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`${name} must be an integer from 1 to 65535`);
  }
  return port;
}

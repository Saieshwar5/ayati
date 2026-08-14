import { lstatSync, readlinkSync } from "node:fs";
import { spawn, type ChildProcess } from "node:child_process";
import { constants as osConstants } from "node:os";
import { BoundedCapture } from "./capture.js";
import type { ShellResult, ShellRunner } from "./types.js";

const sandboxPath = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";

export interface SandboxOptions {
  bwrapPath: string;
  shellPath: string;
  timeoutMs: number;
  maxOutputBytes: number;
  surfaceCommand?: SurfaceCommandMount;
}

export interface SurfaceCommandMount {
  nodePath: string;
  modulePath: string;
  binRoot: string;
  controlRoot: string;
}

export class SandboxUnavailableError extends Error {
  override name = "SandboxUnavailableError";
}

export class SandboxCancelledError extends Error {
  override name = "SandboxCancelledError";
}

export class BubblewrapShell implements ShellRunner {
  constructor(
    readonly workspace: string,
    readonly options: SandboxOptions,
  ) {}

  async preflight(signal: AbortSignal): Promise<void> {
    let result: ShellResult;
    try {
      result = await this.run("true", signal);
    } catch (error) {
      if (error instanceof SandboxCancelledError) throw error;
      throw new SandboxUnavailableError(`Bubblewrap preflight failed: ${message(error)}`);
    }
    if (result.timedOut || result.exitCode !== 0) {
      const detail = result.stderr.trim() || `exit code ${result.exitCode}`;
      throw new SandboxUnavailableError(`Bubblewrap preflight failed: ${detail}`);
    }
  }

  run(command: string, signal: AbortSignal): Promise<ShellResult> {
    if (command.trim() === "") return Promise.reject(new Error("shell command is empty"));
    if (signal.aborted) return Promise.reject(new SandboxCancelledError("sandbox cancelled"));

    const args = buildBubblewrapArgs(
      this.workspace,
      this.options.shellPath,
      command,
      this.options.surfaceCommand,
    );
    const child = spawn(this.options.bwrapPath, args, {
      detached: true,
      env: { PATH: "/usr/bin:/bin" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    return collectChild(child, signal, this.options.timeoutMs, this.options.maxOutputBytes);
  }
}

export function buildBubblewrapArgs(
  workspace: string,
  shellPath: string,
  command: string,
  surfaceCommand?: SurfaceCommandMount,
): string[] {
  const path = surfaceCommand === undefined ? sandboxPath : `/run/ayati/bin:${sandboxPath}`;
  const args = [
    "--unshare-all",
    "--unshare-user",
    "--disable-userns",
    "--die-with-parent",
    "--new-session",
    "--hostname",
    "ayati",
    "--cap-drop",
    "ALL",
    "--clearenv",
    "--setenv",
    "PATH",
    path,
    "--setenv",
    "HOME",
    "/home/agent",
    "--setenv",
    "USER",
    "agent",
    "--setenv",
    "LOGNAME",
    "agent",
    "--setenv",
    "LANG",
    "C.UTF-8",
    "--setenv",
    "LC_ALL",
    "C.UTF-8",
    "--setenv",
    "TMPDIR",
    "/tmp",
    "--ro-bind",
    "/usr",
    "/usr",
  ];

  for (const path of ["/bin", "/sbin", "/lib", "/lib64"]) {
    addSystemPath(args, path);
  }

  args.push(
    "--proc",
    "/proc",
    "--dev",
    "/dev",
    "--tmpfs",
    "/tmp",
    "--tmpfs",
    "/run",
    "--dir",
    "/etc",
    "--dir",
    "/home",
    "--dir",
    "/home/agent",
    "--dir",
    "/workspace",
  );

  if (surfaceCommand !== undefined) {
    args.push(
      "--dir",
      "/run/ayati",
      "--ro-bind",
      surfaceCommand.binRoot,
      "/run/ayati/bin",
      "--ro-bind",
      surfaceCommand.nodePath,
      "/run/ayati/node",
      "--ro-bind",
      surfaceCommand.modulePath,
      "/run/ayati/surface-command.js",
      "--bind",
      surfaceCommand.controlRoot,
      "/run/ayati/control",
      "--setenv",
      "AYATI_SURFACE_OUTBOX",
      "/run/ayati/control/outbox",
    );
  }

  args.push("--bind", workspace, "/workspace");
  args.push(
    "--chdir",
    "/workspace",
    "--",
    shellPath,
    "-lc",
    command,
  );
  return args;
}

function addSystemPath(args: string[], path: string): void {
  try {
    const info = lstatSync(path);
    if (info.isSymbolicLink()) {
      args.push("--symlink", readlinkSync(path), path);
    } else {
      args.push("--ro-bind", path, path);
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT") throw error;
  }
}

function collectChild(
  child: ChildProcess,
  signal: AbortSignal,
  timeoutMs: number,
  maxOutputBytes: number,
): Promise<ShellResult> {
  const stdout = new BoundedCapture(maxOutputBytes);
  const stderr = new BoundedCapture(maxOutputBytes);
  child.stdout?.on("data", (chunk: Buffer) => stdout.append(chunk));
  child.stderr?.on("data", (chunk: Buffer) => stderr.append(chunk));
  const started = performance.now();

  return new Promise((resolve, reject) => {
    let settled = false;
    let timedOut = false;
    let cancelled = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killProcessGroup(child);
    }, timeoutMs);
    timer.unref();

    const abort = (): void => {
      cancelled = true;
      killProcessGroup(child);
    };
    signal.addEventListener("abort", abort, { once: true });

    const cleanup = (): void => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
    };
    child.once("error", (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    });
    child.once("close", (code, processSignal) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (cancelled) {
        reject(new SandboxCancelledError("sandbox cancelled"));
        return;
      }
      resolve({
        stdout: stdout.text(),
        stderr: stderr.text(),
        exitCode: timedOut ? 124 : (code ?? signalExitCode(processSignal)),
        durationMs: Math.round(performance.now() - started),
        timedOut,
        ...(processSignal === null ? {} : { signal: processSignal }),
        stdoutTruncated: stdout.truncated,
        stderrTruncated: stderr.truncated,
        stdoutBytes: stdout.bytes,
        stderrBytes: stderr.bytes,
      });
    });
  });
}

function killProcessGroup(child: ChildProcess): void {
  if (child.pid === undefined) return;
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") child.kill("SIGKILL");
  }
}

function signalExitCode(signal: NodeJS.Signals | null): number {
  if (signal === null) return 1;
  const number = osConstants.signals[signal];
  return typeof number === "number" ? 128 + number : 1;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

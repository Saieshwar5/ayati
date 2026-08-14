import type {
  ShellResult,
  ShellRunner,
  SurfaceCheckpoint,
  SurfacePresentationObserver,
} from "./types.js";
import type { SurfaceWorkspace } from "./surface-workspace.js";

export class ValidatedSurfaceShell implements ShellRunner {
  constructor(
    private readonly delegate: ShellRunner,
    private readonly workspace: SurfaceWorkspace,
  ) {}

  async run(
    command: string,
    signal: AbortSignal,
    onSurfacePresented?: SurfacePresentationObserver,
  ): Promise<ShellResult> {
    await this.workspace.prepareCommand();
    const checkpoints: SurfaceCheckpoint[] = [];
    const monitor = this.workspace.monitor(async (checkpoint) => {
      checkpoints.push(checkpoint);
      if (checkpoint.status === "validated" && checkpoint.phase === "working") {
        await onSurfacePresented?.(checkpoint);
      }
    });
    let result: ShellResult;
    try {
      result = await this.delegate.run(command, signal);
    } finally {
      await monitor.finish();
    }
    let checkpoint = checkpoints.at(-1) ?? { status: "unchanged" as const };
    const succeeded = result.exitCode === 0 && !result.timedOut;
    if (!succeeded && checkpoint.status !== "unchanged") {
      checkpoint = {
        status: "invalid",
        ...(checkpoint.status === "validated" ? { mode: checkpoint.mode, phase: checkpoint.phase } : {}),
        error: "The shell command failed; its final presentation was ignored.",
      };
    } else if (checkpoint.status === "validated" && checkpoint.phase === "final") {
      await onSurfacePresented?.(checkpoint);
    }
    return { ...result, surfaceCheckpoint: checkpoint };
  }
}

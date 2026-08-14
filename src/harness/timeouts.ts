export class ModelTimeoutError extends Error {
  override name = "ModelTimeoutError";
}

export function createRunSignal(parent: AbortSignal, timeoutMs: number) {
  const controller = new AbortController();
  let timedOut = false;
  const abortFromParent = (): void => controller.abort(parent.reason);
  if (parent.aborted) abortFromParent();
  else parent.addEventListener("abort", abortFromParent, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error("run timeout reached"));
  }, timeoutMs);
  timer.unref();
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    dispose: () => {
      clearTimeout(timer);
      parent.removeEventListener("abort", abortFromParent);
    },
  };
}

export async function withTimeout<T>(
  timeoutMs: number,
  parent: AbortSignal,
  operation: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timedOut = false;
  const abortFromParent = (): void => controller.abort(parent.reason);
  if (parent.aborted) abortFromParent();
  else parent.addEventListener("abort", abortFromParent, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error("model timeout reached"));
  }, timeoutMs);
  timer.unref();
  try {
    return await operation(controller.signal);
  } catch (error) {
    if (timedOut) throw new ModelTimeoutError("model timeout reached");
    throw error;
  } finally {
    clearTimeout(timer);
    parent.removeEventListener("abort", abortFromParent);
  }
}

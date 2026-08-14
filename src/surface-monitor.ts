import { watch, type FSWatcher } from "node:fs";

export interface PresentationMonitor {
  finish(): Promise<void>;
}

export function startPresentationMonitor(
  directory: string,
  drain: () => Promise<void>,
): PresentationMonitor {
  let queue = Promise.resolve();
  let failure: unknown;
  let watcher: FSWatcher | undefined;

  const schedule = (): void => {
    queue = queue.then(drain).catch((error: unknown) => {
      failure ??= error;
    });
  };
  watcher = watch(directory, schedule);
  schedule();

  return {
    finish: async () => {
      watcher?.close();
      watcher = undefined;
      schedule();
      await queue;
      schedule();
      await queue;
      if (failure !== undefined) throw failure;
    },
  };
}

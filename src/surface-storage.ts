import { randomUUID } from "node:crypto";
import { cp, mkdir, readdir, rename, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

export async function spaceIds(root: string): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink())
    .map((entry) => entry.name)
    .filter((id) => /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(id))
    .sort();
}

export async function atomicReplaceDirectory(source: string, target: string): Promise<void> {
  const parent = dirname(target);
  const name = basename(target);
  const next = join(parent, `.${name}-next-${randomUUID()}`);
  const previous = join(parent, `.${name}-previous-${randomUUID()}`);
  await mkdir(parent, { recursive: true });
  await cp(source, next, { recursive: true });
  let hadPrevious = true;
  try {
    await rename(target, previous);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    hadPrevious = false;
  }
  try {
    await rename(next, target);
  } catch (error) {
    if (hadPrevious) await rename(previous, target);
    throw error;
  }
  if (hadPrevious) await rm(previous, { recursive: true, force: true });
}

export function titleFromId(id: string): string {
  return id.split("-").map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
}

export function compactSurfaceError(error: unknown): string {
  const processError = error as { message?: unknown; stdout?: unknown; stderr?: unknown };
  const details = [processError.message, processError.stderr, processError.stdout]
    .filter((value): value is string | Uint8Array => typeof value === "string" || value instanceof Uint8Array)
    .map((value) => String(value).trim())
    .filter(Boolean);
  return (details.length > 0 ? details.join("\n") : String(error))
    .replace(/\s+/g, " ").trim().slice(0, 4_000) || "Surface validation failed.";
}

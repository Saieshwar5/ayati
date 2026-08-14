import {
  chmod,
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  hashDirectory,
  readSpaceDocumentMetadata,
  readSurfaceManifest,
  validatePlainSurface,
} from "./surface-files.js";
import { startPresentationMonitor, type PresentationMonitor } from "./surface-monitor.js";
import { parsePresentationRequest, type PresentationRequest } from "./surface-protocol.js";
import {
  atomicReplaceDirectory,
  compactSurfaceError,
  spaceIds,
  titleFromId,
} from "./surface-storage.js";
import type {
  SurfaceCheckpoint,
  ValidatedPermanentSurface,
} from "./types.js";

export interface SurfaceSpace {
  id: string;
  title: string;
  summary: string;
}

export interface SpaceChange {
  presentation: ValidatedPermanentSurface;
  spaces: SurfaceSpace[];
}

export interface SurfaceWorkspaceOptions {
  surfaceRoot: string;
  baseUrl?: string;
  preferredSpaceId?: string;
}

interface PermanentArtifact {
  mode: "permanent";
  spaceId: string;
  revision: number;
  url: string;
}

interface SpaceLocation {
  directory: string;
  finalized: boolean;
}

export class SurfaceWorkspace {
  readonly root: string;
  readonly draftSource: string;
  readonly draftBundleRoot: string;
  readonly draftScratchRoot: string;
  readonly versionsRoot: string;
  readonly controlRoot: string;
  readonly outboxRoot: string;
  readonly commandBinRoot: string;
  readonly commandModulePath = fileURLToPath(new URL("./surface-command.js", import.meta.url));
  initialPresentation!: ValidatedPermanentSurface;

  readonly #spacesRoot: string;
  readonly #spaceIndexPath: string;
  readonly #artifacts = new Map<string, PermanentArtifact>();
  readonly #latestArtifacts = new Map<string, PermanentArtifact>();
  readonly #spaceLocations = new Map<string, SpaceLocation>();
  #activeSpaceId = "";
  #nextRevision = 1;

  private constructor(
    surfaceRoot: string,
    root: string,
    private readonly baseUrl: string,
  ) {
    this.root = root;
    this.draftSource = join(root, "workspace");
    this.draftBundleRoot = join(this.draftSource, "bundle");
    this.draftScratchRoot = join(this.draftSource, "scratch");
    this.versionsRoot = join(root, "versions");
    this.controlRoot = join(root, "control");
    this.outboxRoot = join(this.controlRoot, "outbox");
    this.commandBinRoot = join(root, "bin");
    this.#spacesRoot = join(surfaceRoot, "spaces");
    this.#spaceIndexPath = join(this.#spacesRoot, ".ayati-index.json");
  }

  get activeSpaceId(): string {
    return this.#activeSpaceId;
  }

  static async create(options: SurfaceWorkspaceOptions): Promise<SurfaceWorkspace> {
    const surfaceRoot = await realpath(options.surfaceRoot);
    const root = await mkdtemp(join(tmpdir(), "ayati-surface-"));
    const workspace = new SurfaceWorkspace(
      surfaceRoot,
      root,
      (options.baseUrl ?? "http://127.0.0.1:5173").replace(/\/$/, ""),
    );
    await workspace.#initialize(options.preferredSpaceId);
    return workspace;
  }

  async #initialize(preferredSpaceId: string | undefined): Promise<void> {
    await Promise.all([
      mkdir(this.outboxRoot, { recursive: true, mode: 0o700 }),
      mkdir(this.commandBinRoot, { recursive: true, mode: 0o700 }),
      mkdir(this.versionsRoot, { recursive: true, mode: 0o700 }),
    ]);
    const wrapper = join(this.commandBinRoot, "ayati-surface");
    await writeFile(
      wrapper,
      "#!/bin/sh\nexec /run/ayati/node /run/ayati/surface-command.js \"$@\"\n",
      { encoding: "utf8", mode: 0o700 },
    );
    await chmod(wrapper, 0o700);

    await this.#loadSpaceIndex();
    const spaces = [...this.#spaceLocations.keys()].sort();
    if (spaces.length === 0) throw new Error("surface/spaces must contain at least one user-created space");
    const preferred = preferredSpaceId !== undefined && this.#spaceLocations.has(preferredSpaceId)
      ? preferredSpaceId
      : spaces.includes("home") ? "home" : spaces[0]!;
    const ordered = [preferred, ...spaces.filter((id) => id !== preferred)];
    this.#activeSpaceId = preferred;

    for (const id of ordered) {
      const source = this.#spacePath(id);
      await validatePlainSurface(source);
      const artifact = await this.#saveRevision(id, source);
      this.#latestArtifacts.set(id, artifact);
      if (id === preferred) {
        this.initialPresentation = {
          status: "validated",
          ...artifact,
          phase: "final",
          reused: false,
        };
      }
    }
    await this.beginRun();
  }

  async beginRun(): Promise<void> {
    await rm(this.draftSource, { recursive: true, force: true });
    await mkdir(this.draftScratchRoot, { recursive: true, mode: 0o700 });
    await cp(this.#spacePath(this.#activeSpaceId), this.draftBundleRoot, { recursive: true });
    await this.prepareCommand();
  }

  async prepareCommand(): Promise<void> {
    await rm(this.outboxRoot, { recursive: true, force: true });
    await mkdir(this.outboxRoot, { recursive: true, mode: 0o700 });
  }

  monitor(listener: (checkpoint: SurfaceCheckpoint) => Promise<void>): PresentationMonitor {
    return startPresentationMonitor(this.outboxRoot, async () => {
      for (const name of (await readdir(this.outboxRoot)).filter((item) => item.endsWith(".json")).sort()) {
        const path = join(this.outboxRoot, name);
        let checkpoint: SurfaceCheckpoint;
        try {
          const info = await lstat(path);
          if (!info.isFile() || info.isSymbolicLink() || info.size > 768 * 1024) {
            throw new Error("surface presentation request must be a bounded regular file");
          }
          checkpoint = await this.present(parsePresentationRequest(await readFile(path, "utf8")));
        } catch (error) {
          checkpoint = { status: "invalid", error: compactSurfaceError(error) };
        } finally {
          await rm(path, { force: true });
        }
        await listener(checkpoint);
      }
    });
  }

  async present(request: PresentationRequest): Promise<SurfaceCheckpoint> {
    try {
      if (request.path !== "/workspace/bundle") {
        throw new Error("the agent can publish only the selected /workspace/bundle");
      }
      const target = await this.#validatedDraftBundle();
      await validatePlainSurface(target);
      if (request.phase === "final" && !this.#spaceLocation(this.#activeSpaceId).finalized) {
        await this.#validateInitialMetadata(target);
      }
      const key = `${this.#activeSpaceId}:${await hashDirectory(target)}`;
      const cached = this.#artifacts.get(key);
      if (cached !== undefined) {
        return { status: "validated", phase: request.phase, reused: true, ...cached };
      }
      const artifact = await this.#saveRevision(this.#activeSpaceId, target);
      return { status: "validated", phase: request.phase, reused: false, ...artifact };
    } catch (error) {
      return {
        status: "invalid",
        mode: "permanent",
        phase: request.phase,
        error: compactSurfaceError(error),
      };
    }
  }

  async commit(presentation: ValidatedPermanentSurface): Promise<void> {
    if (presentation.phase !== "final") {
      throw new Error("only a final permanent surface can be committed");
    }
    if (presentation.spaceId !== this.#activeSpaceId) {
      throw new Error("the agent cannot commit a space that the user did not select");
    }
    const source = this.#versionPath(presentation.spaceId, presentation.revision);
    const location = this.#spaceLocation(presentation.spaceId);
    const previousTarget = join(this.#spacesRoot, location.directory);
    if (location.finalized) {
      await atomicReplaceDirectory(source, previousTarget);
    } else {
      const metadata = await this.#validateInitialMetadata(source);
      const directory = await this.#availableDirectoryName(
        spaceIdFromTitle(metadata.title),
        location.directory,
      );
      const target = join(this.#spacesRoot, directory);
      await atomicReplaceDirectory(source, target);
      if (target !== previousTarget) await rm(previousTarget, { recursive: true, force: true });
      location.directory = directory;
      location.finalized = true;
      await this.#writeSpaceIndex();
    }
    this.#latestArtifacts.set(presentation.spaceId, {
      mode: "permanent",
      spaceId: presentation.spaceId,
      revision: presentation.revision,
      url: presentation.url,
    });
  }

  async createSpace(): Promise<SpaceChange> {
    const { title, id, target } = await this.#reserveUntitledSpace();
    const previousSpaceId = this.#activeSpaceId;
    try {
      await writeSpaceScaffold(target, title);
      await validatePlainSurface(target);
      this.#spaceLocations.set(id, { directory: id, finalized: false });
      await this.#writeSpaceIndex();
      const artifact = await this.#saveRevision(id, target);
      this.#latestArtifacts.set(id, artifact);
      this.#activeSpaceId = id;
      await this.beginRun();
      return {
        presentation: { status: "validated", ...artifact, phase: "final", reused: false },
        spaces: await this.listSpaces(),
      };
    } catch (error) {
      this.#latestArtifacts.delete(id);
      this.#spaceLocations.delete(id);
      this.#activeSpaceId = previousSpaceId;
      await rm(target, { recursive: true, force: true });
      await this.#writeSpaceIndex().catch(() => {});
      await this.beginRun().catch(() => {});
      throw error;
    }
  }

  async #reserveUntitledSpace(): Promise<{ title: string; id: string; target: string }> {
    for (let index = 1; index <= 10_000; index++) {
      const title = index === 1 ? "Untitled space" : `Untitled space ${index}`;
      const id = spaceIdFromTitle(title);
      if (this.#spaceLocations.has(id)) continue;
      const target = join(this.#spacesRoot, id);
      try {
        await mkdir(target, { mode: 0o700 });
        return { title, id, target };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
    }
    throw new Error("Too many untitled spaces exist.");
  }

  async selectSpace(spaceId: string): Promise<SpaceChange> {
    const id = normalizeSpaceId(spaceId);
    const artifact = this.#latestArtifacts.get(id);
    if (artifact === undefined) throw new Error("The selected space does not exist.");
    if (id === this.#activeSpaceId) {
      return {
        presentation: { status: "validated", ...artifact, phase: "final", reused: true },
        spaces: await this.listSpaces(),
      };
    }
    const previousSpaceId = this.#activeSpaceId;
    this.#activeSpaceId = id;
    try {
      await this.beginRun();
    } catch (error) {
      this.#activeSpaceId = previousSpaceId;
      await this.beginRun().catch(() => {});
      throw error;
    }
    return {
      presentation: { status: "validated", ...artifact, phase: "final", reused: true },
      spaces: await this.listSpaces(),
    };
  }

  async listSpaces(): Promise<SurfaceSpace[]> {
    const ids = [...this.#spaceLocations.keys()].sort();
    return Promise.all(ids.map(async (id) => this.#spaceSummary(id, this.#spacePath(id))));
  }

  async catalog(): Promise<SurfaceSpace[]> {
    return [await this.#spaceSummary(this.#activeSpaceId, this.draftBundleRoot)];
  }

  async close(): Promise<void> {
    await rm(this.root, { recursive: true, force: true });
  }

  async #validatedDraftBundle(): Promise<string> {
    const expected = resolve(this.draftBundleRoot);
    const target = await realpath(expected);
    if (target !== expected || !(await lstat(target)).isDirectory()) {
      throw new Error("/workspace/bundle must remain a real directory");
    }
    return target;
  }

  async #saveRevision(spaceId: string, source: string): Promise<PermanentArtifact> {
    const revision = this.#nextRevision++;
    const destination = this.#versionPath(spaceId, revision);
    await mkdir(dirname(destination), { recursive: true });
    await cp(source, destination, { recursive: true });
    const artifact = this.#artifact(spaceId, revision);
    this.#artifacts.set(`${spaceId}:${await hashDirectory(source)}`, artifact);
    return artifact;
  }

  async #spaceSummary(id: string, root: string): Promise<SurfaceSpace> {
    const manifest = await readSurfaceManifest(root);
    return { id, title: manifest.title ?? titleFromId(id), summary: manifest.summary ?? "" };
  }

  async #validateInitialMetadata(root: string): Promise<{ title: string; summary?: string }> {
    const [metadata, manifest] = await Promise.all([
      readSpaceDocumentMetadata(root),
      readSurfaceManifest(root),
    ]);
    if (manifest.title !== metadata.title) {
      throw new Error("index.html ayati-space-title metadata must match surface.json title");
    }
    if (metadata.summary !== undefined && manifest.summary !== metadata.summary) {
      throw new Error("index.html ayati-space-summary metadata must match surface.json summary");
    }
    return metadata;
  }

  async #availableDirectoryName(requested: string, current: string): Promise<string> {
    const reserved = new Set(
      [...this.#spaceLocations.values()]
        .map((location) => location.directory)
        .filter((directory) => directory !== current),
    );
    for (let index = 1; index <= 10_000; index++) {
      const suffix = index === 1 ? "" : `-${index}`;
      const stem = requested.slice(0, 64 - suffix.length).replace(/-+$/g, "");
      const candidate = `${stem}${suffix}`;
      if (reserved.has(candidate)) continue;
      if (candidate === current) return candidate;
      try {
        await lstat(join(this.#spacesRoot, candidate));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return candidate;
        throw error;
      }
    }
    throw new Error("Too many spaces use this name.");
  }

  #spaceLocation(spaceId: string): SpaceLocation {
    const location = this.#spaceLocations.get(spaceId);
    if (location === undefined) throw new Error("The selected space does not exist.");
    return location;
  }

  #spacePath(spaceId: string): string {
    return join(this.#spacesRoot, this.#spaceLocation(spaceId).directory);
  }

  async #loadSpaceIndex(): Promise<void> {
    const directories = await spaceIds(this.#spacesRoot);
    let stored: Record<string, SpaceLocation> = {};
    try {
      const value = JSON.parse(await readFile(this.#spaceIndexPath, "utf8")) as unknown;
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Error("space index must contain an object");
      }
      const record = value as { version?: unknown; spaces?: unknown };
      if (record.version !== 1 || typeof record.spaces !== "object" || record.spaces === null || Array.isArray(record.spaces)) {
        throw new Error("space index has an unsupported format");
      }
      stored = record.spaces as Record<string, SpaceLocation>;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }

    const claimed = new Set<string>();
    for (const [id, location] of Object.entries(stored)) {
      const normalizedId = normalizeSpaceId(id);
      if (typeof location !== "object" || location === null) throw new Error("space index entry is invalid");
      const directory = normalizeSpaceId(location.directory);
      if (typeof location.finalized !== "boolean") throw new Error("space index entry is invalid");
      if (!directories.includes(directory)) continue;
      if (claimed.has(directory)) throw new Error("space index maps more than one space to a directory");
      claimed.add(directory);
      this.#spaceLocations.set(normalizedId, { directory, finalized: location.finalized });
    }
    for (const directory of directories) {
      if (claimed.has(directory)) continue;
      if (this.#spaceLocations.has(directory)) throw new Error("space index contains a conflicting space ID");
      this.#spaceLocations.set(directory, {
        directory,
        finalized: true,
      });
    }
  }

  async #writeSpaceIndex(): Promise<void> {
    const spaces = Object.fromEntries(
      [...this.#spaceLocations.entries()].sort(([left], [right]) => left.localeCompare(right)),
    );
    const temporary = `${this.#spaceIndexPath}.next-${randomUUID()}`;
    await writeFile(temporary, `${JSON.stringify({ version: 1, spaces }, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    await rename(temporary, this.#spaceIndexPath);
  }

  #artifact(spaceId: string, revision: number): PermanentArtifact {
    return {
      mode: "permanent",
      spaceId,
      revision,
      url: `${this.baseUrl}/__ayati/spaces/${spaceId}/${revision}/index.html`,
    };
  }

  #versionPath(spaceId: string, revision: number): string {
    return join(this.versionsRoot, spaceId, String(revision));
  }
}

export interface SurfaceController {
  beginRun(): Promise<void>;
  commit(presentation: ValidatedPermanentSurface): Promise<void>;
  catalog(): Promise<SurfaceSpace[]>;
  listSpaces(): Promise<SurfaceSpace[]>;
  createSpace(): Promise<SpaceChange>;
  selectSpace(spaceId: string): Promise<SpaceChange>;
}

function spaceIdFromTitle(title: string): string {
  const id = title.normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/g, "");
  if (id === "") throw new Error("Space name must contain at least one letter or number.");
  return id;
}

function normalizeSpaceId(value: string): string {
  const id = value.trim();
  if (!/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(id)) {
    throw new Error("Space ID is invalid.");
  }
  return id;
}

async function writeSpaceScaffold(root: string, title: string): Promise<void> {
  const safeTitle = escapeHtml(title);
  await Promise.all([
    writeFile(
      join(root, "surface.json"),
      `${JSON.stringify({ title, summary: "Waiting for its first direction." }, null, 2)}\n`,
      { encoding: "utf8", mode: 0o600 },
    ),
    writeFile(join(root, "index.html"), `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="ayati-space-title" content="${safeTitle}">
    <meta name="ayati-space-summary" content="Waiting for its first direction.">
    <title>${safeTitle}</title>
    <link rel="stylesheet" href="./styles.css">
  </head>
  <body>
    <main class="space-shell">
      <section class="space-view" data-view="home">
        <span>Ayati space</span>
        <h1>${safeTitle}</h1>
        <p>This WebBundle is ready for your first direction.</p>
        <button
          type="button"
          data-ayati-action="chat.open"
          data-ayati-id="first-direction"
          data-ayati-context="The user is giving this new space its first direction"
          data-ayati-placeholder="What should Ayati create in this space?"
        >Start with a direction</button>
        <button
          type="button"
          data-ayati-action="agent.request"
          data-ayati-id="suggest-first-experience"
          data-ayati-request="Create a useful interactive starting experience for this new space."
          data-ayati-context="The user selected the suggested first step in a new space"
        >Suggest a starting experience</button>
      </section>
    </main>
    <script src="./app.js"></script>
  </body>
</html>
`, { encoding: "utf8", mode: 0o600 }),
    writeFile(join(root, "styles.css"), `:root { color: #292838; background: #f7f7f4; font-family: Inter, ui-sans-serif, system-ui, sans-serif; }
* { box-sizing: border-box; }
body { min-height: 100vh; margin: 0; }
.space-shell { display: grid; min-height: 100vh; place-items: center; padding: 32px; }
.space-view { max-width: 620px; text-align: center; }
.space-view > span { color: #7771c3; font-size: 11px; font-weight: 750; letter-spacing: .14em; text-transform: uppercase; }
.space-view h1 { margin: 12px 0 8px; font-size: clamp(34px, 7vw, 76px); letter-spacing: -.045em; }
.space-view p { margin: 0; color: #74746e; font-size: 15px; line-height: 1.6; }
.space-view button { margin-top: 24px; padding: 11px 16px; border: 1px solid #d8d6ea; border-radius: 999px; color: #393654; background: white; cursor: pointer; font: inherit; font-weight: 700; }
.space-view button:focus-visible { outline: 3px solid #c9c5f1; outline-offset: 3px; }
`, { encoding: "utf8", mode: 0o600 }),
    writeFile(join(root, "app.js"), `const route = () => location.hash.slice(1) || "/home";
const render = () => {
  const current = route();
  document.querySelectorAll("[data-view]").forEach((view) => {
    view.hidden = view.dataset.view !== current.replace(/^\\//, "");
  });
};
addEventListener("hashchange", render);
if (location.hash === "") location.replace("#/home");
else render();
`, { encoding: "utf8", mode: 0o600 }),
  ]);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  })[character] ?? character);
}

import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer, type AddressInfo } from "node:net";
import test from "node:test";
import { startSurfaceServer } from "../src/surface-server.js";
import { ValidatedSurfaceShell } from "../src/surface-shell.js";
import { SurfaceWorkspace } from "../src/surface-workspace.js";
import type { ShellResult, ShellRunner } from "../src/types.js";

test("user creates and selects spaces while the agent sees one bundle", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "ayati-spaces-test-"));
  const surfaceRoot = join(temporary, "surface");
  await createSurfaceFixture(surfaceRoot);
  const workspace = await SurfaceWorkspace.create({ surfaceRoot });

  try {
    assert.equal(workspace.initialPresentation.spaceId, "home");
    assert.equal(workspace.activeSpaceId, "home");
    assert.match(await readFile(join(workspace.draftBundleRoot, "index.html"), "utf8"), /What should we explore/);

    const created = await workspace.createSpace();
    assert.equal(created.presentation.spaceId, "untitled-space");
    assert.equal(workspace.activeSpaceId, "untitled-space");
    assert(created.spaces.some((space) => space.id === "untitled-space" && space.title === "Untitled space"));
    assert.match(await readFile(join(workspace.draftBundleRoot, "index.html"), "utf8"), /WebBundle is ready/);

    await writeFile(
      join(workspace.draftBundleRoot, "index.html"),
      "<!doctype html><html><head><title>Missing metadata</title></head><body><button type='button' data-ayati-action='chat.open' data-ayati-id='missing-title' data-ayati-context='The user is testing metadata' data-ayati-placeholder='Share a thought'>Chat</button><button type='button' data-ayati-action='agent.request' data-ayati-id='continue-metadata' data-ayati-request='Continue this metadata test.' data-ayati-context='The user selected the metadata test next step'>Continue</button></body></html>\n",
      "utf8",
    );
    const missingTitle = await workspace.present({
      mode: "permanent",
      phase: "working",
      path: "/workspace/bundle",
    });
    assert.equal(missingTitle.status, "invalid");
    if (missingTitle.status === "invalid") assert.match(missingTitle.error, /ayati-space-title/);

    const updated = "<!doctype html><html><head><title>Learning</title><meta name='ayati-space-title' content='Connected Learning'><meta content='A guided learning space.' name='ayati-space-summary'></head><body><nav><a href='#/home'>Home</a><a href='./lesson.html'>Lesson</a></nav><main>Connected learning views</main><button type='button' data-ayati-action='chat.open' data-ayati-id='learning-thoughts' data-ayati-context='The user wants to discuss connected learning' data-ayati-placeholder='What would you like to explore?'>Share a thought</button><button type='button' data-ayati-action='agent.request' data-ayati-id='start-learning' data-ayati-request='Create the first interactive lesson.' data-ayati-context='The user selected the suggested next learning step'>Start the first lesson</button></body></html>\n";
    await writeFile(join(workspace.draftBundleRoot, "index.html"), updated, "utf8");
    await writeFile(
      join(workspace.draftBundleRoot, "surface.json"),
      `${JSON.stringify({ title: "Connected Learning", summary: "A guided learning space." })}\n`,
      "utf8",
    );
    await writeFile(
      join(workspace.draftBundleRoot, "lesson.html"),
      "<!doctype html><html><head><title>Lesson</title></head><body><main>Lesson without chat</main></body></html>\n",
      "utf8",
    );
    const missingPageTrigger = await workspace.present({
      mode: "permanent",
      phase: "working",
      path: "/workspace/bundle",
    });
    assert.equal(missingPageTrigger.status, "invalid");
    if (missingPageTrigger.status === "invalid") assert.match(missingPageTrigger.error, /lesson\.html.*chat\.open/);
    await writeFile(
      join(workspace.draftBundleRoot, "lesson.html"),
      "<!doctype html><html><head><title>Lesson</title></head><body><main>Connected lesson</main><button type='button' data-ayati-action='chat.open' data-ayati-id='lesson-thoughts' data-ayati-context='The user wants to discuss this lesson' data-ayati-placeholder='What are your thoughts about this lesson?'>Discuss this lesson</button><button type='button' data-ayati-action='agent.request' data-ayati-id='practice-lesson' data-ayati-request='Create a short practice activity for this lesson.' data-ayati-context='The user selected practice as the next lesson step'>Practice</button></body></html>\n",
      "utf8",
    );
    const missingPreviousRoute = await workspace.present({
      mode: "permanent",
      phase: "working",
      path: "/workspace/bundle",
    });
    assert.equal(missingPreviousRoute.status, "invalid");
    if (missingPreviousRoute.status === "invalid") assert.match(missingPreviousRoute.error, /lesson\.html.*navigation="previous"/);
    await writeFile(
      join(workspace.draftBundleRoot, "lesson.html"),
      "<!doctype html><html><head><title>Lesson</title></head><body><a data-ayati-navigation='previous' href='./missing.html'>Previous</a><main>Connected lesson</main><button type='button' data-ayati-action='chat.open' data-ayati-id='lesson-thoughts' data-ayati-context='The user wants to discuss this lesson' data-ayati-placeholder='What are your thoughts about this lesson?'>Discuss this lesson</button><button type='button' data-ayati-action='agent.request' data-ayati-id='practice-lesson' data-ayati-request='Create a short practice activity for this lesson.' data-ayati-context='The user selected practice as the next lesson step'>Practice</button></body></html>\n",
      "utf8",
    );
    const brokenPreviousRoute = await workspace.present({
      mode: "permanent",
      phase: "working",
      path: "/workspace/bundle",
    });
    assert.equal(brokenPreviousRoute.status, "invalid");
    if (brokenPreviousRoute.status === "invalid") assert.match(brokenPreviousRoute.error, /lesson\.html.*does not resolve/);
    await writeFile(
      join(workspace.draftBundleRoot, "lesson.html"),
      "<!doctype html><html><head><title>Lesson</title></head><body><a data-ayati-navigation='previous' href='%2e%2e/outside.html'>Previous</a><main>Connected lesson</main><button type='button' data-ayati-action='chat.open' data-ayati-id='lesson-thoughts' data-ayati-context='The user wants to discuss this lesson' data-ayati-placeholder='What are your thoughts about this lesson?'>Discuss this lesson</button><button type='button' data-ayati-action='agent.request' data-ayati-id='practice-lesson' data-ayati-request='Create a short practice activity for this lesson.' data-ayati-context='The user selected practice as the next lesson step'>Practice</button></body></html>\n",
      "utf8",
    );
    const escapingPreviousRoute = await workspace.present({
      mode: "permanent",
      phase: "working",
      path: "/workspace/bundle",
    });
    assert.equal(escapingPreviousRoute.status, "invalid");
    if (escapingPreviousRoute.status === "invalid") assert.match(escapingPreviousRoute.error, /inside the Space/);
    await writeFile(
      join(workspace.draftBundleRoot, "lesson.html"),
      "<!doctype html><html><head><title>Lesson</title></head><body><a data-ayati-navigation='previous' href='./index.html'>← Previous</a><main>Connected lesson</main><button type='button' data-ayati-action='chat.open' data-ayati-id='lesson-thoughts' data-ayati-context='The user wants to discuss this lesson' data-ayati-placeholder='What are your thoughts about this lesson?'>Discuss this lesson</button></body></html>\n",
      "utf8",
    );
    const missingNextStep = await workspace.present({
      mode: "permanent",
      phase: "working",
      path: "/workspace/bundle",
    });
    assert.equal(missingNextStep.status, "invalid");
    if (missingNextStep.status === "invalid") assert.match(missingNextStep.error, /lesson\.html.*agent\.request/);
    await writeFile(
      join(workspace.draftBundleRoot, "lesson.html"),
      "<!doctype html><html><head><title>Lesson</title></head><body><a data-ayati-navigation='previous' href='./index.html'>← Previous</a><main>Connected lesson</main><button type='button' data-ayati-action='chat.open' data-ayati-id='lesson-thoughts' data-ayati-context='The user wants to discuss this lesson' data-ayati-placeholder='What are your thoughts about this lesson?'>Discuss this lesson</button><button type='button' data-ayati-action='agent.request' data-ayati-id='practice-lesson' data-ayati-request='Create a short practice activity for this lesson.' data-ayati-context='The user selected practice as the next lesson step'>Practice</button></body></html>\n",
      "utf8",
    );
    const checkpoint = await workspace.present({
      mode: "permanent",
      phase: "final",
      path: "/workspace/bundle",
    });
    assert(checkpoint.status === "validated" && checkpoint.mode === "permanent");
    await workspace.commit(checkpoint);
    assert.match(
      await readFile(join(surfaceRoot, "spaces", "connected-learning", "index.html"), "utf8"),
      /Connected learning views/,
    );
    await assert.rejects(readFile(join(surfaceRoot, "spaces", "untitled-space", "index.html"), "utf8"));
    assert((await workspace.listSpaces()).some((space) => (
      space.id === "untitled-space"
        && space.title === "Connected Learning"
        && space.summary === "A guided learning space."
    )));

    const rejected = await workspace.present({
      mode: "permanent",
      phase: "final",
      path: "/workspace/surfaces/another-space",
    });
    assert.equal(rejected.status, "invalid");
    if (rejected.status === "invalid") assert.match(rejected.error, /selected \/workspace\/bundle/);

    const selected = await workspace.selectSpace("home");
    assert.equal(selected.presentation.spaceId, "home");
    assert.equal(workspace.activeSpaceId, "home");
    assert.match(await readFile(join(workspace.draftBundleRoot, "index.html"), "utf8"), /What should we explore/);

    const second = await workspace.createSpace();
    assert.equal(second.presentation.spaceId, "untitled-space-2");
    assert(second.spaces.some((space) => space.title === "Untitled space 2"));

    await writeFile(join(workspace.draftBundleRoot, "index.html"), updated, "utf8");
    await writeFile(
      join(workspace.draftBundleRoot, "surface.json"),
      `${JSON.stringify({ title: "Connected Learning", summary: "A guided learning space." })}\n`,
      "utf8",
    );
    const duplicateName = await workspace.present({
      mode: "permanent",
      phase: "final",
      path: "/workspace/bundle",
    });
    assert(duplicateName.status === "validated" && duplicateName.mode === "permanent");
    await workspace.commit(duplicateName);
    assert.match(
      await readFile(join(surfaceRoot, "spaces", "connected-learning-2", "index.html"), "utf8"),
      /Connected learning views/,
    );
  } finally {
    await workspace.close();
  }

  const restored = await SurfaceWorkspace.create({
    surfaceRoot,
    preferredSpaceId: "untitled-space",
  });
  try {
    assert.equal(restored.initialPresentation.spaceId, "untitled-space");
    assert.match(await readFile(join(restored.draftBundleRoot, "index.html"), "utf8"), /Connected learning views/);
  } finally {
    await restored.close();
    await rm(temporary, { recursive: true, force: true });
  }
});

test("selected bundle supports staged publication, immutable serving, and validation", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "ayati-surface-test-"));
  const surfaceRoot = join(temporary, "surface");
  await createSurfaceFixture(surfaceRoot);
  const workspace = await SurfaceWorkspace.create({ surfaceRoot });
  const homeSource = join(surfaceRoot, "spaces", "home");
  let surfaceServer: Awaited<ReturnType<typeof startSurfaceServer>> | undefined;
  let phase: "working" | "final" = "working";
  let presentationObserved = false;
  let observedDuringCommand = false;

  const delegate: ShellRunner = {
    run: async (command): Promise<ShellResult> => {
      await writeFile(join(workspace.draftBundleRoot, "index.html"), command, "utf8");
      await requestPresentation(workspace.outboxRoot, {
        version: 2,
        action: "present",
        mode: "permanent",
        path: "/workspace/bundle",
        phase,
      });
      if (phase === "working") {
        await waitUntil(() => presentationObserved);
        observedDuringCommand = true;
      }
      return successfulResult();
    },
  };
  const shell = new ValidatedSurfaceShell(delegate, workspace);

  try {
    await writeFile(join(workspace.draftScratchRoot, "current-run.txt"), "discarded", "utf8");
    await workspace.beginRun();
    await assert.rejects(readFile(join(workspace.draftScratchRoot, "current-run.txt"), "utf8"));

    const validDocument = "<!doctype html><html><head><title>Test</title><meta name='ayati-space-title' content='Home'></head><body><main>Validated bundle</main><button type='button' data-ayati-action='chat.open' data-ayati-id='validated-thoughts' data-ayati-context='The user wants to discuss the validated bundle' data-ayati-placeholder='What would you like to change?'>Discuss</button><button type='button' data-ayati-action='agent.request' data-ayati-id='continue-validated' data-ayati-request='Continue improving the validated bundle.' data-ayati-context='The user selected the validated next step'>Continue</button></body></html>\n";
    const working = await shell.run(validDocument, new AbortController().signal, async () => {
      presentationObserved = true;
    });
    assert.equal(observedDuringCommand, true);
    assert(working.surfaceCheckpoint?.status === "validated");
    assert.equal(working.surfaceCheckpoint.mode, "permanent");
    assert.doesNotMatch(await readFile(join(homeSource, "index.html"), "utf8"), /Validated bundle/);

    const webPort = await freePort();
    const surfacePort = await freePort();
    surfaceServer = await startSurfaceServer({
      versionsRoot: workspace.versionsRoot,
      initialUrl: workspace.initialPresentation.url,
      webPort,
      port: surfacePort,
    });
    const address = surfaceServer.httpServer.address() as AddressInfo;
    const response = await fetchAtServer(address.port, working.surfaceCheckpoint.url);
    assert.equal(response.status, 200);
    const servedHtml = await response.text();
    assert.match(servedHtml, /ayati\.surface\.ready/);
    assert.match(servedHtml, /action==='chat\.open'/);
    assert.match(servedHtml, /agent\.request requires a trusted next-step click/);
    assert.equal(response.headers.get("cache-control"), "public, max-age=31536000, immutable");

    phase = "final";
    const final = await shell.run(validDocument, new AbortController().signal);
    assert(final.surfaceCheckpoint?.status === "validated" && final.surfaceCheckpoint.mode === "permanent");
    await workspace.commit(final.surfaceCheckpoint);
    assert.match(await readFile(join(homeSource, "index.html"), "utf8"), /Validated bundle/);

    await workspace.beginRun();
    await writeFile(join(workspace.draftBundleRoot, "surface.json"), "{\"title\":42}");
    const invalid = await workspace.present({
      mode: "permanent",
      phase: "working",
      path: "/workspace/bundle",
    });
    assert.equal(invalid.status, "invalid");
    if (invalid.status === "invalid") assert.match(invalid.error, /title must be a non-empty string/);
  } finally {
    await surfaceServer?.close();
    await workspace.close();
    await rm(temporary, { recursive: true, force: true });
  }
});

async function requestPresentation(outbox: string, request: Record<string, unknown>): Promise<void> {
  await writeFile(join(outbox, `${process.hrtime.bigint()}.json`), JSON.stringify(request), "utf8");
}

async function waitUntil(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (!condition()) {
    if (Date.now() >= deadline) throw new Error("timed out waiting for live presentation");
    await new Promise((resolveWait) => setTimeout(resolveWait, 5));
  }
}

function fetchAtServer(port: number, surfaceUrl: string): Promise<Response> {
  return fetch(`http://127.0.0.1:${port}${new URL(surfaceUrl).pathname}`);
}

function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address() as AddressInfo;
      server.close((error) => error === undefined ? resolvePort(address.port) : reject(error));
    });
  });
}

function successfulResult(): ShellResult {
  return {
    stdout: "",
    stderr: "",
    exitCode: 0,
    durationMs: 1,
    timedOut: false,
    stdoutTruncated: false,
    stderrTruncated: false,
    stdoutBytes: 0,
    stderrBytes: 0,
  };
}

async function createSurfaceFixture(surfaceRoot: string): Promise<void> {
  const spaces = join(surfaceRoot, "spaces");
  await mkdir(spaces, { recursive: true });
  await cp(resolve(process.cwd(), "surface", "spaces", "home"), join(spaces, "home"), { recursive: true });
}

import assert from "node:assert/strict";
import { readlink } from "node:fs/promises";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import {
  BubblewrapShell,
  SandboxUnavailableError,
  buildBubblewrapArgs,
} from "../src/sandbox.js";
import { SurfaceWorkspace } from "../src/surface-workspace.js";

test("Bubblewrap policy unshares networking and mounts only prepared writable roots", () => {
  const args = buildBubblewrapArgs(
    "/host/run-workspace",
    "/bin/bash",
    "pwd",
  );

  assert(args.includes("--unshare-all"));
  assert(args.includes("--unshare-user"));
  assert(args.includes("--disable-userns"));
  assert(args.includes("--new-session"));
  assert(args.includes("--die-with-parent"));
  assert(args.includes("--clearenv"));
  assert(!args.includes("--share-net"));
  assert.deepEqual(args.slice(args.indexOf("--bind"), args.indexOf("--bind") + 3), [
    "--bind", "/host/run-workspace", "/workspace",
  ]);
  assert(!args.includes("/workspace/project"));
  assert.deepEqual(args.slice(-4), ["--", "/bin/bash", "-lc", "pwd"]);
  assert.equal(args.filter((arg) => arg === "/host/run-workspace").length, 1);
});

test("Bubblewrap preflight fails closed when the executable is unavailable", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "ayati-sandbox-missing-"));
  try {
    const shell = new BubblewrapShell(workspace, {
      bwrapPath: "/definitely/missing/bwrap",
      shellPath: "/bin/bash",
      timeoutMs: 1_000,
      maxOutputBytes: 1_024,
    });
    await assert.rejects(
      shell.preflight(new AbortController().signal),
      SandboxUnavailableError,
    );
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("Bubblewrap isolates host paths, secrets, and the network namespace", async (context) => {
  const workspace = await mkdtemp(join(tmpdir(), "ayati-sandbox-"));
  const shell = new BubblewrapShell(workspace, {
    bwrapPath: "/usr/bin/bwrap",
    shellPath: "/bin/bash",
    timeoutMs: 2_000,
    maxOutputBytes: 4_096,
  });
  try {
    try {
      await shell.preflight(new AbortController().signal);
    } catch (error) {
      if (error instanceof SandboxUnavailableError) {
        context.skip(`host cannot create the required namespaces: ${error.message}`);
        return;
      }
      throw error;
    }

    process.env.AYATI_SANDBOX_TEST_SECRET = "must-not-leak";
    const hostNetworkNamespace = await readlink("/proc/self/ns/net");
    const result = await shell.run(
      "test ! -e /etc/passwd && test ! -e /home/sai-eshwar && test -z \"${AYATI_SANDBOX_TEST_SECRET:-}\" && printf safe > proof.txt && readlink /proc/self/ns/net",
      new AbortController().signal,
    );

    assert.equal(result.exitCode, 0, result.stderr);
    assert.equal(await readFile(join(workspace, "proof.txt"), "utf8"), "safe");
    assert.notEqual(result.stdout.trim(), hostNetworkNamespace);
  } finally {
    delete process.env.AYATI_SANDBOX_TEST_SECRET;
    await rm(workspace, { recursive: true, force: true });
  }
});

test("Bubblewrap timeout stops a shell process group promptly", async (context) => {
  const workspace = await mkdtemp(join(tmpdir(), "ayati-sandbox-timeout-"));
  const preflightShell = new BubblewrapShell(workspace, {
    bwrapPath: "/usr/bin/bwrap",
    shellPath: "/bin/bash",
    timeoutMs: 2_000,
    maxOutputBytes: 1_024,
  });
  try {
    try {
      await preflightShell.preflight(new AbortController().signal);
    } catch (error) {
      if (error instanceof SandboxUnavailableError) {
        context.skip(`host cannot create the required namespaces: ${error.message}`);
        return;
      }
      throw error;
    }
    const shell = new BubblewrapShell(workspace, {
      ...preflightShell.options,
      timeoutMs: 50,
    });
    const started = performance.now();
    const result = await shell.run("sleep 5 & wait", new AbortController().signal);

    assert.equal(result.timedOut, true);
    assert.equal(result.exitCode, 124);
    assert(performance.now() - started < 1_000, "sandbox process group did not stop promptly");
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("Bubblewrap exposes the trusted surface command without adding a model tool", async (context) => {
  const temporaryRoot = await mkdtemp(join(tmpdir(), "ayati-workspace-test-"));
  const workspace = await SurfaceWorkspace.create({
    surfaceRoot: resolve(process.cwd(), "surface"),
  });
  const shell = new BubblewrapShell(workspace.draftSource, {
    bwrapPath: "/usr/bin/bwrap",
    shellPath: "/bin/bash",
    timeoutMs: 2_000,
    maxOutputBytes: 4_096,
    surfaceCommand: {
      nodePath: process.execPath,
      modulePath: workspace.commandModulePath,
      binRoot: workspace.commandBinRoot,
      controlRoot: workspace.controlRoot,
    },
  });
  try {
    try {
      await shell.preflight(new AbortController().signal);
    } catch (error) {
      if (error instanceof SandboxUnavailableError) {
        context.skip(`host cannot create the required namespaces: ${error.message}`);
        return;
      }
      throw error;
    }
    await workspace.prepareCommand();
    const result = await shell.run(
      "test ! -w /run/ayati/surface-command.js && test ! -w /run/ayati/bin/ayati-surface && test ! -e /workspace/surfaces && printf active > /workspace/scratch/progress.txt && printf ephemeral > /tmp/command-only.txt && ayati-surface publish /workspace/bundle --phase working",
      new AbortController().signal,
    );

    assert.equal(result.exitCode, 0, result.stderr);
    const requests = (await readdir(workspace.outboxRoot)).filter((name) => name.endsWith(".json"));
    assert.equal(requests.length, 1);
    const request = JSON.parse(await readFile(join(workspace.outboxRoot, requests[0]!), "utf8")) as Record<string, unknown>;
    assert.deepEqual(request, {
      version: 2,
      action: "present",
      mode: "permanent",
      path: "/workspace/bundle",
      phase: "working",
    });

    await workspace.prepareCommand();
    const unsupported = await shell.run(
      "test -d /workspace/bundle && test -f /workspace/scratch/progress.txt && test ! -e /tmp/command-only.txt && ayati-surface temporary --phase final",
      new AbortController().signal,
    );
    assert.notEqual(unsupported.exitCode, 0);
    assert.match(unsupported.stderr, /publish \/workspace\/bundle/);
    assert.equal((await readdir(workspace.outboxRoot)).filter((name) => name.endsWith(".json")).length, 0);

    await workspace.beginRun();
    const nextRun = await shell.run(
      "test -d /workspace/bundle && test ! -e /workspace/scratch/progress.txt && test ! -e /workspace/surfaces",
      new AbortController().signal,
    );
    assert.equal(nextRun.exitCode, 0, nextRun.stderr);
  } finally {
    await workspace.close();
    await rm(temporaryRoot, { recursive: true, force: true });
  }
});

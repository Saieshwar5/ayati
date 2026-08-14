import assert from "node:assert/strict";
import test from "node:test";
import { parsePresentationRequest } from "../src/surface-protocol.js";

test("surface protocol accepts only the selected bundle", () => {
  assert.deepEqual(parsePresentationRequest(JSON.stringify({
    version: 2,
    action: "present",
    mode: "permanent",
    phase: "final",
    path: "/workspace/bundle",
  })), {
    mode: "permanent",
    phase: "final",
    path: "/workspace/bundle",
  });
});

test("surface protocol rejects every permanent path except the selected bundle", () => {
  assert.throws(
    () => parsePresentationRequest(JSON.stringify({
      version: 2,
      action: "present",
      mode: "permanent",
      phase: "final",
      path: "/workspace/other-space",
    })),
    /must be \/workspace\/bundle/,
  );
  assert.throws(() => parsePresentationRequest(JSON.stringify({
    version: 2,
    action: "present",
    mode: "permanent",
    phase: "later",
    path: "/workspace/bundle",
  })), /phase must be working or final/);
  assert.throws(() => parsePresentationRequest(JSON.stringify({
    version: 2,
    action: "present",
    mode: "temporary",
    phase: "final",
    html: "<!doctype html><html><head></head><body>Done</body></html>",
  })), /unknown or missing fields/);
});

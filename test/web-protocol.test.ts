import assert from "node:assert/strict";
import test from "node:test";
import { parseClientMessage } from "../src/web-protocol.js";

test("web protocol parses a semantic surface interaction", () => {
  const message = parseClientMessage(JSON.stringify({
    type: "surface.interaction",
    surfaceId: "main",
    revision: 4,
    action: "click",
    target: {
      id: "planet-earth",
      component: "PlanetCard",
      data: { planet: "Earth" },
    },
  }));

  assert.equal(message.type, "surface.interaction");
  if (message.type !== "surface.interaction") return;
  assert.equal(message.target.id, "planet-earth");
  assert.deepEqual(message.target.data, { planet: "Earth" });
});

test("web protocol rejects oversized chat input", () => {
  assert.throws(
    () => parseClientMessage(JSON.stringify({ type: "chat.send", text: "x".repeat(20_001) })),
    /exceeds 20000 characters/,
  );
});

test("web protocol rejects malformed interaction identity", () => {
  assert.throws(
    () => parseClientMessage(JSON.stringify({
      type: "surface.interaction",
      surfaceId: "main",
      revision: -1,
      action: "click",
      target: { id: "earth" },
    })),
    /revision must be a non-negative integer/,
  );
});

test("web protocol validates contextual chat triggers", () => {
  const message = parseClientMessage(JSON.stringify({
    type: "surface.interaction",
    surfaceId: "main",
    revision: 4,
    action: "chat.open",
    target: {
      id: "more-thoughts",
      component: "ChatTrigger",
      data: { context: "The user wants to add an idea", placeholder: "Share your thought…" },
    },
  }));
  assert.equal(message.type, "surface.interaction");
  if (message.type !== "surface.interaction") return;
  assert.equal(message.action, "chat.open");
  assert.deepEqual(message.target.data, {
    context: "The user wants to add an idea",
    placeholder: "Share your thought…",
  });

  assert.throws(
    () => parseClientMessage(JSON.stringify({
      type: "surface.interaction",
      surfaceId: "main",
      revision: 4,
      action: "chat.open",
      target: { id: "bad-trigger", data: { automaticMessage: "Pretend the user sent this" } },
    })),
    /unknown field/,
  );
});

test("web protocol validates bounded next-step requests", () => {
  const message = parseClientMessage(JSON.stringify({
    type: "surface.interaction",
    surfaceId: "main",
    revision: 4,
    action: "agent.request",
    target: {
      id: "fractions-practice",
      component: "NextStep",
      data: {
        request: "Create an interactive three-question fractions exercise.",
        context: "The user completed the fractions introduction.",
      },
    },
  }));
  assert.equal(message.type, "surface.interaction");
  if (message.type !== "surface.interaction") return;
  assert.deepEqual(message.target.data, {
    request: "Create an interactive three-question fractions exercise.",
    context: "The user completed the fractions introduction.",
  });

  assert.throws(
    () => parseClientMessage(JSON.stringify({
      type: "surface.interaction",
      surfaceId: "main",
      revision: 4,
      action: "agent.request",
      target: { id: "missing-context", data: { request: "Continue." } },
    })),
    /target\.data\.context/,
  );
});

test("web protocol accepts one-click space creation and manual selection", () => {
  assert.deepEqual(
    parseClientMessage(JSON.stringify({ type: "space.create" })),
    { type: "space.create" },
  );
  assert.deepEqual(
    parseClientMessage(JSON.stringify({ type: "space.select", spaceId: "go-learning" })),
    { type: "space.select", spaceId: "go-learning" },
  );
  assert.throws(
    () => parseClientMessage(JSON.stringify({ type: "space.select", spaceId: "../other" })),
    /spaceId is invalid/,
  );
});

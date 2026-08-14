import assert from "node:assert/strict";
import test from "node:test";
import { activityFromEvent, idleActivity, startActivity } from "../src/activity.js";

test("activity snapshots turn runtime evidence into truthful surface stages", () => {
  const started = startActivity(idleActivity(), "Refactor the session flow");
  assert.equal(started.stage, "understanding");
  assert.equal(started.objective, "Refactor the session flow");

  const executing = activityFromEvent(started, "tool.started", {
    step: 2,
    purpose: "Updating the session controller",
  });
  assert.equal(executing.stage, "executing");
  assert.equal(executing.title, "Updating the session controller");
  assert.equal(executing.toolCalls, 1);

  const repairing = activityFromEvent(executing, "tool.completed", {
    tool_result: {
      exit_code: 0,
      surface_checkpoint: { status: "invalid", phase: "working" },
    },
  });
  assert.equal(repairing.stage, "repairing");
  assert.equal(repairing.result, "error");

  const presented = activityFromEvent(repairing, "surface.presented", {
    phase: "working",
    revision: 2,
  });
  assert.equal(presented.stage, "presenting");
  assert.equal(presented.presentationPhase, "working");

  const completed = activityFromEvent(presented, "run.completed", {});
  assert.equal(completed.stage, "complete");
  assert.equal(completed.result, "success");
  assert.equal(completed.presentationPhase, "final");
});

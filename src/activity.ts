import type { EventType } from "./events.js";
import type { SurfaceActivity } from "./web-protocol.js";

export function idleActivity(): SurfaceActivity {
  return {
    objective: "",
    status: "idle",
    stage: "ready",
    title: "Ready for a direction",
    detail: "Ayati can express the next request through the surface.",
    eventType: "session.ready",
    step: 0,
    toolCalls: 0,
    result: null,
    presentationPhase: null,
    sequence: 0,
  };
}

export function startActivity(previous: SurfaceActivity, objective: string): SurfaceActivity {
  return {
    objective: objective.slice(0, 2_000),
    status: "working",
    stage: "understanding",
    title: "Understanding your direction",
    detail: "Choosing the clearest way to work and communicate through the surface.",
    eventType: "run.starting",
    step: 0,
    toolCalls: 0,
    result: "pending",
    presentationPhase: null,
    sequence: previous.sequence + 1,
  };
}

export function activityFromEvent(
  current: SurfaceActivity,
  type: EventType,
  fields: Record<string, unknown>,
): SurfaceActivity {
  const next = { ...current, eventType: type, sequence: current.sequence + 1 };
  switch (type) {
    case "run.started":
      return { ...next, status: "working", stage: "understanding", result: "pending" };
    case "tool.started": {
      const purpose = text(fields.purpose) || "Working through the next step";
      return {
        ...next,
        status: "working",
        stage: "executing",
        title: purpose,
        detail: "Working safely in the private workspace.",
        step: integer(fields.step, current.step),
        toolCalls: current.toolCalls + 1,
        result: "pending",
        presentationPhase: null,
      };
    }
    case "tool.completed":
      return completedToolActivity(next, fields);
    case "surface.presented": {
      const phase = fields.phase === "final" ? "final" : "working";
      return {
        ...next,
        status: "working",
        stage: "presenting",
        title: phase === "final" ? "Presenting the finished response" : "Working expression is live",
        detail: phase === "final"
          ? "The validated final surface is coming into view."
          : "Ayati is continuing the work through this live surface.",
        result: "success",
        presentationPhase: phase,
      };
    }
    case "run.completed":
      return {
        ...next,
        status: "idle",
        stage: "complete",
        title: "Done",
        detail: "The final surface is ready.",
        result: "success",
        presentationPhase: "final",
      };
    case "run.cancelled":
      return {
        ...next,
        status: "idle",
        stage: "stopped",
        title: "Stopped",
        detail: "The previous final surface remains available.",
        result: null,
      };
    case "run.failed":
    case "run.exhausted":
      return {
        ...next,
        status: "error",
        stage: "error",
        title: "This run needs attention",
        detail: "The previous final surface remains available.",
        result: "error",
      };
  }
}

export function failedActivity(current: SurfaceActivity, detail: string): SurfaceActivity {
  return {
    ...current,
    status: "error",
    stage: "error",
    title: "This run needs attention",
    detail: detail.slice(0, 500),
    eventType: "run.failed",
    result: "error",
    sequence: current.sequence + 1,
  };
}

function completedToolActivity(
  next: SurfaceActivity,
  fields: Record<string, unknown>,
): SurfaceActivity {
  const result = record(fields.tool_result);
  const checkpoint = record(result.surface_checkpoint);
  if (checkpoint.status === "invalid") {
    return {
      ...next,
      stage: "repairing",
      title: "Refining the presentation",
      detail: "A validation check found something to repair before it can be shown.",
      result: "error",
    };
  }
  if (checkpoint.status === "validated") {
    const phase = checkpoint.phase === "final" ? "final" : "working";
    return {
      ...next,
      stage: "presenting",
      title: phase === "final" ? "Preparing the final expression" : "Preparing a working expression",
      detail: checkpoint.reused === true
        ? "Reusing an already validated surface."
        : "The new surface passed its checks.",
      result: "success",
      presentationPhase: phase,
    };
  }
  if (result.exit_code !== 0 || result.timed_out === true) {
    return {
      ...next,
      stage: "repairing",
      title: "Reviewing an unsuccessful step",
      detail: "Ayati can inspect the result and choose the next safe action.",
      result: "error",
    };
  }
  return {
    ...next,
    stage: "checking",
    title: "Reviewing the latest step",
    detail: "The workspace operation completed successfully.",
    result: "success",
  };
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim().slice(0, 300) : "";
}

function integer(value: unknown, fallback: number): number {
  return Number.isSafeInteger(value) && Number(value) >= 0 ? Number(value) : fallback;
}

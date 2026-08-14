export interface UserDirectionRecord {
  id: string;
  text: string;
  timestamp: string;
}

export interface SpaceSummary {
  id: string;
  title: string;
  summary: string;
}

export interface InteractionTarget {
  id: string;
  component?: string;
  data?: Record<string, unknown>;
}

export interface SurfaceInteraction {
  surfaceId: string;
  revision: number;
  action: string;
  target: InteractionTarget;
  timestamp: string;
}

export type ClientMessage =
  | { type: "chat.send"; text: string }
  | { type: "run.cancel" }
  | { type: "space.create" }
  | { type: "space.select"; spaceId: string }
  | {
      type: "surface.interaction";
      surfaceId: string;
      revision: number;
      action: string;
      target: InteractionTarget;
    };

export type AgentStatus = "idle" | "working" | "error";
export type SurfacePhase = "working" | "final";
export type SurfaceMode = "permanent";
export type ActivityStage =
  | "ready"
  | "understanding"
  | "executing"
  | "checking"
  | "repairing"
  | "presenting"
  | "complete"
  | "stopped"
  | "error";

export interface SurfaceActivity {
  objective: string;
  status: AgentStatus;
  stage: ActivityStage;
  title: string;
  detail: string;
  eventType: string;
  step: number;
  toolCalls: number;
  result: "pending" | "success" | "error" | null;
  presentationPhase: SurfacePhase | null;
  sequence: number;
}

export type ServerMessage =
  | {
      type: "session.ready";
      directions: UserDirectionRecord[];
      status: AgentStatus;
      activity: SurfaceActivity;
      surfaceRevision: number;
      surfacePhase: SurfacePhase;
      surfaceMode: SurfaceMode;
      activeSpaceId: string;
      spaces: SpaceSummary[];
      lastInteraction: SurfaceInteraction | null;
      surfaceUrl: string;
    }
  | { type: "direction.added"; direction: UserDirectionRecord }
  | { type: "agent.status"; status: AgentStatus; detail?: string }
  | { type: "activity.updated"; activity: SurfaceActivity }
  | { type: "runtime.event"; eventType: string; fields: Record<string, unknown> }
  | {
      type: "surface.published";
      mode: SurfaceMode;
      phase: SurfacePhase;
      revision: number;
      url: string;
      reused: boolean;
      spaceId?: string;
    }
  | { type: "surface.interaction.accepted"; interaction: SurfaceInteraction }
  | { type: "spaces.updated"; activeSpaceId: string; spaces: SpaceSummary[]; directions: UserDirectionRecord[]; selectionChanged: boolean }
  | { type: "error"; code: string; message: string };

export function parseClientMessage(raw: string): ClientMessage {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error("message must be valid JSON");
  }
  const message = record(value, "message");
  switch (message.type) {
    case "chat.send":
      return { type: "chat.send", text: boundedString(message.text, "text", 20_000) };
    case "run.cancel":
      return { type: "run.cancel" };
    case "space.create":
      return { type: "space.create" };
    case "space.select": {
      const spaceId = boundedString(message.spaceId, "spaceId", 64);
      if (!/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(spaceId)) {
        throw new Error("spaceId is invalid");
      }
      return { type: "space.select", spaceId };
    }
    case "surface.interaction":
      return parseInteraction(message);
    default:
      throw new Error("unsupported message type");
  }
}

function parseInteraction(message: Record<string, unknown>): ClientMessage {
  const revision = message.revision;
  if (!Number.isSafeInteger(revision) || Number(revision) < 0) {
    throw new Error("revision must be a non-negative integer");
  }
  const targetValue = record(message.target, "target");
  const data = targetValue.data;
  if (data !== undefined && !isRecord(data)) throw new Error("target.data must be an object");
  const action = boundedString(message.action, "action", 100);
  if ((action === "chat.open" || action === "agent.request") && data === undefined) {
    throw new Error(`${action} target.data is required`);
  }
  const parsedData = data === undefined ? undefined : interactionData(action, data);
  return {
    type: "surface.interaction",
    surfaceId: boundedString(message.surfaceId, "surfaceId", 100),
    revision: Number(revision),
    action,
    target: {
      id: boundedString(targetValue.id, "target.id", 200),
      ...(targetValue.component === undefined
        ? {}
        : { component: boundedString(targetValue.component, "target.component", 200) }),
      ...(parsedData === undefined ? {} : { data: parsedData }),
    },
  };
}

function interactionData(action: string, data: Record<string, unknown>): Record<string, unknown> {
  if (JSON.stringify(data).length > 4_000) throw new Error("target.data exceeds 4000 characters");
  if (action === "chat.open") {
    for (const key of Object.keys(data)) {
      if (key !== "context" && key !== "placeholder") {
        throw new Error(`chat.open target.data contains unknown field ${JSON.stringify(key)}`);
      }
    }
    return {
      ...(data.context === undefined ? {} : { context: boundedString(data.context, "target.data.context", 500) }),
      ...(data.placeholder === undefined
        ? {}
        : { placeholder: boundedString(data.placeholder, "target.data.placeholder", 160) }),
    };
  }
  if (action === "agent.request") {
    for (const key of Object.keys(data)) {
      if (key !== "request" && key !== "context") {
        throw new Error(`agent.request target.data contains unknown field ${JSON.stringify(key)}`);
      }
    }
    return {
      request: boundedString(data.request, "target.data.request", 2_000),
      context: boundedString(data.context, "target.data.context", 500),
    };
  }
  return data;
}

function boundedString(value: unknown, label: string, maximum: number): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${label} must be a non-empty string`);
  }
  const result = value.trim();
  if (result.length > maximum) throw new Error(`${label} exceeds ${maximum} characters`);
  return result;
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

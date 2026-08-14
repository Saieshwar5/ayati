export interface UserDirection {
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
  status: "idle" | "working" | "error";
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
      directions: UserDirection[];
      status: "idle" | "working" | "error";
      activity: SurfaceActivity;
      surfaceRevision: number;
      surfacePhase: SurfacePhase;
      surfaceMode: SurfaceMode;
      activeSpaceId: string;
      spaces: SpaceSummary[];
      lastInteraction: SurfaceInteraction | null;
      surfaceUrl: string;
    }
  | { type: "direction.added"; direction: UserDirection }
  | { type: "agent.status"; status: "idle" | "working" | "error"; detail?: string }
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
  | { type: "spaces.updated"; activeSpaceId: string; spaces: SpaceSummary[]; directions: UserDirection[]; selectionChanged: boolean }
  | { type: "error"; code: string; message: string };

export interface SurfaceWindowMessage {
  type: "ayati.surface.interaction";
  action: string;
  target: InteractionTarget;
}

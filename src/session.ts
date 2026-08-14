import { randomUUID } from "node:crypto";
import { activityFromEvent, failedActivity, idleActivity, startActivity } from "./activity.js";
import { runAgent } from "./harness/loop.js";
import type { EventSink, EventType } from "./events.js";
import { buildSessionPrompt } from "./session-context.js";
import type { SessionJournal } from "./session-journal.js";
import type {
  ModelClient,
  RuntimeLimits,
  ShellRunner,
  SurfaceCheckpoint,
  SurfacePhase,
  ValidatedPermanentSurface,
  ValidatedSurface,
} from "./types.js";
import type { SurfaceController } from "./surface-workspace.js";
import type {
  AgentStatus,
  ClientMessage,
  ServerMessage,
  SurfaceActivity,
  SurfaceInteraction,
  SpaceSummary,
  UserDirectionRecord,
} from "./web-protocol.js";

type Listener = (message: ServerMessage) => void;

export interface LocalSessionOptions {
  modelName: string;
  model: ModelClient;
  shell: ShellRunner;
  workspace: string;
  limits: RuntimeLimits;
  initialSurface: ValidatedPermanentSurface;
  surfaceWorkspace?: SurfaceController;
  journal?: SessionJournal;
  directions?: readonly UserDirectionRecord[];
  spaces?: readonly SpaceSummary[];
}

export class LocalSession {
  readonly #directions: UserDirectionRecord[];
  readonly #directionsBySpace = new Map<string, UserDirectionRecord[]>();
  readonly #listeners = new Set<Listener>();
  #spaces: SpaceSummary[];
  #status: AgentStatus = "idle";
  #activity = idleActivity();
  #surfaceRevision = 1;
  #surfacePhase: SurfacePhase = "final";
  #lastInteraction: SurfaceInteraction | null = null;
  #activeController: AbortController | null = null;
  #surfaceUrl: string;
  #durableRevision = 1;
  #durableUrl: string;
  #durableSpaceId: string | undefined;

  constructor(private readonly options: LocalSessionOptions) {
    this.#directions = [...(options.directions ?? [])].slice(-100);
    this.#spaces = [...(options.spaces ?? [{
      id: options.initialSurface.spaceId,
      title: options.initialSurface.spaceId,
      summary: "",
    }])];
    this.#surfaceUrl = options.initialSurface.url;
    this.#durableUrl = options.initialSurface.url;
    this.#surfaceRevision = options.initialSurface.revision;
    this.#durableRevision = options.initialSurface.revision;
    this.#durableSpaceId = options.initialSurface.spaceId;
    this.#directionsBySpace.set(options.initialSurface.spaceId, [...this.#directions]);
  }

  subscribe(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  snapshot(): Extract<ServerMessage, { type: "session.ready" }> {
    return {
      type: "session.ready",
      directions: [...this.#directions],
      status: this.#status,
      activity: this.#activity,
      surfaceRevision: this.#surfaceRevision,
      surfacePhase: this.#surfacePhase,
      surfaceMode: "permanent",
      activeSpaceId: this.#durableSpaceId ?? this.options.initialSurface.spaceId,
      spaces: [...this.#spaces],
      lastInteraction: this.#lastInteraction,
      surfaceUrl: this.#surfaceUrl,
    };
  }

  async handle(message: ClientMessage, reply: Listener): Promise<void> {
    switch (message.type) {
      case "chat.send":
        if (this.#activeController !== null) {
          reply({ type: "error", code: "run_busy", message: "An agent run is already active." });
          return;
        }
        await this.#run(message.text);
        return;
      case "run.cancel":
        this.#activeController?.abort(new Error("run cancelled"));
        return;
      case "space.create":
        await this.#createSpace(reply);
        return;
      case "space.select":
        await this.#selectSpace(message.spaceId, reply);
        return;
      case "surface.interaction":
        await this.#acceptInteraction(message, reply);
        return;
    }
  }

  async #createSpace(reply: Listener): Promise<void> {
    if (!this.#canChangeSpace(reply)) return;
    try {
      const change = await this.options.surfaceWorkspace!.createSpace();
      this.#spaces = change.spaces;
      const created = change.spaces.find((space) => space.id === change.presentation.spaceId);
      this.options.journal?.append("space.created", {
        space_id: change.presentation.spaceId,
        name: created?.title ?? "Untitled space",
      });
      this.#activateSpace(change.presentation, false);
    } catch (error) {
      reply({ type: "error", code: "space_create_failed", message: errorMessage(error) });
    }
  }

  async #selectSpace(spaceId: string, reply: Listener): Promise<void> {
    if (!this.#canChangeSpace(reply)) return;
    if (spaceId === this.#durableSpaceId) return;
    try {
      const change = await this.options.surfaceWorkspace!.selectSpace(spaceId);
      this.#spaces = change.spaces;
      this.options.journal?.append("space.selected", { space_id: spaceId });
      this.#activateSpace(change.presentation, true);
    } catch (error) {
      reply({ type: "error", code: "space_select_failed", message: errorMessage(error) });
    }
  }

  #canChangeSpace(reply: Listener): boolean {
    if (this.#activeController !== null) {
      reply({ type: "error", code: "run_busy", message: "Stop the active run before changing spaces." });
      return false;
    }
    if (this.options.surfaceWorkspace === undefined) {
      reply({ type: "error", code: "spaces_unavailable", message: "Space management is unavailable." });
      return false;
    }
    return true;
  }

  #activateSpace(presentation: ValidatedPermanentSurface, reused: boolean): void {
    if (this.#durableSpaceId !== undefined) {
      this.#directionsBySpace.set(this.#durableSpaceId, [...this.#directions]);
    }
    const nextDirections = this.#directionsBySpace.get(presentation.spaceId) ?? [];
    this.#directions.splice(0, this.#directions.length, ...nextDirections);
    this.#durableRevision = presentation.revision;
    this.#durableUrl = presentation.url;
    this.#durableSpaceId = presentation.spaceId;
    this.#surfaceRevision = presentation.revision;
    this.#surfaceUrl = presentation.url;
    this.#surfacePhase = "final";
    this.#lastInteraction = null;
    this.#broadcast({
      type: "spaces.updated",
      activeSpaceId: presentation.spaceId,
      spaces: [...this.#spaces],
      directions: [...this.#directions],
      selectionChanged: true,
    });
    this.#broadcast({
      type: "surface.published",
      mode: "permanent",
      phase: "final",
      revision: presentation.revision,
      url: presentation.url,
      reused,
      spaceId: presentation.spaceId,
    });
    this.#setStatus("idle", "Space ready");
  }

  async #acceptInteraction(
    message: Extract<ClientMessage, { type: "surface.interaction" }>,
    reply: Listener,
  ): Promise<void> {
    if (message.surfaceId !== "main") {
      reply({ type: "error", code: "unknown_surface", message: "Unknown surface." });
      return;
    }
    if (message.revision !== this.#surfaceRevision) {
      reply({
        type: "error",
        code: "stale_interaction",
        message: "The surface changed before this interaction was received.",
      });
      return;
    }
    if (message.action === "agent.request" && this.#activeController !== null) {
      reply({ type: "error", code: "run_busy", message: "An agent run is already active." });
      return;
    }
    const agentRequest = message.action === "agent.request" ? message.target.data?.request : undefined;
    if (message.action === "agent.request" && (typeof agentRequest !== "string" || agentRequest.trim() === "")) {
      reply({ type: "error", code: "invalid_interaction", message: "The next-step request is invalid." });
      return;
    }
    this.#lastInteraction = {
      surfaceId: message.surfaceId,
      revision: message.revision,
      action: message.action,
      target: message.target,
      timestamp: new Date().toISOString(),
    };
    this.options.journal?.append("surface.interaction", { interaction: this.#lastInteraction });
    this.#broadcast({
      type: "surface.interaction.accepted",
      interaction: this.#lastInteraction,
    });
    if (typeof agentRequest === "string") await this.#run(agentRequest);
  }

  async #run(text: string): Promise<void> {
    const runId = randomUUID();
    const controller = new AbortController();
    this.#activeController = controller;
    this.#setActivity(startActivity(this.#activity, text));
    this.#setStatus("working", "Understanding your direction");
    this.#addDirection(text);
    const events = new SessionEventSink((type, fields) => {
      this.#broadcast({ type: "runtime.event", eventType: type, fields });
      this.#setActivity(activityFromEvent(this.#activity, type, fields));
      if (type === "tool.started") {
        const purpose = typeof fields.purpose === "string"
          ? fields.purpose
          : "Expressing through the surface";
        this.#setStatus("working", purpose);
      }
    }, this.options.journal, runId);

    try {
      await this.options.surfaceWorkspace?.beginRun();
      const prompt = await this.#buildPrompt(text);
      const outcome = await runAgent({
        request: {
          runId,
          prompt,
          workspace: this.options.workspace,
        },
        modelName: this.options.modelName,
        model: this.options.model,
        shell: this.options.shell,
        events,
        limits: this.options.limits,
        signal: controller.signal,
        requireFinalSurface: this.options.surfaceWorkspace !== undefined,
        onSurfacePresented: async (presentation) => this.#presentSurface(presentation),
      });
      if (this.options.surfaceWorkspace === undefined && outcome.toolCalls > 0) {
        this.#surfaceRevision++;
        this.#lastInteraction = null;
      }
      const failed = outcome.status === "failed" || outcome.status === "exhausted";
      if (outcome.status !== "completed" && this.#surfacePhase === "working") {
        this.#restoreDurableSurface();
      }
      const detail = failed
        ? outcome.reason
        : outcome.status === "cancelled" ? "Stopped"
        : "Surface response ready";
      this.#setStatus(failed ? "error" : "idle", detail);
    } catch (error) {
      if (this.#surfacePhase === "working") this.#restoreDurableSurface();
      const detail = errorMessage(error);
      this.#setActivity(failedActivity(this.#activity, detail));
      this.#setStatus("error", detail);
      this.options.journal?.append("session.error", { message: detail }, runId);
    } finally {
      this.#activeController = null;
      await this.options.journal?.flush();
    }
  }

  async #presentSurface(presentation: ValidatedSurface): Promise<void> {
    if (presentation.phase === "final") {
      this.#setStatus("working", "Preparing the finished response");
    }
    if (presentation.phase === "final") {
      await this.options.surfaceWorkspace?.commit(presentation);
      this.#durableRevision = presentation.revision;
      this.#durableUrl = presentation.url;
      this.#durableSpaceId = presentation.spaceId;
      if (this.options.surfaceWorkspace !== undefined) {
        this.#spaces = await this.options.surfaceWorkspace.listSpaces();
        this.#broadcast({
          type: "spaces.updated",
          activeSpaceId: presentation.spaceId,
          spaces: [...this.#spaces],
          directions: [...this.#directions],
          selectionChanged: false,
        });
      }
    }
    this.#surfaceRevision = presentation.revision;
    this.#surfaceUrl = presentation.url;
    this.#surfacePhase = presentation.phase;
    this.#lastInteraction = null;
    this.#broadcast({
      type: "surface.published",
      mode: "permanent",
      phase: presentation.phase,
      revision: presentation.revision,
      url: presentation.url,
      reused: presentation.reused,
      spaceId: presentation.spaceId,
    });
  }

  #restoreDurableSurface(): void {
    this.#surfaceRevision = this.#durableRevision;
    this.#surfaceUrl = this.#durableUrl;
    this.#surfacePhase = "final";
    this.#lastInteraction = null;
    this.#broadcast({
      type: "surface.published",
      mode: "permanent",
      phase: "final",
      revision: this.#durableRevision,
      url: this.#durableUrl,
      reused: true,
      ...(this.#durableSpaceId === undefined ? {} : { spaceId: this.#durableSpaceId }),
    });
  }

  async #buildPrompt(current: string): Promise<string> {
    return buildSessionPrompt({
      current,
      interaction: this.#lastInteraction,
      spaces: this.#spaces.filter((space) => space.id === this.#durableSpaceId),
      ...(this.#durableSpaceId === undefined ? {} : { activeSpaceId: this.#durableSpaceId }),
    });
  }

  #addDirection(text: string): void {
    const direction: UserDirectionRecord = {
      id: randomUUID(),
      text,
      timestamp: new Date().toISOString(),
    };
    this.#directions.push(direction);
    this.options.journal?.append("user.request", {
      direction,
      ...(this.#durableSpaceId === undefined ? {} : { space_id: this.#durableSpaceId }),
    });
    if (this.#directions.length > 100) {
      this.#directions.splice(0, this.#directions.length - 100);
    }
    this.#broadcast({ type: "direction.added", direction });
  }

  #setStatus(status: AgentStatus, detail: string): void {
    this.#status = status;
    this.#broadcast({ type: "agent.status", status, detail });
  }

  #setActivity(activity: SurfaceActivity): void {
    this.#activity = activity;
    this.#broadcast({ type: "activity.updated", activity });
  }

  #broadcast(message: ServerMessage): void {
    for (const listener of this.#listeners) {
      try {
        listener(message);
      } catch {
        this.#listeners.delete(listener);
      }
    }
  }
}

class SessionEventSink implements EventSink {
  constructor(
    private readonly send: (type: EventType, fields: Record<string, unknown>) => void,
    private readonly journal: SessionJournal | undefined,
    private readonly runId: string,
  ) {}

  emit(type: EventType, fields: Record<string, unknown> = {}): void {
    this.journal?.append(`runtime.${type}`, fields, this.runId);
    this.send(type, fields);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

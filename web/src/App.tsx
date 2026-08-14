import { FormEvent, useEffect, useRef, useState, type CSSProperties } from "react";
import type {
  ServerMessage,
  SpaceSummary,
  SurfaceActivity,
  SurfaceInteraction,
  UserDirection,
} from "./types";
import {
  SurfaceViewport,
  SurfaceWorkingState,
  type SurfaceFrame,
} from "./SurfaceViewport";

type Connection = "connecting" | "connected" | "disconnected";
type AgentStatus = "idle" | "working" | "error";

interface ComposerPrompt {
  context?: string;
  placeholder?: string;
}

const RAIL_WIDTH = 60;
const DEFAULT_DRAWER_RATIO = 0.4;
const MIN_DRAWER_WIDTH = 300;
const MIN_SURFACE_WIDTH = 420;
const PANEL_RESIZER_WIDTH = 10;
const KEYBOARD_RESIZE_STEP = 24;

export function App() {
  const [directions, setDirections] = useState<UserDirection[]>([]);
  const [draft, setDraft] = useState("");
  const [connection, setConnection] = useState<Connection>("connecting");
  const [status, setStatus] = useState<AgentStatus>("idle");
  const [detail, setDetail] = useState("Ready");
  const [spaces, setSpaces] = useState<SpaceSummary[]>([]);
  const [activeSpaceId, setActiveSpaceId] = useState("home");
  const [spacesOpen, setSpacesOpen] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerPrompt, setComposerPrompt] = useState<ComposerPrompt | null>(null);
  const [creatingSpace, setCreatingSpace] = useState(false);
  const [drawerWidth, setDrawerWidth] = useState(() => defaultDrawerWidth(window.innerWidth));
  const [drawerMaxWidth, setDrawerMaxWidth] = useState(() => maximumDrawerWidth(window.innerWidth));
  const [surfaceTarget, setSurfaceTarget] = useState<SurfaceFrame>({
    url: "http://127.0.0.1:5173",
    revision: 1,
    phase: "final",
    mode: "permanent",
  });
  const [agentPresentedThisRun, setAgentPresentedThisRun] = useState(false);
  const [surfaceLoading, setSurfaceLoading] = useState(false);
  const [activity, setActivity] = useState<SurfaceActivity>({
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
  });
  const [interaction, setInteraction] = useState<SurfaceInteraction | null>(null);
  const shellRef = useRef<HTMLElement | null>(null);
  const activeSpaceRef = useRef<HTMLButtonElement | null>(null);
  const historyEndRef = useRef<HTMLDivElement | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);

  const updateDrawerWidth = (requestedWidth: number) => {
    const availableWidth = shellRef.current?.getBoundingClientRect().width ?? window.innerWidth;
    setDrawerWidth(constrainDrawerWidth(requestedWidth, availableWidth));
  };

  useEffect(() => {
    let reconnect: number | undefined;
    let disposed = false;
    const connect = () => {
      setConnection("connecting");
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const socket = new WebSocket(`${protocol}//${window.location.host}/ws`);
      socketRef.current = socket;
      socket.addEventListener("open", () => setConnection("connected"));
      socket.addEventListener("message", (event) => handleServerMessage(JSON.parse(String(event.data)) as ServerMessage));
      socket.addEventListener("close", () => {
        if (socketRef.current === socket) socketRef.current = null;
        setConnection("disconnected");
        setCreatingSpace(false);
        if (!disposed) reconnect = window.setTimeout(connect, 1_000);
      });
    };
    const handleServerMessage = (message: ServerMessage) => {
      switch (message.type) {
        case "session.ready":
          setDirections(message.directions);
          setSpaces(message.spaces);
          setActiveSpaceId(message.activeSpaceId);
          setStatus(message.status);
          setActivity(message.activity);
          setSurfaceTarget({
            url: message.surfaceUrl,
            revision: message.surfaceRevision,
            phase: message.surfacePhase,
            mode: message.surfaceMode,
            spaceId: message.activeSpaceId,
          });
          setAgentPresentedThisRun(message.status === "working" && message.surfacePhase === "working");
          setInteraction(message.lastInteraction);
          return;
        case "direction.added":
          setDirections((current) => [
            ...current.filter((item) => item.id !== message.direction.id),
            message.direction,
          ]);
          return;
        case "agent.status":
          setStatus(message.status);
          setDetail(message.detail ?? message.status);
          return;
        case "activity.updated":
          setActivity(message.activity);
          return;
        case "surface.published":
          setSurfaceTarget({
            url: message.url,
            revision: message.revision,
            phase: message.phase,
            mode: message.mode,
            ...(message.spaceId === undefined ? {} : { spaceId: message.spaceId }),
          });
          setSurfaceLoading(true);
          setInteraction(null);
          return;
        case "runtime.event":
          if (message.eventType === "run.started") setAgentPresentedThisRun(false);
          return;
        case "surface.interaction.accepted":
          setInteraction(message.interaction);
          if (message.interaction.action === "chat.open") {
            setComposerPrompt(composerPromptFromInteraction(message.interaction));
            setSpacesOpen(false);
            setComposerOpen(true);
          }
          return;
        case "spaces.updated":
          setSpaces(message.spaces);
          setActiveSpaceId(message.activeSpaceId);
          setDirections(message.directions);
          setCreatingSpace(false);
          if (message.selectionChanged) {
            setInteraction(null);
          }
          return;
        case "error":
          setCreatingSpace(false);
          setStatus("error");
          setDetail(message.message);
      }
    };
    connect();
    return () => {
      disposed = true;
      if (reconnect !== undefined) window.clearTimeout(reconnect);
      socketRef.current?.close();
    };
  }, []);

  useEffect(() => {
    const fitDrawerToViewport = () => {
      const availableWidth = shellRef.current?.getBoundingClientRect().width ?? window.innerWidth;
      setDrawerMaxWidth(maximumDrawerWidth(availableWidth));
      setDrawerWidth((current) => constrainDrawerWidth(current, availableWidth));
    };
    fitDrawerToViewport();
    window.addEventListener("resize", fitDrawerToViewport);
    return () => window.removeEventListener("resize", fitDrawerToViewport);
  }, []);

  useEffect(() => {
    const closeTransientUi = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (composerOpen) setComposerOpen(false);
      else if (spacesOpen) setSpacesOpen(false);
    };
    window.addEventListener("keydown", closeTransientUi);
    return () => window.removeEventListener("keydown", closeTransientUi);
  }, [composerOpen, spacesOpen]);

  useEffect(() => {
    if (!composerOpen) return;
    const frame = window.requestAnimationFrame(() => composerRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [composerOpen]);

  useEffect(() => {
    if (!spacesOpen) return;
    activeSpaceRef.current?.scrollIntoView({ block: "nearest" });
    historyEndRef.current?.scrollIntoView({ block: "end" });
  }, [activeSpaceId, directions, spacesOpen]);

  const send = (message: unknown) => {
    const socket = socketRef.current;
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (text === "" || status === "working" || creatingSpace || connection !== "connected") return;
    send({ type: "chat.send", text });
    setDraft("");
    setComposerOpen(false);
  };

  const toggleComposer = () => {
    setSpacesOpen(false);
    if (!composerOpen) setComposerPrompt(null);
    setComposerOpen((current) => !current);
  };

  const toggleSpaces = () => {
    setComposerOpen(false);
    setSpacesOpen((current) => !current);
  };

  const createSpace = () => {
    if (connection !== "connected" || status === "working" || creatingSpace) return;
    setCreatingSpace(true);
    setDraft("");
    setComposerPrompt(null);
    setSpacesOpen(false);
    setComposerOpen(true);
    send({ type: "space.create" });
  };

  const agentStateLabel = creatingSpace
    ? "Creating space"
    : connection !== "connected"
      ? connection
      : status === "working" ? "Working"
      : status === "error" ? "Needs attention"
      : activity.stage === "complete" ? "Surface ready"
      : "Ready";
  const statusDetail = creatingSpace
    ? "Preparing an untitled space for your next direction."
    : status === "error" ? detail
    : activity.detail;
  const currentSpace = spaces.find((space) => space.id === activeSpaceId);
  const shellStyle = {
    "--space-drawer-width": `${drawerWidth}px`,
  } as CSSProperties;

  return (
    <main className={`app-shell${spacesOpen ? " spaces-open" : ""}`} ref={shellRef} style={shellStyle}>
      <aside className="control-rail" aria-label="Ayati controls">
        <div className="rail-brand" aria-label="Ayati">A</div>
        <nav>
          <button
            className={composerOpen ? "active" : ""}
            type="button"
            aria-label={composerOpen ? "Close chat input" : "Open chat input"}
            aria-pressed={composerOpen}
            onClick={toggleComposer}
          >
            <RailIcon name="chat" />
            <span>Chat</span>
          </button>
          <button
            className={creatingSpace ? "busy" : ""}
            type="button"
            aria-label="Create a new space"
            disabled={connection !== "connected" || status === "working" || creatingSpace}
            onClick={createSpace}
          >
            <RailIcon name="new" />
            <span>New</span>
          </button>
          <button
            className={spacesOpen ? "active" : ""}
            type="button"
            aria-label={spacesOpen ? "Close spaces" : "Open spaces"}
            aria-pressed={spacesOpen}
            onClick={toggleSpaces}
          >
            <RailIcon name="spaces" />
            <span>Spaces</span>
          </button>
        </nav>
        <span className={`rail-connection rail-connection-${connection}`} title={connection} aria-label={`Ayati is ${connection}`}><i /></span>
      </aside>

      {spacesOpen && (
        <aside className="spaces-drawer" aria-label="Spaces and direction history">
          <header className="drawer-header">
            <div>
              <span>Your workspace</span>
              <h1>Spaces</h1>
            </div>
            <button type="button" aria-label="Close spaces" onClick={() => setSpacesOpen(false)}>×</button>
          </header>

          <div className="space-list" aria-label="Available spaces">
            {spaces.map((space) => (
              <button
                className={space.id === activeSpaceId ? "active" : ""}
                type="button"
                ref={space.id === activeSpaceId ? activeSpaceRef : undefined}
                disabled={status === "working"}
                aria-current={space.id === activeSpaceId ? "page" : undefined}
                onClick={() => {
                  if (space.id !== activeSpaceId) send({ type: "space.select", spaceId: space.id });
                }}
                key={space.id}
              >
                <span className="space-initial" aria-hidden="true">{space.title.trim().charAt(0).toUpperCase() || "S"}</span>
                <span className="space-copy">
                  <strong>{space.title}</strong>
                  <small>{space.summary || "Connected WebBundle"}</small>
                </span>
                {space.id === activeSpaceId && <i aria-hidden="true" />}
              </button>
            ))}
          </div>

          <section className="direction-history">
            <header>
              <div>
                <span>Current space</span>
                <h2>{currentSpace?.title ?? "Directions"}</h2>
              </div>
              <span className="direction-count">{directions.length}</span>
            </header>
            <div className="direction-list">
              {directions.length === 0 && (
                <p className="direction-empty">No directions yet. Open Chat to start shaping this space.</p>
              )}
              {directions.map((direction) => (
                <article key={direction.id}>
                  <div><strong>You</strong><time dateTime={direction.timestamp}>{formatMessageTime(direction.timestamp)}</time></div>
                  <p>{direction.text}</p>
                </article>
              ))}
              {interaction !== null && (
                <div className="history-context">
                  <span>Surface context</span>
                  <strong>{interaction.target.component ?? interaction.target.id}</strong>
                </div>
              )}
              <div ref={historyEndRef} />
            </div>
          </section>
        </aside>
      )}

      {spacesOpen && (
        <div
          className="panel-resizer"
          role="separator"
          aria-label="Resize spaces and surface panels"
          aria-orientation="vertical"
          aria-valuemin={MIN_DRAWER_WIDTH}
          aria-valuemax={Math.round(drawerMaxWidth)}
          aria-valuenow={Math.round(drawerWidth)}
          tabIndex={0}
          onDoubleClick={() => {
            const availableWidth = shellRef.current?.getBoundingClientRect().width ?? window.innerWidth;
            updateDrawerWidth(defaultDrawerWidth(availableWidth));
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowLeft") updateDrawerWidth(drawerWidth - KEYBOARD_RESIZE_STEP);
            else if (event.key === "ArrowRight") updateDrawerWidth(drawerWidth + KEYBOARD_RESIZE_STEP);
            else if (event.key === "Home") updateDrawerWidth(MIN_DRAWER_WIDTH);
            else if (event.key === "End") updateDrawerWidth(drawerMaxWidth);
            else return;
            event.preventDefault();
          }}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            const left = shellRef.current?.getBoundingClientRect().left ?? 0;
            updateDrawerWidth(event.clientX - left - RAIL_WIDTH);
          }}
          onPointerMove={(event) => {
            if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
            const left = shellRef.current?.getBoundingClientRect().left ?? 0;
            updateDrawerWidth(event.clientX - left - RAIL_WIDTH);
          }}
          onPointerUp={(event) => {
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
          }}
          onPointerCancel={(event) => {
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
          }}
        ><span aria-hidden="true" /></div>
      )}

      <section className="surface-panel">
        <div className="surface-stage">
          <SurfaceViewport
            target={surfaceTarget}
            activity={activity}
            onInteraction={(message, revision) => send({
              type: "surface.interaction",
              surfaceId: "main",
              revision,
              action: message.action,
              target: message.target,
            })}
            onPresented={() => {
              if (status === "working") setAgentPresentedThisRun(true);
              setSurfaceLoading(false);
            }}
            onError={(message) => {
              setSurfaceLoading(false);
              setStatus("error");
              setDetail(message);
            }}
          />
          <SurfaceWorkingState
            visible={status === "working" && !agentPresentedThisRun}
            detail={surfaceLoading ? "Bringing the first expression into view" : detail}
            connection={connection}
          />
        </div>
      </section>

      {composerOpen && (
        <section className={`floating-composer floating-composer-${status}`} aria-label="Chat input">
          <header>
            <div className="floating-agent-state">
              <i aria-hidden="true" />
              <strong>Ayati</strong>
              <span>{agentStateLabel}</span>
            </div>
            <button type="button" aria-label="Collapse chat input" onClick={() => setComposerOpen(false)}>⌄</button>
          </header>
          {(creatingSpace || status !== "idle") && <p className="floating-status">{statusDetail}</p>}
          {interaction !== null && (
            <div className="floating-context">
              <span>Using context</span>
              <strong>{interactionContextLabel(interaction)}</strong>
            </div>
          )}
          <form className="composer" onSubmit={submit}>
            <textarea
              ref={composerRef}
              aria-label="Give Ayati a direction"
              autoFocus
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
              placeholder={creatingSpace
                ? "Preparing your new space…"
                : composerPrompt?.placeholder ?? "Tell Ayati what to create or change…"}
              disabled={status === "working" || creatingSpace}
            />
            {status === "working" ? (
              <button type="button" className="stop-action" onClick={() => send({ type: "run.cancel" })}>Stop</button>
            ) : (
              <button className="send-action" type="submit" aria-label="Send direction" disabled={connection !== "connected" || creatingSpace || draft.trim() === ""}>↗</button>
            )}
          </form>
        </section>
      )}
    </main>
  );
}

function constrainDrawerWidth(requestedWidth: number, availableWidth: number): number {
  return Math.min(maximumDrawerWidth(availableWidth), Math.max(MIN_DRAWER_WIDTH, requestedWidth));
}

function maximumDrawerWidth(availableWidth: number): number {
  return Math.max(
    MIN_DRAWER_WIDTH,
    availableWidth - RAIL_WIDTH - PANEL_RESIZER_WIDTH - MIN_SURFACE_WIDTH,
  );
}

function defaultDrawerWidth(availableWidth: number): number {
  return constrainDrawerWidth(
    Math.round(availableWidth * DEFAULT_DRAWER_RATIO) - RAIL_WIDTH - PANEL_RESIZER_WIDTH,
    availableWidth,
  );
}

function formatMessageTime(timestamp: string): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function composerPromptFromInteraction(interaction: SurfaceInteraction): ComposerPrompt {
  const context = interaction.target.data?.context;
  const placeholder = interaction.target.data?.placeholder;
  return {
    ...(typeof context === "string" ? { context } : {}),
    ...(typeof placeholder === "string" ? { placeholder } : {}),
  };
}

function interactionContextLabel(interaction: SurfaceInteraction): string {
  const context = interaction.target.data?.context;
  return typeof context === "string" && context.trim() !== ""
    ? context
    : interaction.target.component ?? interaction.target.id;
}

function RailIcon({ name }: { name: "chat" | "new" | "spaces" }) {
  const paths = {
    chat: <path d="M4 5.5h16v11H9l-5 3v-14Z" />,
    new: <><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M12 8v8M8 12h8" /></>,
    spaces: <><rect x="4" y="4" width="6" height="6" rx="1" /><rect x="14" y="4" width="6" height="6" rx="1" /><rect x="4" y="14" width="6" height="6" rx="1" /><rect x="14" y="14" width="6" height="6" rx="1" /></>,
  };
  return <svg viewBox="0 0 24 24" aria-hidden="true">{paths[name]}</svg>;
}

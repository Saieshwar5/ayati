import { useCallback, useEffect, useRef, useState } from "react";
import { Mascot } from "./Mascot";
import { useMascotChoice } from "./MascotChoice";
import type { SurfaceActivity, SurfaceMode, SurfacePhase, SurfaceWindowMessage } from "./types";

export interface SurfaceFrame {
  url: string;
  revision: number;
  phase: SurfacePhase;
  mode: SurfaceMode;
  spaceId?: string;
}

type Connection = "connecting" | "connected" | "disconnected";

export function SurfaceViewport({
  target,
  onInteraction,
  onPresented,
  onError,
  activity,
}: {
  target: SurfaceFrame;
  onInteraction: (message: SurfaceWindowMessage, revision: number) => void;
  onPresented: (frame: SurfaceFrame) => void;
  onError: (message: string) => void;
  activity: SurfaceActivity;
}) {
  const [frames, setFrames] = useState<[SurfaceFrame | null, SurfaceFrame | null]>([
    target,
    null,
  ]);
  const [active, setActive] = useState<0 | 1>(0);
  const frameA = useRef<HTMLIFrameElement | null>(null);
  const frameB = useRef<HTMLIFrameElement | null>(null);
  const clearFrame = useCallback((index: number) => {
    setFrames((current) => {
      const updated: [SurfaceFrame | null, SurfaceFrame | null] = [...current];
      updated[index] = null;
      return updated;
    });
  }, []);

  useEffect(() => {
    const current = frames[active];
    if (current?.url === target.url && current.revision === target.revision) {
      if (current.phase !== target.phase) {
        setFrames((existing) => {
          const updated: [SurfaceFrame | null, SurfaceFrame | null] = [...existing];
          updated[active] = target;
          return updated;
        });
        onPresented(target);
      }
      return;
    }
    if (frames.some((frame) => frame?.url === target.url
      && frame.revision === target.revision
      && frame.phase === target.phase)) return;
    const next = active === 0 ? 1 : 0;
    setFrames((existing) => {
      const updated: [SurfaceFrame | null, SurfaceFrame | null] = [...existing];
      updated[next] = target;
      return updated;
    });
  }, [target, active, frames, onPresented]);

  useEffect(() => {
    const frame = frames[active];
    const element = active === 0 ? frameA.current : frameB.current;
    if (frame !== null) postActivity(element?.contentWindow, frame.url, activity);
  }, [active, activity, frames]);

  useEffect(() => {
    const receive = (event: MessageEvent<unknown>) => {
      const index = event.source === frameA.current?.contentWindow
        ? 0
        : event.source === frameB.current?.contentWindow ? 1 : -1;
      if (index === -1) return;
      const frame = frames[index];
      if (frame === null || !trustedSurfaceOrigin(event.origin, frame.url)) return;
      if (isActivityRequest(event.data)) {
        postActivity(event.source as WindowProxy | null, frame.url, activity);
        return;
      }
      if (isSurfaceMessage(event.data) && index === active) {
        onInteraction(event.data, frame.revision);
        return;
      }
      const lifecycle = surfaceLifecycleMessage(event.data);
      if (lifecycle === null || lifecycle.revision !== frame.revision) return;
      if (lifecycle.type === "ayati.surface.error") {
        if (index !== active) clearFrame(index);
        onError(lifecycle.detail || "The new surface could not be rendered.");
        return;
      }
      if (index === active) return;
      const previous = active;
      postActivity(event.source as WindowProxy | null, frame.url, activity);
      setActive(index as 0 | 1);
      onPresented(frame);
      window.setTimeout(() => clearFrame(previous), 550);
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [active, activity, clearFrame, frames, onError, onInteraction, onPresented]);
  const refs = [frameA, frameB] as const;
  return <div className="surface-frames">
    {frames.map((frame, index) => frame === null ? null : (
      <iframe
        className={`surface-frame${index === active ? " active" : ""}`}
        key={index}
        ref={refs[index]}
        title={`Ayati interactive surface revision ${frame.revision}`}
        src={frame.url}
        sandbox="allow-scripts allow-same-origin"
      />
    ))}
  </div>;
}

function postActivity(
  target: WindowProxy | null | undefined,
  surfaceUrl: string,
  activity: SurfaceActivity,
): void {
  if (target === null || target === undefined) return;
  try {
    target.postMessage({ type: "ayati.surface.activity", activity }, new URL(surfaceUrl).origin);
  } catch {
    // A replaced frame may disappear while a newer revision is being activated.
  }
}

function isActivityRequest(value: unknown): boolean {
  return typeof value === "object"
    && value !== null
    && (value as Record<string, unknown>).type === "ayati.surface.activity.request";
}

export function SurfaceWorkingState({
  visible,
  detail,
  connection,
}: {
  visible: boolean;
  detail: string;
  connection: Connection;
}) {
  const { selected } = useMascotChoice();
  return <div className={`surface-work-state${visible ? " visible" : ""}`} aria-live="polite">
    <div className="work-glow" />
    <div className="work-orbit orbit-one" />
    <div className="work-orbit orbit-two" />
    <Mascot kind={selected} status="working" connection={connection} />
    <span className="work-kicker">Ayati is in motion</span>
    <h2>{detail}</h2>
    <div className="work-pulse"><i /><i /><i /><i /><i /></div>
  </div>;
}

function trustedSurfaceOrigin(origin: string, url: string): boolean {
  if (origin === "null") return true;
  try {
    return origin === new URL(url).origin;
  } catch {
    return false;
  }
}

function isSurfaceMessage(value: unknown): value is SurfaceWindowMessage {
  if (typeof value !== "object" || value === null) return false;
  const message = value as Record<string, unknown>;
  if (message.type !== "ayati.surface.interaction" || typeof message.action !== "string") return false;
  if (typeof message.target !== "object" || message.target === null) return false;
  return typeof (message.target as Record<string, unknown>).id === "string";
}

function surfaceLifecycleMessage(value: unknown): {
  type: "ayati.surface.ready" | "ayati.surface.error";
  revision: number;
  detail: string;
} | null {
  if (typeof value !== "object" || value === null) return null;
  const message = value as Record<string, unknown>;
  if (message.type !== "ayati.surface.ready" && message.type !== "ayati.surface.error") return null;
  if (!Number.isSafeInteger(message.revision)) return null;
  return {
    type: message.type,
    revision: Number(message.revision),
    detail: typeof message.detail === "string" ? message.detail.slice(0, 500) : "",
  };
}

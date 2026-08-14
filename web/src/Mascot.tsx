import { useState, type PointerEvent } from "react";
import { MascotArtwork } from "./MascotArtwork";
import type { MascotId } from "./mascots";

export type MascotStatus = "idle" | "working" | "error";
export type MascotConnection = "connecting" | "connected" | "disconnected";

interface MascotProps {
  kind: MascotId;
  status: MascotStatus;
  connection: MascotConnection;
  label?: string;
  selected?: boolean;
  onActivate?: () => void;
}

export function Mascot({
  kind,
  status,
  connection,
  label,
  selected,
  onActivate,
}: MascotProps) {
  const [greeting, setGreeting] = useState(false);
  const mood = connection === "connected" ? status : "offline";

  const followPointer = (event: PointerEvent<HTMLButtonElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - bounds.left) / bounds.width - 0.5) * 2;
    const y = ((event.clientY - bounds.top) / bounds.height - 0.5) * 2;
    event.currentTarget.style.setProperty("--look-x", `${(x * 4).toFixed(1)}px`);
    event.currentTarget.style.setProperty("--look-y", `${(y * 4).toFixed(1)}px`);
  };

  const resetEyes = (event: PointerEvent<HTMLButtonElement>) => {
    event.currentTarget.style.setProperty("--look-x", "0px");
    event.currentTarget.style.setProperty("--look-y", "0px");
  };

  return (
    <button
      type="button"
      className={`mascot mascot-${kind} mascot-${mood}${greeting ? " mascot-greeting" : ""}`}
      aria-label={label ?? `${kind} mascot, ${mood}`}
      aria-pressed={selected}
      title={label ?? (mood === "working" ? "Ayati is working" : "Say hello")}
      onPointerMove={followPointer}
      onPointerLeave={resetEyes}
      onClick={() => {
        setGreeting(true);
        onActivate?.();
      }}
      onAnimationEnd={(event) => {
        if (event.animationName === "mascot-hello") setGreeting(false);
      }}
    >
      <span className="mascot-shadow" aria-hidden="true" />
      <MascotArtwork kind={kind} unhappy={mood === "error"} />
    </button>
  );
}

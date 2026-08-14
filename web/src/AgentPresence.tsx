import { useEffect, useState } from "react";
import { Mascot, type MascotConnection, type MascotStatus } from "./Mascot";
import { useMascotChoice } from "./MascotChoice";
import { mascotOptions } from "./mascots";

interface AgentPresenceProps {
  status: MascotStatus;
  connection: MascotConnection;
  presenceLabel: string;
}

export function AgentPresence({ status, connection, presenceLabel }: AgentPresenceProps) {
  const { selected, select } = useMascotChoice();
  const [studioOpen, setStudioOpen] = useState(false);
  const choice = mascotOptions.find((option) => option.id === selected)!;

  useEffect(() => {
    if (!studioOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setStudioOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [studioOpen]);

  return (
    <div className={`presence presence-${status}`}>
      <Mascot kind={selected} status={status} connection={connection} />
      <div className="presence-copy" aria-live="polite">
        <span>{status === "working" ? "Working" : status === "error" ? "Needs attention" : "Agent status"}</span>
        <h1>{presenceLabel}</h1>
        <button
          className="mascot-studio-trigger"
          type="button"
          aria-label={`Change Ayati character, currently ${choice.name}`}
          onClick={() => setStudioOpen(true)}
        >
          Character: {choice.name}
        </button>
      </div>

      {studioOpen && (
        <div className="mascot-studio-backdrop" onPointerDown={() => setStudioOpen(false)}>
          <section
            className="mascot-studio"
            role="dialog"
            aria-modal="true"
            aria-labelledby="mascot-studio-title"
            onPointerDown={(event) => event.stopPropagation()}
          >
            <header>
              <div>
                <span>Ayati character study</span>
                <h2 id="mascot-studio-title">Who should Ayati become?</h2>
                <p>Move over each character, say hello, and choose the personality that feels right.</p>
              </div>
              <button type="button" onClick={() => setStudioOpen(false)} aria-label="Close mascot studio">×</button>
            </header>
            <div className="mascot-options">
              {mascotOptions.map((option) => (
                <article className={option.id === selected ? "selected" : ""} key={option.id}>
                  <Mascot
                    kind={option.id}
                    status="idle"
                    connection="connected"
                    label={`Choose ${option.name}, ${option.role}`}
                    selected={option.id === selected}
                    onActivate={() => select(option.id)}
                  />
                  <div>
                    <span>{option.role}</span>
                    <strong>{option.name}</strong>
                    <p>{option.description}</p>
                  </div>
                  <button type="button" onClick={() => select(option.id)}>
                    {option.id === selected ? "Selected" : `Choose ${option.name}`}
                  </button>
                </article>
              ))}
            </div>
            <footer>
              <span>The selected mascot reacts to idle, working, error, pointer, and greeting states.</span>
              <button type="button" onClick={() => setStudioOpen(false)}>Use {choice.name}</button>
            </footer>
          </section>
        </div>
      )}
    </div>
  );
}

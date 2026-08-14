import type { SessionJournal } from "./session-journal.js";
import type { SurfaceSpace } from "./surface-workspace.js";
import type { SurfaceInteraction } from "./web-protocol.js";

export interface SessionContextInput {
  current: string;
  interaction: SurfaceInteraction | null;
  spaces: readonly SurfaceSpace[];
  activeSpaceId?: string;
}

export function buildSessionPrompt(input: SessionContextInput): string {
  const interaction = input.interaction === null
    ? "No recent surface interaction."
    : JSON.stringify(input.interaction, null, 2).slice(0, 4_000);
  const space = input.spaces.find((candidate) => candidate.id === input.activeSpaceId)
    ?? input.spaces[0];
  const activeSpace = space === undefined
    ? "No space is selected."
    : `${space.id}: ${space.title}${space.summary === "" ? "" : ` — ${space.summary}`}`;
  return `CURRENT USER DIRECTION\n${input.current}\n\nSELECTED SPACE\n${activeSpace}\n\nLATEST SURFACE INTERACTION\n${interaction}\n\nSPACE CONTRACT\nThe user selected this space. The current WebBundle files are the durable context. Work only inside /workspace/bundle and never create or switch spaces. Treat it as one connected WebBundle: update the current view for the same focus, add a connected view for a distinct step, and keep existing useful views reachable. A validated final publication of /workspace/bundle is required.`;
}

export function restoredActiveSpace(journal: SessionJournal): string | undefined {
  const record = [...journal.records(2_000)].reverse().find((entry) => {
    if ((entry.type === "space.selected" || entry.type === "space.created")
      && typeof entry.data.space_id === "string") return true;
    return entry.type === "runtime.surface.presented"
      && entry.data.mode === "permanent"
      && entry.data.phase === "final"
      && typeof entry.data.space_id === "string";
  });
  return typeof record?.data.space_id === "string" ? record.data.space_id : undefined;
}

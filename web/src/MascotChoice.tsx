import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { isMascotId, type MascotId } from "./mascots";

interface MascotChoiceValue {
  selected: MascotId;
  select: (mascot: MascotId) => void;
}

const storageKey = "ayati.mascot";
const MascotChoiceContext = createContext<MascotChoiceValue | null>(null);

export function MascotChoiceProvider({ children }: { children: ReactNode }) {
  const [selected, select] = useState<MascotId>(readStoredMascot);

  useEffect(() => {
    window.localStorage.setItem(storageKey, selected);
  }, [selected]);

  return (
    <MascotChoiceContext.Provider value={{ selected, select }}>
      {children}
    </MascotChoiceContext.Provider>
  );
}

export function useMascotChoice(): MascotChoiceValue {
  const choice = useContext(MascotChoiceContext);
  if (choice === null) throw new Error("useMascotChoice requires MascotChoiceProvider");
  return choice;
}

function readStoredMascot(): MascotId {
  if (typeof window === "undefined") return "luma";
  const stored = window.localStorage.getItem(storageKey);
  return isMascotId(stored) ? stored : "luma";
}

export const mascotIds = ["luma", "mori", "mimo", "nox"] as const;

export type MascotId = (typeof mascotIds)[number];

export interface MascotOption {
  id: MascotId;
  name: string;
  role: string;
  description: string;
}

export const mascotOptions: MascotOption[] = [
  {
    id: "luma",
    name: "Luma",
    role: "Living idea",
    description: "Bright, decisive, and visibly energized by difficult work.",
  },
  {
    id: "mori",
    name: "Mori",
    role: "Learning sprout",
    description: "A patient teacher who grows a plan into finished work.",
  },
  {
    id: "mimo",
    name: "Mimo",
    role: "Ink shapeshifter",
    description: "Clever, creative, and able to change with every task.",
  },
  {
    id: "nox",
    name: "Nox",
    role: "Page-wing moth",
    description: "A calm observer who finds patterns and explains them clearly.",
  },
];

export function isMascotId(value: string | null): value is MascotId {
  return mascotIds.some((id) => id === value);
}

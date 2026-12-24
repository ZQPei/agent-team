export interface SidebarOrder {
  pinned: string[];
  projects: string[];
  sessions: Record<string, string[]>;
}

export type SidebarChange =
  | { kind: "import"; order: SidebarOrder }
  | { kind: "pin"; id: string; pinned: boolean }
  | { kind: "reorder"; scope: string; ids: string[] };

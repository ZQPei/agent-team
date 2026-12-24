export const cursorPermissions = ["restricted", "development", "trusted"] as const;
export type CursorPermission = (typeof cursorPermissions)[number];
export const defaultCursorPermission: CursorPermission = "development";

export function isCursorPermission(value: unknown): value is CursorPermission {
  return cursorPermissions.some((mode) => mode === value);
}

export interface CursorApproval {
  id: string;
  title: string;
  detail: string;
  mode: CursorPermission;
  expiresAt: number;
}

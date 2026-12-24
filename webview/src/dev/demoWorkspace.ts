// These two workspaces exist only in the browser.
export const DEMO_WS_ID = "replay-demo";
export const DEMO_ARCHIVE_ID = `${DEMO_WS_ID}-archived`;

export function isDemoWorkspace(id: string | null) {
  return id === DEMO_WS_ID || id === DEMO_ARCHIVE_ID;
}

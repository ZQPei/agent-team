import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { cursorConfigRoot } from "./cursor-permissions";

// Cursor CLI and ACP use the same SQLite format but different indexes.
// Keep our ACP sessions separate from the user's CLI and editor sessions.
export function acpDirectory(): string {
  const dir = path.join(cursorConfigRoot(), "agent-team-acp");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

export async function prepareCursorSession(
  cwd: string,
  id: string,
  migrated: boolean,
): Promise<void> {
  if (!/^[a-z0-9][a-z0-9_-]{0,127}$/i.test(id)) throw new Error("Invalid Cursor session ID");
  const root = acpDirectory();
  const dest = path.join(root, id);
  cwd = path.resolve(cwd);
  if (fs.existsSync(dest)) {
    const meta = JSON.parse(fs.readFileSync(path.join(dest, "meta.json"), "utf8")) as {
      cwd: string;
    };
    if (meta.cwd !== cwd || !fs.statSync(path.join(dest, "store.db")).size)
      throw new Error("Cursor ACP session directory mismatch or empty database");
    return;
  }
  if (migrated)
    throw new Error("Cursor ACP history is missing. Restore the session before continuing.");
  // Cursor indexes CLI chats by the MD5 of the absolute working directory.
  const key = createHash("md5").update(cwd).digest("hex");
  const source = path.join(cursorConfigRoot(), "chats", key, id, "store.db");
  if (!fs.existsSync(source))
    throw new Error("Cursor CLI history is missing. Refusing to start an empty session.");
  const stage = fs.mkdtempSync(path.join(root, ".import-"));
  try {
    const file = path.join(stage, "store.db");
    const db = new DatabaseSync(source, { readOnly: true });
    try {
      // SQLite backup includes committed WAL pages, even with the CLI open.
      await backup(db, file);
      db.prepare("ATTACH DATABASE ? AS copy").run(file);
      if (db.prepare("PRAGMA copy.quick_check").get()?.quick_check !== "ok")
        throw new Error("Invalid Cursor history backup");
      for (const table of ["meta", "blobs"]) {
        for (const [a, b] of [
          ["main", "copy"],
          ["copy", "main"],
        ]) {
          if (
            db
              .prepare(`SELECT * FROM ${a}.${table} EXCEPT SELECT * FROM ${b}.${table} LIMIT 1`)
              .get()
          )
            throw new Error("Cursor history changed during import. Please retry.");
        }
        if (!db.prepare(`SELECT 1 FROM copy.${table} LIMIT 1`).get())
          throw new Error("Cursor history is empty");
      }
    } finally {
      db.close();
    }
    fs.writeFileSync(path.join(stage, "meta.json"), JSON.stringify({ schemaVersion: 1, cwd }), {
      mode: 0o600,
    });
    fs.renameSync(stage, dest);
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

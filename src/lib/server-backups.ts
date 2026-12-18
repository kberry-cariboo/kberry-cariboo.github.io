// The server's own backups of the household (supabase/schema.sql, "Nightly
// server backups"): listed and fetched here, restored through the same path as
// a backup file.
import { supabaseClient } from "./supabase-config.js";

export interface ServerBackup {
  id: number;
  takenAt: string;
  savedAt: string | null;
  kind: "nightly" | "manual";
  bytes: number;
  entryCount: number;
}

// The schema is older than the app: the functions are not there yet. Said as
// such, so the panel can explain instead of showing an error.
export const isMissingBackups = (e: { message?: string; code?: string } | null | undefined): boolean =>
  !!e && (e.code === "PGRST202" || /list_server_backups|get_server_backup|take_server_backup|Could not find the function/i.test(e.message || ""));

const toBackup = (r: Record<string, unknown>): ServerBackup => ({
  id: Number(r.id),
  takenAt: String(r.taken_at),
  savedAt: r.saved_at == null ? null : String(r.saved_at),
  kind: r.kind === "manual" ? "manual" : "nightly",
  bytes: Number(r.bytes) || 0,
  entryCount: Number(r.entry_count) || 0,
});

export async function listServerBackups(): Promise<{ backups: ServerBackup[]; missing: boolean }> {
  if (!supabaseClient) return { backups: [], missing: true };
  const { data, error } = await supabaseClient.rpc("list_server_backups");
  if (error) {
    if (isMissingBackups(error)) return { backups: [], missing: true };
    throw new Error(error.message || "Couldn't list the server's backups.");
  }
  return { backups: (Array.isArray(data) ? data : []).map(toBackup), missing: false };
}

export async function fetchServerBackup(id: number): Promise<Record<string, unknown>> {
  if (!supabaseClient) throw new Error("Cloud sync isn't set up.");
  const { data, error } = await supabaseClient.rpc("get_server_backup", { p_id: id });
  if (error) throw new Error(error.message || "Couldn't fetch that backup.");
  if (!data || typeof data !== "object") throw new Error("That backup is no longer on the server.");
  return data as Record<string, unknown>;
}

export async function takeServerBackup(): Promise<void> {
  if (!supabaseClient) throw new Error("Cloud sync isn't set up.");
  const { error } = await supabaseClient.rpc("take_server_backup");
  if (error) throw new Error(error.message || "Couldn't take a backup.");
}

// "Sep 3, 2026, 4:17 AM · 12 KB · 48 entries".
export function describeBackup(b: ServerBackup, locale?: string): string {
  const when = new Date(b.takenAt);
  const date = Number.isNaN(when.getTime()) ? b.takenAt : when.toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
  const size = b.bytes >= 1048576 ? `${(b.bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b.bytes / 1024))} KB`;
  return `${date} \u00b7 ${size} \u00b7 ${b.entryCount} ${b.entryCount === 1 ? "entry" : "entries"}`;
}

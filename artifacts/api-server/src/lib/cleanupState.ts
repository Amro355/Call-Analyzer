import { getSetting, setSetting } from "./database";

export type CleanupState = {
  lastRunAt: string | null;
  lastDeletedCount: number | null;
};

const KEYS = {
  lastRunAt: "last_cleanup_at",
  lastDeletedCount: "last_cleanup_deleted",
} as const;

export function recordCleanupRun(deleted: number): void {
  setSetting(KEYS.lastRunAt, new Date().toISOString());
  setSetting(KEYS.lastDeletedCount, String(deleted));
}

export function getCleanupState(): CleanupState {
  const lastRunAt = getSetting(KEYS.lastRunAt);
  const deletedRaw = getSetting(KEYS.lastDeletedCount);
  return {
    lastRunAt,
    lastDeletedCount: deletedRaw !== null ? Number(deletedRaw) : null,
  };
}

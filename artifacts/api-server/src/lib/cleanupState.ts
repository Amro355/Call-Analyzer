export type CleanupState = {
  lastRunAt: string | null;
  lastDeletedCount: number | null;
};

const state: CleanupState = {
  lastRunAt: null,
  lastDeletedCount: null,
};

export function recordCleanupRun(deleted: number): void {
  state.lastRunAt = new Date().toISOString();
  state.lastDeletedCount = deleted;
}

export function getCleanupState(): CleanupState {
  return { ...state };
}

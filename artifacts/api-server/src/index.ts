import app from "./app";
import { logger } from "./lib/logger";
import { deleteOldAudio, deleteAudio } from "./lib/audioStorage";
import { recordCleanupRun } from "./lib/cleanupState";
import { initDb, queryAll } from "./lib/database";
import { objectStorageClient } from "./lib/objectStorage";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error("PORT environment variable is required but was not provided.");
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

// Initialize PostgreSQL connection and seed demo data if needed
initDb().catch((err) => {
  logger.error({ err }, "Failed to initialize PostgreSQL — exiting");
  process.exit(1);
});

app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");

  const CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000;

  async function runAudioCleanup() {
    logger.info("Running scheduled audio cleanup (files older than 7 days)");
    const deleted = await deleteOldAudio(7);
    recordCleanupRun(deleted);
    logger.info({ deleted }, "Scheduled audio cleanup complete");
  }

  runAudioCleanup();
  setInterval(runAudioCleanup, CLEANUP_INTERVAL_MS);

  async function deleteOrphanedAudioFiles() {
    try {
      const bucketId = process.env["DEFAULT_OBJECT_STORAGE_BUCKET_ID"] ?? "";
      if (!bucketId) return;
      const rows = await queryAll<{ audio_object_path: string }>(
        "SELECT audio_object_path FROM call_analysis WHERE audio_object_path IS NOT NULL",
      );
      const linkedPaths = new Set(rows.map((r) => r.audio_object_path));
      const bucket = objectStorageClient.bucket(bucketId);
      const [gcsFiles] = await bucket.getFiles({ prefix: "callyzer-audio" });
      const orphans = gcsFiles.filter((f) => !linkedPaths.has(f.name));
      if (orphans.length === 0) { logger.info("No orphaned audio files found at startup"); return; }
      logger.info({ count: orphans.length }, "Deleting orphaned audio files at startup");
      await Promise.allSettled(orphans.map((f) => deleteAudio(f.name)));
      logger.info({ count: orphans.length }, "Orphaned audio files deleted at startup");
    } catch (err) {
      logger.warn({ err }, "Startup orphan cleanup failed (non-critical)");
    }
  }

  deleteOrphanedAudioFiles();
});

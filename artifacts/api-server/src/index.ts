import app from "./app";
import { logger } from "./lib/logger";
import { deleteOldAudio } from "./lib/audioStorage";
import { recordCleanupRun } from "./lib/cleanupState";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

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
});

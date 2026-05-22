import { randomUUID } from "crypto";
import { objectStorageClient } from "./objectStorage";
import { logger } from "./logger";

const BUCKET_ID = process.env["DEFAULT_OBJECT_STORAGE_BUCKET_ID"] ?? "";
const AUDIO_PREFIX = "callyzer-audio";

function getBucket() {
  if (!BUCKET_ID) {
    throw new Error("DEFAULT_OBJECT_STORAGE_BUCKET_ID not set — object storage not provisioned");
  }
  return objectStorageClient.bucket(BUCKET_ID);
}

export async function saveAudioBuffer(
  buffer: Buffer,
  filename: string,
): Promise<string> {
  const ext = filename.split(".").pop()?.toLowerCase() ?? "mp3";
  const objectName = `${AUDIO_PREFIX}/${randomUUID()}.${ext}`;
  const bucket = getBucket();
  const file = bucket.file(objectName);

  await file.save(buffer, {
    contentType: getContentType(ext),
    resumable: false,
  });

  logger.info({ objectName, bytes: buffer.length }, "Audio saved to object storage");
  return objectName;
}

export async function loadAudioBuffer(objectName: string): Promise<Buffer> {
  const bucket = getBucket();
  const file = bucket.file(objectName);

  const [exists] = await file.exists();
  if (!exists) {
    throw new Error(`Stored audio not found: ${objectName}`);
  }

  const [contents] = await file.download();
  return contents;
}

export async function deleteAudio(objectName: string): Promise<void> {
  try {
    const bucket = getBucket();
    const file = bucket.file(objectName);
    const [exists] = await file.exists();
    if (exists) {
      await file.delete();
      logger.info({ objectName }, "Audio deleted from object storage");
    }
  } catch (err) {
    logger.warn({ err, objectName }, "Failed to delete audio from object storage (non-critical)");
  }
}

export async function deleteOldAudio(olderThanDays = 7): Promise<number> {
  try {
    const bucket = getBucket();
    const cutoff = new Date(Date.now() - olderThanDays * 86400 * 1000);
    const [files] = await bucket.getFiles({ prefix: AUDIO_PREFIX });
    let deleted = 0;
    for (const file of files) {
      const [meta] = await file.getMetadata();
      const created = new Date(meta.timeCreated as string);
      if (created < cutoff) {
        await file.delete();
        deleted++;
      }
    }
    if (deleted > 0) {
      logger.info({ deleted, olderThanDays }, "Cleaned up old audio files from object storage");
    }
    return deleted;
  } catch (err) {
    logger.warn({ err }, "Audio cleanup failed (non-critical)");
    return 0;
  }
}

function getContentType(ext: string): string {
  const map: Record<string, string> = {
    mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav",
    ogg: "audio/ogg", webm: "audio/webm", aac: "audio/aac",
    flac: "audio/flac", mp4: "video/mp4",
  };
  return map[ext] ?? "audio/mpeg";
}

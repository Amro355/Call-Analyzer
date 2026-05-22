import { randomUUID } from "crypto";
import { objectStorageClient } from "./objectStorage";
import { logger } from "./logger";

const BUCKET_ID = process.env["DEFAULT_OBJECT_STORAGE_BUCKET_ID"] ?? "";
const AUDIO_PREFIX = "callyzer-audio";

const MAX_STORAGE_BYTES =
  parseInt(process.env["AUDIO_STORAGE_MAX_BYTES"] ?? "", 10) ||
  500 * 1024 * 1024; // 500 MB default

const MAX_FILE_BYTES =
  parseInt(process.env["AUDIO_FILE_MAX_BYTES"] ?? "", 10) ||
  50 * 1024 * 1024; // 50 MB per file default

function getBucket() {
  if (!BUCKET_ID) {
    throw new Error("DEFAULT_OBJECT_STORAGE_BUCKET_ID not set — object storage not provisioned");
  }
  return objectStorageClient.bucket(BUCKET_ID);
}

async function getTotalStorageBytes(): Promise<number> {
  const bucket = getBucket();
  const [files] = await bucket.getFiles({ prefix: AUDIO_PREFIX });
  let total = 0;
  for (const file of files) {
    const [meta] = await file.getMetadata();
    total += parseInt((meta.size as string) ?? "0", 10);
  }
  return total;
}

export async function getStorageStats(): Promise<{ storageTotalBytes: number; storageFileCount: number }> {
  try {
    const bucket = getBucket();
    const [files] = await bucket.getFiles({ prefix: AUDIO_PREFIX });
    let storageTotalBytes = 0;
    for (const file of files) {
      const [meta] = await file.getMetadata();
      storageTotalBytes += parseInt((meta.size as string) ?? "0", 10);
    }
    return { storageTotalBytes, storageFileCount: files.length };
  } catch {
    return { storageTotalBytes: 0, storageFileCount: 0 };
  }
}

export async function saveAudioBuffer(
  buffer: Buffer,
  filename: string,
): Promise<string> {
  if (buffer.length > MAX_FILE_BYTES) {
    const mb = (buffer.length / 1024 / 1024).toFixed(1);
    const limitMb = (MAX_FILE_BYTES / 1024 / 1024).toFixed(0);
    logger.warn(
      { bytes: buffer.length, limitBytes: MAX_FILE_BYTES },
      `Audio file rejected: size ${mb} MB exceeds per-file limit of ${limitMb} MB`,
    );
    throw new Error(
      `Audio file too large (${mb} MB). Maximum allowed size is ${limitMb} MB.`,
    );
  }

  const currentBytes = await getTotalStorageBytes();
  if (currentBytes + buffer.length > MAX_STORAGE_BYTES) {
    const usedMb = (currentBytes / 1024 / 1024).toFixed(1);
    const limitMb = (MAX_STORAGE_BYTES / 1024 / 1024).toFixed(0);
    logger.warn(
      { usedBytes: currentBytes, incomingBytes: buffer.length, limitBytes: MAX_STORAGE_BYTES },
      `Audio upload rejected: storage quota exceeded — used ${usedMb} MB of ${limitMb} MB limit`,
    );
    throw new Error(
      `Storage quota exceeded (${usedMb} MB used of ${limitMb} MB). ` +
      `Delete old audio files or wait for the scheduled cleanup.`,
    );
  }

  const ext = filename.split(".").pop()?.toLowerCase() ?? "mp3";
  const objectName = `${AUDIO_PREFIX}/${randomUUID()}.${ext}`;
  const bucket = getBucket();
  const file = bucket.file(objectName);

  await file.save(buffer, {
    contentType: getContentType(ext),
    resumable: false,
  });

  const usedAfterMb = ((currentBytes + buffer.length) / 1024 / 1024).toFixed(1);
  const limitMb = (MAX_STORAGE_BYTES / 1024 / 1024).toFixed(0);
  logger.info(
    { objectName, bytes: buffer.length, usedBytes: currentBytes + buffer.length, limitBytes: MAX_STORAGE_BYTES },
    `Audio saved to object storage (${usedAfterMb} MB / ${limitMb} MB used)`,
  );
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

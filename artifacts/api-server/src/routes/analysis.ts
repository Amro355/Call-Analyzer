import { Router, type IRouter, type Request, type Response } from "express";
import multer from "multer";
import { spawn } from "child_process";
import { getDb } from "../lib/database";
import { logger } from "../lib/logger";
import OpenAI, { toFile } from "openai";

async function normalizeToMp3(input: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const ff = spawn("ffmpeg", [
      "-hide_banner", "-loglevel", "error",
      "-i", "pipe:0",
      "-vn", "-ac", "1", "-ar", "16000",
      "-codec:a", "libmp3lame", "-b:a", "64k",
      "-f", "mp3", "pipe:1",
    ]);
    const chunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    ff.stdout.on("data", (c: Buffer) => chunks.push(c));
    ff.stderr.on("data", (c: Buffer) => errChunks.push(c));
    ff.on("error", reject);
    ff.on("close", (code) => {
      if (code === 0) resolve(Buffer.concat(chunks));
      else reject(new Error(`ffmpeg exited ${code}: ${Buffer.concat(errChunks).toString("utf8").slice(0, 200)}`));
    });
    ff.stdin.on("error", (err) => reject(err));
    ff.stdin.write(input);
    ff.stdin.end();
  });
}
import { saveAudioBuffer, loadAudioBuffer, deleteAudio, deleteOldAudio, getStorageStats } from "../lib/audioStorage";
import { getCleanupState, recordCleanupRun } from "../lib/cleanupState";
import { objectStorageClient } from "../lib/objectStorage";

const groqApiKey = process.env["GROQ_API_KEY"];
if (!groqApiKey) {
  throw new Error("GROQ_API_KEY is not set. Add it in Secrets to enable analysis.");
}
const openai = new OpenAI({
  apiKey: groqApiKey,
  baseURL: "https://api.groq.com/openai/v1",
});
const TRANSCRIPTION_MODEL = "whisper-large-v3";
const ANALYSIS_MODEL = "llama-3.3-70b-versatile";

const router: IRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ["audio/", "video/mp4", "video/webm", "application/octet-stream"];
    if (
      allowed.some((t) => file.mimetype.startsWith(t)) ||
      file.originalname.match(/\.(mp3|m4a|wav|ogg|webm|mp4|aac|flac)$/i)
    ) {
      cb(null, true);
    } else {
      cb(new Error("نوع الملف غير مدعوم. الرجاء رفع ملف صوتي."));
    }
  },
});

type AnalysisRow = {
  id: number;
  phone: string | null;
  call_id: string | null;
  filename: string | null;
  transcription: string | null;
  summary: string | null;
  sentiment: string | null;
  topics: string | null;
  action_items: string | null;
  language: string | null;
  customer_evaluation: string | null;
  status: string | null;
  error_message: string | null;
  audio_object_path: string | null;
  created_at: string;
};

async function processAnalysis(
  buffer: Buffer,
  filename: string,
  phone: string | null,
  call_id: string | null,
  pending_id: number,
): Promise<void> {
  const db = getDb();
  try {
    logger.info({ filename, size: buffer.length }, "Normalizing audio to mp3...");

    // Normalize any input format (AAC, m4a, WAV, webm, …) to mono 16kHz mp3.
    // This guarantees Groq accepts it and keeps payload small.
    let mp3Buffer: Buffer;
    try {
      mp3Buffer = await normalizeToMp3(buffer);
    } catch (err) {
      logger.warn({ err, filename }, "ffmpeg normalize failed — sending original buffer as fallback");
      mp3Buffer = buffer;
    }

    logger.info({ filename, originalSize: buffer.length, mp3Size: mp3Buffer.length }, "Transcribing audio...");

    const audioFile = await toFile(mp3Buffer, "audio.mp3", { type: "audio/mpeg" });

    const transcriptionResp = await openai.audio.transcriptions.create({
      file: audioFile,
      model: TRANSCRIPTION_MODEL,
      response_format: "verbose_json",
    });

    const transcription = transcriptionResp.text ?? "";
    const language = (transcriptionResp as { language?: string }).language ?? "ar";

    logger.info({ chars: transcription.length }, "Transcription done. Analyzing...");

    const analysisResp = await openai.chat.completions.create({
      model: ANALYSIS_MODEL,
      max_tokens: 1024,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: `أنت محلل مكالمات مبيعات محترف. حلّل نص المكالمة المُفرَّغ وأعطِ استجابة JSON فقط بدون أي نص إضافي.
الاستجابة يجب أن تكون بالشكل التالي بالضبط:
{
  "summary": "ملخص المكالمة في 2-3 جمل",
  "sentiment": "إيجابي | سلبي | محايد",
  "topics": ["الموضوع 1", "الموضوع 2"],
  "action_items": ["إجراء مطلوب 1", "إجراء مطلوب 2"],
  "customer_evaluation": "مهتم | غير_مهتم | يحتاج_متابعة",
  "call_type": "استفسار | شكوى | طلب | دعم | مبيعات | أخرى"
}
قيم customer_evaluation المسموحة فقط: مهتم، غير_مهتم، يحتاج_متابعة`,
        },
        {
          role: "user",
          content: `نص المكالمة:\n${transcription}`,
        },
      ],
    });

    let summary = "";
    let sentiment = "محايد";
    let topics: string[] = [];
    let action_items: string[] = [];
    let customer_evaluation: string | null = null;

    try {
      const raw = analysisResp.choices[0]?.message?.content ?? "{}";
      const cleaned = raw.replace(/```json|```/g, "").trim();
      const parsed = JSON.parse(cleaned);
      summary = parsed.summary ?? "";
      sentiment = parsed.sentiment ?? "محايد";
      topics = parsed.topics ?? [];
      action_items = parsed.action_items ?? [];
      const evalRaw = parsed.customer_evaluation ?? null;
      const validEvals = ["مهتم", "غير_مهتم", "يحتاج_متابعة"];
      customer_evaluation = validEvals.includes(evalRaw) ? evalRaw : null;
    } catch {
      summary = analysisResp.choices[0]?.message?.content ?? "";
    }

    // Update the pending row to 'done' with full analysis results
    // Keep audio_object_path so the user can play the recording after analysis
    db.prepare(`
      UPDATE call_analysis SET
        transcription = ?, summary = ?, sentiment = ?,
        topics = ?, action_items = ?, language = ?,
        customer_evaluation = ?, status = 'done',
        error_message = NULL,
        created_at = datetime('now')
      WHERE id = ?
    `).run(
      transcription, summary, sentiment,
      JSON.stringify(topics), JSON.stringify(action_items), language,
      customer_evaluation, pending_id,
    );

    logger.info({ call_id, customer_evaluation, pending_id }, "Analysis saved to DB");

    // Sync to Google Sheets (non-critical)
    if (call_id) {
      try {
        const { appendAnalysisToSheet } = await import("../lib/sheets.js");
        await appendAnalysisToSheet([{ call_id, summary, sentiment, customer_evaluation, transcription }]);
      } catch { /* sheets sync is optional */ }
    }

    // Update عملاء محتملون آخر تقييم if customer_evaluation is set
    if (call_id && customer_evaluation) {
      try {
        const { updateLeadEvaluation } = await import("../lib/sheets.js");
        const effectivePhone = phone ?? (db.prepare("SELECT phone FROM calls WHERE call_id = ?").get(call_id) as { phone: string } | undefined)?.phone ?? null;
        if (effectivePhone) await updateLeadEvaluation(effectivePhone, customer_evaluation);
      } catch { /* non-critical */ }
    }
  } catch (err) {
    logger.error({ err, filename, call_id }, "Background analysis failed");
    // Mark the pending row as failed so the UI can show a retry option
    // Keep audio_object_path so automatic retry can reuse the stored file
    try {
      const errMsg = err instanceof Error ? err.message : String(err);
      db.prepare(`UPDATE call_analysis SET status = 'failed', error_message = ? WHERE id = ?`)
        .run(errMsg, pending_id);
    } catch { /* best effort */ }
  }
}

// POST /api/analysis/upload — returns 202 immediately, processes in background
router.post(
  "/analysis/upload",
  upload.single("audio"),
  async (req: Request, res: Response): Promise<void> => {
    if (!req.file) {
      res.status(400).json({ error: "لم يتم إرفاق ملف صوتي" });
      return;
    }

    const phone = typeof req.body.phone === "string" ? req.body.phone : null;
    const call_id = typeof req.body.call_id === "string" ? req.body.call_id : null;
    const filename = req.file.originalname;
    const buffer = req.file.buffer;
    const newCallersOnly = req.headers["x-new-callers-only"] === "true";

    // Guard (fail-closed): in "new callers only" mode, skip unless call_id resolves to is_first_call=1.
    // Missing call_id → skip (cannot confirm new-caller status).
    // Unknown call_id → skip (not yet synced = not confirmed new).
    if (newCallersOnly) {
      if (!call_id) {
        res.status(200).json({ skipped: true, reason: "no_call_id" });
        return;
      }
      const db = getDb();
      const callRow = db
        .prepare("SELECT is_first_call FROM calls WHERE call_id = ?")
        .get(call_id) as { is_first_call: number } | undefined;
      if (!callRow || callRow.is_first_call !== 1) {
        res.status(200).json({ skipped: true, reason: "not_new_caller" });
        return;
      }
    }

    // Insert a 'pending' row immediately so the UI can show progress
    const db = getDb();
    let pendingId: number;
    if (call_id) {
      // Upsert: if a row exists for this call_id, reset it to pending
      const existing = db
        .prepare("SELECT id FROM call_analysis WHERE call_id = ?")
        .get(call_id) as { id: number } | undefined;
      if (existing) {
        db.prepare(`UPDATE call_analysis SET status = 'pending', error_message = NULL, filename = ?, phone = ?, audio_object_path = NULL, created_at = datetime('now') WHERE id = ?`)
          .run(filename, phone, existing.id);
        pendingId = existing.id;
      } else {
        const ins = db.prepare(`INSERT INTO call_analysis (phone, call_id, filename, status) VALUES (?, ?, ?, 'pending')`).run(phone, call_id, filename);
        pendingId = ins.lastInsertRowid as number;
      }
    } else {
      const ins = db.prepare(`INSERT INTO call_analysis (phone, call_id, filename, status) VALUES (?, NULL, ?, 'pending')`).run(phone, filename);
      pendingId = ins.lastInsertRowid as number;
    }

    // Respond immediately — analysis continues in background
    res.status(202).json({ status: "processing", filename, call_id, pending_id: pendingId });

    // Fire-and-forget: save audio to object storage then run analysis
    (async () => {
      try {
        const audioObjectPath = await saveAudioBuffer(buffer, filename);
        db.prepare("UPDATE call_analysis SET audio_object_path = ? WHERE id = ?")
          .run(audioObjectPath, pendingId);
      } catch (err) {
        logger.warn({ err }, "Failed to save audio to object storage — retry will require re-upload");
      }
      await processAnalysis(buffer, filename, phone, call_id, pendingId);
    })().catch((err) => logger.error({ err }, "processAnalysis unhandled rejection"));
  },
);

// POST /api/analysis/retry/:call_id
// Without a file → looks up stored audio in object storage and retries automatically.
//   If no stored audio is found, returns { needs_upload: true } so the dashboard can open a file picker.
// With a file → processes the provided audio immediately and returns 202.
router.post(
  "/analysis/retry/:call_id",
  upload.single("audio"),
  async (req: Request, res: Response): Promise<void> => {
    const { call_id } = req.params;
    const db = getDb();

    const callRow = db
      .prepare("SELECT call_id, phone FROM calls WHERE call_id = ?")
      .get(call_id) as { call_id: string; phone: string } | undefined;

    if (!callRow) {
      res.status(404).json({ error: "المكالمة غير موجودة" });
      return;
    }

    // Check for a stored analysis row with an audio path
    const analysisRow = db
      .prepare("SELECT id, filename, audio_object_path FROM call_analysis WHERE call_id = ? ORDER BY id DESC LIMIT 1")
      .get(call_id) as { id: number; filename: string | null; audio_object_path: string | null } | undefined;

    // Case 1: no file attached, but we have stored audio — automatic retry
    if (!req.file && analysisRow?.audio_object_path) {
      const storedPath = analysisRow.audio_object_path;
      const filename = analysisRow.filename ?? "recording.mp3";

      // Reset the row back to pending
      db.prepare(`UPDATE call_analysis SET status = 'pending', error_message = NULL, created_at = datetime('now') WHERE id = ?`)
        .run(analysisRow.id);

      res.status(202).json({ status: "processing", filename, call_id, pending_id: analysisRow.id, source: "stored_audio" });

      // Load stored audio and process in background
      (async () => {
        try {
          const buffer = await loadAudioBuffer(storedPath);
          await processAnalysis(buffer, filename, callRow.phone, call_id, analysisRow.id);
        } catch (err) {
          logger.error({ err, call_id }, "Retry with stored audio failed — marking needs_upload");
          // Clear the stale path so client will prompt for re-upload next time
          db.prepare("UPDATE call_analysis SET status = 'failed', error_message = ?, audio_object_path = NULL WHERE id = ?")
            .run(err instanceof Error ? err.message : String(err), analysisRow.id);
        }
      })().catch((err) => logger.error({ err }, "retry background unhandled rejection"));

      return;
    }

    // Case 2: no file attached and no stored audio — tell the client to re-upload
    if (!req.file) {
      res.status(200).json({ needs_upload: true, reason: "no_stored_audio" });
      return;
    }

    // Case 3: a new file was provided — process it
    const filename = req.file.originalname;
    const buffer = req.file.buffer;

    // Reset or insert pending row for retry
    let pendingId: number;
    if (analysisRow) {
      db.prepare(`UPDATE call_analysis SET status = 'pending', error_message = NULL, filename = ?, audio_object_path = NULL, created_at = datetime('now') WHERE id = ?`)
        .run(filename, analysisRow.id);
      pendingId = analysisRow.id;
    } else {
      const ins = db.prepare(`INSERT INTO call_analysis (phone, call_id, filename, status) VALUES (?, ?, ?, 'pending')`).run(callRow.phone, call_id, filename);
      pendingId = ins.lastInsertRowid as number;
    }

    res.status(202).json({ status: "processing", filename, call_id, pending_id: pendingId });

    // Save the new file to object storage for future retries, then process
    (async () => {
      try {
        const audioObjectPath = await saveAudioBuffer(buffer, filename);
        db.prepare("UPDATE call_analysis SET audio_object_path = ? WHERE id = ?")
          .run(audioObjectPath, pendingId);
      } catch (err) {
        logger.warn({ err }, "Failed to save retry audio to object storage");
      }
      await processAnalysis(buffer, filename, callRow.phone, call_id, pendingId);
    })().catch((err) => logger.error({ err }, "processAnalysis retry unhandled rejection"));
  },
);

// POST /api/analysis/cleanup — delete audio files older than N days (default 7)
// This can be called periodically (e.g. from a cron job or health endpoint)
router.post("/analysis/cleanup", async (_req: Request, res: Response): Promise<void> => {
  const deleted = await deleteOldAudio(7);
  recordCleanupRun(deleted);
  res.json({ deleted });
});

// GET /api/analysis/cleanup-status — returns last cleanup run time, deleted count, and current storage stats
router.get("/analysis/cleanup-status", async (_req: Request, res: Response): Promise<void> => {
  const [cleanupState, storageStats] = await Promise.all([
    Promise.resolve(getCleanupState()),
    getStorageStats(),
  ]);
  res.json({ ...cleanupState, ...storageStats });
});

router.get("/analysis", (_req: Request, res: Response): void => {
  const db = getDb();
  const rows = db
    .prepare("SELECT * FROM call_analysis ORDER BY created_at DESC LIMIT 100")
    .all() as AnalysisRow[];

  res.json(
    rows.map((r) => ({
      ...r,
      topics: safeParseJson(r.topics, []),
      action_items: safeParseJson(r.action_items, []),
      customer_evaluation: r.customer_evaluation ?? null,
      status: r.status ?? "done",
      error_message: r.error_message ?? null,
      has_stored_audio: !!r.audio_object_path,
    })),
  );
});

router.get("/analysis/by-call/:call_id", (req: Request, res: Response): void => {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM call_analysis WHERE call_id = ? ORDER BY created_at DESC LIMIT 1")
    .get(req.params.call_id) as AnalysisRow | undefined;
  if (!row) {
    res.status(404).json({ error: "التحليل غير موجود بعد" });
    return;
  }
  res.json({
    ...row,
    topics: safeParseJson(row.topics, []),
    action_items: safeParseJson(row.action_items, []),
    customer_evaluation: row.customer_evaluation ?? null,
    has_stored_audio: !!row.audio_object_path,
  });
});

router.get("/analysis/:id", (req: Request, res: Response): void => {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM call_analysis WHERE id = ?")
    .get(req.params.id) as AnalysisRow | undefined;
  if (!row) {
    res.status(404).json({ error: "التحليل غير موجود" });
    return;
  }
  res.json({
    ...row,
    topics: safeParseJson(row.topics, []),
    action_items: safeParseJson(row.action_items, []),
    customer_evaluation: row.customer_evaluation ?? null,
    has_stored_audio: !!row.audio_object_path,
  });
});

// GET /api/analysis/audio/storage-list — list all audio files in object storage
router.get("/analysis/audio/storage-list", async (_req: Request, res: Response): Promise<void> => {
  try {
    const db = getDb();
    const linkedPaths = new Set(
      (db.prepare("SELECT audio_object_path FROM call_analysis WHERE audio_object_path IS NOT NULL").all() as { audio_object_path: string }[])
        .map((r) => r.audio_object_path)
    );

    const bucketId = process.env["DEFAULT_OBJECT_STORAGE_BUCKET_ID"] ?? "";
    if (!bucketId) { res.json({ files: [] }); return; }

    const bucket = objectStorageClient.bucket(bucketId);
    const [gcsFiles] = await bucket.getFiles({ prefix: "callyzer-audio" });

    const files = gcsFiles.map((f) => ({
      objectPath: f.name,
      isOrphaned: !linkedPaths.has(f.name),
    }));
    res.json({ files });
  } catch (err) {
    logger.error({ err }, "Failed to list storage files");
    res.json({ files: [] });
  }
});

// GET /api/analysis/audio/object?path=callyzer-audio/... — stream audio by object storage path
router.get("/analysis/audio/object", async (req: Request, res: Response): Promise<void> => {
  const objectPath = typeof req.query["path"] === "string" ? req.query["path"] : "";
  if (!objectPath || !objectPath.startsWith("callyzer-audio/")) {
    res.status(400).json({ error: "مسار غير مسموح به" });
    return;
  }
  try {
    const buffer = await loadAudioBuffer(objectPath);
    const ext = objectPath.split(".").pop()?.toLowerCase() ?? "mp3";
    const mimeMap: Record<string, string> = {
      mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav",
      ogg: "audio/ogg", webm: "audio/webm", aac: "audio/aac",
      flac: "audio/flac", mp4: "video/mp4",
    };
    res.setHeader("Content-Type", mimeMap[ext] ?? "audio/mpeg");
    res.setHeader("Content-Length", buffer.length);
    res.setHeader("Accept-Ranges", "bytes");
    res.send(buffer);
  } catch (err) {
    logger.error({ err, objectPath }, "Failed to stream audio by object path");
    res.status(404).json({ error: "تعذّر تحميل الملف الصوتي" });
  }
});

// GET /api/analysis/audio/:id — stream stored audio file for a given analysis row
router.get("/analysis/audio/:id", async (req: Request, res: Response): Promise<void> => {
  const db = getDb();
  const row = db
    .prepare("SELECT audio_object_path, filename FROM call_analysis WHERE id = ?")
    .get(req.params.id) as { audio_object_path: string | null; filename: string | null } | undefined;

  if (!row) {
    res.status(404).json({ error: "التحليل غير موجود" });
    return;
  }
  if (!row.audio_object_path) {
    res.status(404).json({ error: "لا يوجد ملف صوتي مخزّن لهذا التحليل" });
    return;
  }

  try {
    const buffer = await loadAudioBuffer(row.audio_object_path);
    const ext = (row.filename ?? "audio.mp3").split(".").pop()?.toLowerCase() ?? "mp3";
    const mimeMap: Record<string, string> = {
      mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav",
      ogg: "audio/ogg", webm: "audio/webm", aac: "audio/aac",
      flac: "audio/flac", mp4: "video/mp4",
    };
    const contentType = mimeMap[ext] ?? "audio/mpeg";
    const filename = row.filename ?? `audio.${ext}`;

    res.setHeader("Content-Type", contentType);
    res.setHeader("Content-Length", buffer.length);
    res.setHeader("Content-Disposition", `inline; filename="${filename}"`);
    res.setHeader("Accept-Ranges", "bytes");
    res.send(buffer);
  } catch (err) {
    logger.error({ err, id: req.params.id }, "Failed to stream audio file");
    res.status(404).json({ error: "تعذّر تحميل الملف الصوتي" });
  }
});

// GET /api/analysis/audio/by-call/:call_id — stream stored audio by call_id
router.get("/analysis/audio/by-call/:call_id", async (req: Request, res: Response): Promise<void> => {
  const db = getDb();
  const row = db
    .prepare("SELECT id, audio_object_path, filename FROM call_analysis WHERE call_id = ? ORDER BY id DESC LIMIT 1")
    .get(req.params.call_id) as { id: number; audio_object_path: string | null; filename: string | null } | undefined;

  if (!row) {
    res.status(404).json({ error: "لا يوجد تحليل لهذه المكالمة" });
    return;
  }
  if (!row.audio_object_path) {
    res.status(404).json({ error: "لا يوجد ملف صوتي مخزّن لهذه المكالمة" });
    return;
  }

  try {
    const buffer = await loadAudioBuffer(row.audio_object_path);
    const ext = (row.filename ?? "audio.mp3").split(".").pop()?.toLowerCase() ?? "mp3";
    const mimeMap: Record<string, string> = {
      mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav",
      ogg: "audio/ogg", webm: "audio/webm", aac: "audio/aac",
      flac: "audio/flac", mp4: "video/mp4",
    };
    const contentType = mimeMap[ext] ?? "audio/mpeg";
    const filename = row.filename ?? `audio.${ext}`;

    res.setHeader("Content-Type", contentType);
    res.setHeader("Content-Length", buffer.length);
    res.setHeader("Content-Disposition", `inline; filename="${filename}"`);
    res.setHeader("Accept-Ranges", "bytes");
    res.send(buffer);
  } catch (err) {
    logger.error({ err, call_id: req.params.call_id }, "Failed to stream audio file by call_id");
    res.status(404).json({ error: "تعذّر تحميل الملف الصوتي" });
  }
});

function safeParseJson<T>(val: string | null, fallback: T): T {
  if (!val) return fallback;
  try {
    return JSON.parse(val);
  } catch {
    return fallback;
  }
}

export default router;

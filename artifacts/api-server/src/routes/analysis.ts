import { Router, type IRouter, type Request, type Response } from "express";
import multer from "multer";
import { getDb } from "../lib/database";
import { logger } from "../lib/logger";
import { processAnalysis } from "../lib/analysisProcessor";
import { saveAudioBuffer, loadAudioBuffer, deleteAudio, deleteOldAudio, getStorageStats } from "../lib/audioStorage";
import { getCleanupState, recordCleanupRun } from "../lib/cleanupState";
import { objectStorageClient } from "../lib/objectStorage";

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

/**
 * Extract customer phone from Cube ACR / standard recording filenames.
 * Handles:  phone_20260522-184323_0550231107.m4a
 *           phone_20260522-184323_0550231107_1779522220166.m4a
 * Returns the segment that looks like a phone number (7-15 digits, optionally +prefix).
 */
function extractPhoneFromFilename(filename: string): string | null {
  const base = filename.replace(/\.[^.]+$/, ""); // strip extension
  // Cube ACR specific: phone_DATE-TIME_PHONE or phone_DATE-TIME_PHONE_CALLID
  const cubeMatch = base.match(/^phone_\d{8}-\d{6}_(\+?\d{7,15})/);
  if (cubeMatch) return cubeMatch[1];
  // Generic: split by separators and find a phone-like segment
  const parts = base.split(/[_\-\s]+/);
  for (const p of parts) {
    if (/^\+?\d{9,15}$/.test(p)) return p;
  }
  return null;
}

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
  caller_name: string | null;
};

// POST /api/analysis/upload — returns 202 immediately, processes in background
router.post(
  "/analysis/upload",
  upload.single("audio"),
  async (req: Request, res: Response): Promise<void> => {
    if (!req.file) {
      res.status(400).json({ error: "لم يتم إرفاق ملف صوتي" });
      return;
    }

    const manualPhone = typeof req.body.phone === "string" && req.body.phone.trim() ? req.body.phone.trim() : null;
    const call_id = typeof req.body.call_id === "string" ? req.body.call_id : null;
    // Prefer the explicit header sent by the mobile app (guards against RN sending cache path basename).
    // Fallback: strip any saf_<timestamp>_ prefix that may leak from the cache URI.
    const rawFilename = (typeof req.headers["x-original-filename"] === "string" && req.headers["x-original-filename"].trim())
      ? req.headers["x-original-filename"].trim()
      : req.file.originalname;
    const filename = rawFilename.replace(/^saf_\d+_/, "").replace(/^saf_latest_\d+_/, "");
    // Auto-extract from filename if not provided manually
    // Handles: phone_YYYYMMDD-HHMMSS_0550231107.m4a  and  phone_YYYYMMDD-HHMMSS_0550231107_CALLID.m4a
    const phone = manualPhone ?? extractPhoneFromFilename(filename);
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

// DELETE /api/analysis/all — delete every analysis row + their stored audio
router.delete("/analysis/all", async (req: Request, res: Response): Promise<void> => {
  const db = getDb();
  const rows = db.prepare("SELECT id, audio_object_path FROM call_analysis").all() as { id: number; audio_object_path: string | null }[];
  db.prepare("DELETE FROM call_analysis").run();
  await Promise.allSettled(
    rows.filter((r) => r.audio_object_path).map((r) => deleteAudio(r.audio_object_path!))
  );
  res.json({ deleted: rows.length });
});

// DELETE /api/analysis/:id — dismiss/delete a failed (or any) analysis row
router.delete("/analysis/:id", async (req: Request, res: Response): Promise<void> => {
  const db = getDb();
  const id = parseInt(req.params.id);
  if (isNaN(id)) { res.status(400).json({ error: "معرّف غير صالح" }); return; }
  const row = db.prepare("SELECT id, audio_object_path FROM call_analysis WHERE id = ?").get(id) as { id: number; audio_object_path: string | null } | undefined;
  if (!row) { res.status(404).json({ error: "التحليل غير موجود" }); return; }
  db.prepare("DELETE FROM call_analysis WHERE id = ?").run(id);
  let audioDeleted = false;
  let audioError: string | null = null;
  if (row.audio_object_path) {
    try {
      await deleteAudio(row.audio_object_path);
      audioDeleted = true;
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      audioError = message;
      logger.warn({ err, id }, "Failed to delete audio from object storage after row deletion");
    }
  }
  res.json({ deleted: true, audioDeleted, audioError });
});

// POST /api/analysis/retry-id/:id — retry a failed analysis row by its numeric id
// Works even when the row has no call_id (e.g. manually uploaded files)
router.post("/analysis/retry-id/:id", async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id);
  if (isNaN(id)) { res.status(400).json({ error: "معرّف غير صالح" }); return; }
  const db = getDb();
  const row = db.prepare("SELECT id, filename, phone, call_id, audio_object_path FROM call_analysis WHERE id = ?")
    .get(id) as { id: number; filename: string | null; phone: string | null; call_id: string | null; audio_object_path: string | null } | undefined;
  if (!row) { res.status(404).json({ error: "التحليل غير موجود" }); return; }
  if (!row.audio_object_path) { res.status(200).json({ needs_upload: true, reason: "no_stored_audio" }); return; }
  db.prepare("UPDATE call_analysis SET status = 'pending', error_message = NULL, created_at = datetime('now') WHERE id = ?").run(id);
  res.status(202).json({ status: "processing", id, filename: row.filename, source: "stored_audio" });
  (async () => {
    try {
      const buffer = await loadAudioBuffer(row.audio_object_path!);
      await processAnalysis(buffer, row.filename ?? "recording.mp4", row.phone, row.call_id, id);
    } catch (err) {
      logger.error({ err, id }, "retry-id failed");
      db.prepare("UPDATE call_analysis SET status = 'failed', error_message = ? WHERE id = ?")
        .run(err instanceof Error ? err.message : String(err), id);
    }
  })().catch((err) => logger.error({ err }, "retry-id unhandled"));
});

// POST /api/analysis/analyze-orphan — analyze an existing audio file in object storage
// Body: { objectPath: string, phone?: string }
router.post("/analysis/analyze-orphan", async (req: Request, res: Response): Promise<void> => {
  const objectPath = typeof req.body?.objectPath === "string" ? req.body.objectPath : "";
  const phone = typeof req.body?.phone === "string" ? req.body.phone : null;
  if (!objectPath || !objectPath.startsWith("callyzer-audio/")) {
    res.status(400).json({ error: "مسار غير صالح" }); return;
  }
  const db = getDb();
  const existing = db.prepare("SELECT id FROM call_analysis WHERE audio_object_path = ?").get(objectPath) as { id: number } | undefined;
  if (existing) {
    res.status(409).json({ error: "هذا الملف مرتبط بتحليل بالفعل", id: existing.id }); return;
  }
  const filename = objectPath.split("/").pop() ?? "recording.mp3";
  const ins = db.prepare(`INSERT INTO call_analysis (phone, call_id, filename, status, audio_object_path) VALUES (?, NULL, ?, 'pending', ?)`).run(phone, filename, objectPath);
  const pendingId = ins.lastInsertRowid as number;
  res.status(202).json({ status: "processing", filename, pending_id: pendingId });

  (async () => {
    try {
      const buffer = await loadAudioBuffer(objectPath);
      await processAnalysis(buffer, filename, phone, null, pendingId);
    } catch (err) {
      logger.error({ err, objectPath }, "Orphan analysis failed");
      db.prepare(`UPDATE call_analysis SET status='failed', error_message=? WHERE id=?`)
        .run(err instanceof Error ? err.message : String(err), pendingId);
    }
  })().catch((err) => logger.error({ err }, "analyze-orphan unhandled rejection"));
});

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

// GET /api/analysis/by-phone/:phone — all analyses for a specific customer phone number
router.get("/analysis/by-phone/:phone", (req: Request, res: Response): void => {
  const db = getDb();
  const phone = decodeURIComponent(req.params.phone);

  const contact = db
    .prepare("SELECT * FROM contacts WHERE phone = ?")
    .get(phone) as { id: number; phone: string; name: string | null; call_count: number; first_seen: string | null; last_seen: string | null; notes: string | null; tags: string | null } | undefined;

  const rows = db
    .prepare("SELECT * FROM call_analysis WHERE phone = ? ORDER BY created_at DESC")
    .all(phone) as AnalysisRow[];

  const analyses = rows.map((r) => ({
    ...r,
    topics: safeParseJson(r.topics, []),
    action_items: safeParseJson(r.action_items, []),
    customer_evaluation: r.customer_evaluation ?? null,
    status: r.status ?? "done",
    error_message: r.error_message ?? null,
    has_stored_audio: !!r.audio_object_path,
  }));

  const doneAnalyses = analyses.filter((a) => a.status === "done");
  const evalCounts: Record<string, number> = {};
  for (const a of doneAnalyses) {
    if (a.customer_evaluation) {
      evalCounts[a.customer_evaluation] = (evalCounts[a.customer_evaluation] ?? 0) + 1;
    }
  }

  const lastAnalysis = analyses[0]?.created_at ?? null;

  res.json({
    contact: contact ?? { phone, name: null, call_count: 0, first_seen: null, last_seen: null, notes: null, tags: null },
    analyses,
    stats: {
      total_analyses: analyses.length,
      last_analysis: lastAnalysis,
      evaluation_counts: evalCounts,
    },
  });
});

router.get("/analysis", (_req: Request, res: Response): void => {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT ca.*,
        COALESCE(c.caller_name, co.name) AS caller_name
      FROM call_analysis ca
      LEFT JOIN calls c ON ca.call_id IS NOT NULL AND c.call_id = ca.call_id
      LEFT JOIN contacts co ON ca.phone IS NOT NULL AND co.phone = ca.phone
      ORDER BY ca.created_at DESC LIMIT 100
    `)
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
      caller_name: r.caller_name ?? null,
    })),
  );
});

router.get("/analysis/by-call/:call_id", (req: Request, res: Response): void => {
  const db = getDb();
  const row = db
    .prepare(`
      SELECT ca.*,
        COALESCE(c.caller_name, co.name) AS caller_name
      FROM call_analysis ca
      LEFT JOIN calls c ON ca.call_id IS NOT NULL AND c.call_id = ca.call_id
      LEFT JOIN contacts co ON ca.phone IS NOT NULL AND co.phone = ca.phone
      WHERE ca.call_id = ?
      ORDER BY ca.created_at DESC LIMIT 1
    `)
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
    caller_name: row.caller_name ?? null,
  });
});

router.get("/analysis/:id", (req: Request, res: Response): void => {
  const db = getDb();
  const row = db
    .prepare(`
      SELECT ca.*,
        COALESCE(c.caller_name, co.name) AS caller_name
      FROM call_analysis ca
      LEFT JOIN calls c ON ca.call_id IS NOT NULL AND c.call_id = ca.call_id
      LEFT JOIN contacts co ON ca.phone IS NOT NULL AND co.phone = ca.phone
      WHERE ca.id = ?
    `)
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
    caller_name: row.caller_name ?? null,
  });
});

// DELETE /api/analysis/audio/orphans/all — delete all orphaned audio files (not linked to any analysis)
router.delete("/analysis/audio/orphans/all", async (_req: Request, res: Response): Promise<void> => {
  try {
    const db = getDb();
    const linkedPaths = new Set(
      (db.prepare("SELECT audio_object_path FROM call_analysis WHERE audio_object_path IS NOT NULL").all() as { audio_object_path: string }[])
        .map((r) => r.audio_object_path)
    );

    const bucketId = process.env["DEFAULT_OBJECT_STORAGE_BUCKET_ID"] ?? "";
    if (!bucketId) { res.json({ deleted: 0 }); return; }

    const bucket = objectStorageClient.bucket(bucketId);
    const [gcsFiles] = await bucket.getFiles({ prefix: "callyzer-audio" });

    const orphans = gcsFiles.filter((f) => !linkedPaths.has(f.name));
    let deleted = 0;
    for (const f of orphans) {
      try {
        await deleteAudio(f.name);
        deleted++;
      } catch (err) {
        logger.warn({ err, path: f.name }, "Failed to delete orphan during bulk delete");
      }
    }
    res.json({ deleted });
  } catch (err) {
    logger.error({ err }, "Failed to bulk-delete orphans");
    res.status(500).json({ error: "فشل حذف الملفات اليتيمة" });
  }
});

// DELETE /api/analysis/audio/orphan?path=callyzer-audio/... — delete a single orphaned audio file
router.delete("/analysis/audio/orphan", async (req: Request, res: Response): Promise<void> => {
  const objectPath = typeof req.query["path"] === "string" ? req.query["path"] : "";
  if (!objectPath || !objectPath.startsWith("callyzer-audio/")) {
    res.status(400).json({ error: "مسار غير صالح" }); return;
  }
  const db = getDb();
  const linked = db.prepare("SELECT id FROM call_analysis WHERE audio_object_path = ?").get(objectPath) as { id: number } | undefined;
  if (linked) {
    res.status(409).json({ error: "هذا الملف مرتبط بسجل تحليل ولا يمكن حذفه من هنا" }); return;
  }
  await deleteAudio(objectPath);
  res.json({ deleted: true });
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

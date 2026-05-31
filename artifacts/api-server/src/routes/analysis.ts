import { Router, type IRouter, type Request, type Response } from "express";
import multer from "multer";
import { queryOne, queryAll, queryRun, queryInsert } from "../lib/database";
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

function extractPhoneFromFilename(filename: string): string | null {
  const base = filename.replace(/\.[^.]+$/, "");
  const cubeMatch = base.match(/^phone_\d{8}-\d{6}_(\+?\d{7,15})/);
  if (cubeMatch) return cubeMatch[1];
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

function safeParseJson<T>(str: string | null | undefined, fallback: T): T {
  if (!str) return fallback;
  try { return JSON.parse(str) as T; } catch { return fallback; }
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

    const manualPhone = typeof req.body.phone === "string" && req.body.phone.trim() ? req.body.phone.trim() : null;
    const call_id = typeof req.body.call_id === "string" ? req.body.call_id : null;
    const rawFilename = (typeof req.headers["x-original-filename"] === "string" && req.headers["x-original-filename"].trim())
      ? req.headers["x-original-filename"].trim()
      : req.file.originalname;
    const filename = rawFilename.replace(/^saf_\d+_/, "").replace(/^saf_latest_\d+_/, "");
    const phone = manualPhone ?? extractPhoneFromFilename(filename);
    const buffer = req.file.buffer;
    const newCallersOnly = req.headers["x-new-callers-only"] === "true";

    if (newCallersOnly && call_id) {
      const callRow = await queryOne<{ is_first_call: number }>(
        "SELECT is_first_call FROM calls WHERE call_id = $1",
        [call_id],
      );
      if (!callRow || callRow.is_first_call !== 1) {
        res.status(200).json({ skipped: true, reason: "not_new_caller" });
        return;
      }
    }

    let pendingId: number;
    if (call_id) {
      const existing = await queryOne<{ id: number }>(
        "SELECT id FROM call_analysis WHERE call_id = $1",
        [call_id],
      );
      if (existing) {
        await queryRun(
          `UPDATE call_analysis SET status = 'pending', error_message = NULL, filename = $1, phone = $2, audio_object_path = NULL, created_at = NOW()::text WHERE id = $3`,
          [filename, phone, existing.id],
        );
        pendingId = existing.id;
      } else {
        pendingId = await queryInsert(
          `INSERT INTO call_analysis (phone, call_id, filename, status) VALUES ($1, $2, $3, 'pending') RETURNING id`,
          [phone, call_id, filename],
        );
      }
    } else {
      pendingId = await queryInsert(
        `INSERT INTO call_analysis (phone, call_id, filename, status) VALUES ($1, NULL, $2, 'pending') RETURNING id`,
        [phone, filename],
      );
    }

    res.status(202).json({ status: "processing", filename, call_id, pending_id: pendingId });

    (async () => {
      try {
        const audioObjectPath = await saveAudioBuffer(buffer, filename);
        await queryRun(
          "UPDATE call_analysis SET audio_object_path = $1 WHERE id = $2",
          [audioObjectPath, pendingId],
        );
      } catch (err) {
        logger.warn({ err }, "Failed to save audio to object storage — retry will require re-upload");
      }
      await processAnalysis(buffer, filename, phone, call_id, pendingId);
    })().catch((err) => logger.error({ err }, "processAnalysis unhandled rejection"));
  },
);

// POST /api/analysis/retry/:call_id
router.post(
  "/analysis/retry/:call_id",
  upload.single("audio"),
  async (req: Request, res: Response): Promise<void> => {
    const { call_id } = req.params;

    const callRow = await queryOne<{ call_id: string; phone: string }>(
      "SELECT call_id, phone FROM calls WHERE call_id = $1",
      [call_id],
    );
    if (!callRow) {
      res.status(404).json({ error: "المكالمة غير موجودة" });
      return;
    }

    const analysisRow = await queryOne<{ id: number; filename: string | null; audio_object_path: string | null }>(
      "SELECT id, filename, audio_object_path FROM call_analysis WHERE call_id = $1 ORDER BY id DESC LIMIT 1",
      [call_id],
    );

    if (!req.file && analysisRow?.audio_object_path) {
      const storedPath = analysisRow.audio_object_path;
      const filename = analysisRow.filename ?? "recording.mp3";
      await queryRun(
        `UPDATE call_analysis SET status = 'pending', error_message = NULL, created_at = NOW()::text WHERE id = $1`,
        [analysisRow.id],
      );
      res.status(202).json({ status: "processing", filename, call_id, pending_id: analysisRow.id, source: "stored_audio" });

      (async () => {
        try {
          const buffer = await loadAudioBuffer(storedPath);
          await processAnalysis(buffer, filename, callRow.phone, call_id, analysisRow.id);
        } catch (err) {
          logger.error({ err, call_id }, "Retry with stored audio failed");
          await queryRun(
            "UPDATE call_analysis SET status = 'failed', error_message = $1, audio_object_path = NULL WHERE id = $2",
            [err instanceof Error ? err.message : String(err), analysisRow.id],
          );
        }
      })().catch((err) => logger.error({ err }, "retry background unhandled rejection"));
      return;
    }

    if (!req.file) {
      res.status(200).json({ needs_upload: true, reason: "no_stored_audio" });
      return;
    }

    const filename = req.file.originalname;
    const buffer = req.file.buffer;
    let pendingId: number;
    if (analysisRow) {
      await queryRun(
        `UPDATE call_analysis SET status = 'pending', error_message = NULL, filename = $1, audio_object_path = NULL, created_at = NOW()::text WHERE id = $2`,
        [filename, analysisRow.id],
      );
      pendingId = analysisRow.id;
    } else {
      pendingId = await queryInsert(
        `INSERT INTO call_analysis (phone, call_id, filename, status) VALUES ($1, $2, $3, 'pending') RETURNING id`,
        [callRow.phone, call_id, filename],
      );
    }

    res.status(202).json({ status: "processing", filename, call_id, pending_id: pendingId });

    (async () => {
      try {
        const audioObjectPath = await saveAudioBuffer(buffer, filename);
        await queryRun("UPDATE call_analysis SET audio_object_path = $1 WHERE id = $2", [audioObjectPath, pendingId]);
      } catch (err) {
        logger.warn({ err }, "Failed to save retry audio to object storage");
      }
      await processAnalysis(buffer, filename, callRow.phone, call_id, pendingId);
    })().catch((err) => logger.error({ err }, "processAnalysis retry unhandled rejection"));
  },
);

// DELETE /api/analysis/all
router.delete("/analysis/all", async (_req: Request, res: Response): Promise<void> => {
  const rows = await queryAll<{ id: number; audio_object_path: string | null }>(
    "SELECT id, audio_object_path FROM call_analysis",
  );
  await queryRun("DELETE FROM call_analysis");
  await Promise.allSettled(
    rows.filter((r) => r.audio_object_path).map((r) => deleteAudio(r.audio_object_path!)),
  );
  res.json({ deleted: rows.length });
});

// DELETE /api/analysis/:id
router.delete("/analysis/:id", async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id);
  if (isNaN(id)) { res.status(400).json({ error: "معرّف غير صالح" }); return; }
  const row = await queryOne<{ id: number; audio_object_path: string | null }>(
    "SELECT id, audio_object_path FROM call_analysis WHERE id = $1",
    [id],
  );
  if (!row) { res.status(404).json({ error: "التحليل غير موجود" }); return; }
  await queryRun("DELETE FROM call_analysis WHERE id = $1", [id]);
  let audioDeleted = false;
  let audioError: string | null = null;
  if (row.audio_object_path) {
    try { await deleteAudio(row.audio_object_path); audioDeleted = true; }
    catch (err: unknown) { audioError = err instanceof Error ? err.message : String(err); }
  }
  res.json({ deleted: true, audioDeleted, audioError });
});

// POST /api/analysis/retry-id/:id
router.post("/analysis/retry-id/:id", async (req: Request, res: Response): Promise<void> => {
  const id = parseInt(req.params.id);
  if (isNaN(id)) { res.status(400).json({ error: "معرّف غير صالح" }); return; }
  const row = await queryOne<{ id: number; filename: string | null; phone: string | null; call_id: string | null; audio_object_path: string | null }>(
    "SELECT id, filename, phone, call_id, audio_object_path FROM call_analysis WHERE id = $1",
    [id],
  );
  if (!row) { res.status(404).json({ error: "التحليل غير موجود" }); return; }
  if (!row.audio_object_path) { res.status(200).json({ needs_upload: true, reason: "no_stored_audio" }); return; }
  await queryRun(`UPDATE call_analysis SET status = 'pending', error_message = NULL, created_at = NOW()::text WHERE id = $1`, [id]);
  res.status(202).json({ status: "processing", id, filename: row.filename, source: "stored_audio" });
  (async () => {
    try {
      const buffer = await loadAudioBuffer(row.audio_object_path!);
      await processAnalysis(buffer, row.filename ?? "recording.mp4", row.phone, row.call_id, id);
    } catch (err) {
      logger.error({ err, id }, "retry-id failed");
      await queryRun("UPDATE call_analysis SET status = 'failed', error_message = $1 WHERE id = $2",
        [err instanceof Error ? err.message : String(err), id]);
    }
  })().catch((err) => logger.error({ err }, "retry-id unhandled"));
});

// POST /api/analysis/analyze-orphan
router.post("/analysis/analyze-orphan", async (req: Request, res: Response): Promise<void> => {
  const objectPath = typeof req.body?.objectPath === "string" ? req.body.objectPath : "";
  const phone = typeof req.body?.phone === "string" ? req.body.phone : null;
  if (!objectPath || !objectPath.startsWith("callyzer-audio/")) {
    res.status(400).json({ error: "مسار غير صالح" }); return;
  }
  const existing = await queryOne<{ id: number }>(
    "SELECT id FROM call_analysis WHERE audio_object_path = $1",
    [objectPath],
  );
  if (existing) {
    res.status(409).json({ error: "هذا الملف مرتبط بتحليل بالفعل", id: existing.id }); return;
  }
  const filename = objectPath.split("/").pop() ?? "recording.mp3";
  const pendingId = await queryInsert(
    `INSERT INTO call_analysis (phone, call_id, filename, status, audio_object_path) VALUES ($1, NULL, $2, 'pending', $3) RETURNING id`,
    [phone, filename, objectPath],
  );
  res.status(202).json({ status: "processing", filename, pending_id: pendingId });

  (async () => {
    try {
      const buffer = await loadAudioBuffer(objectPath);
      await processAnalysis(buffer, filename, phone, null, pendingId);
    } catch (err) {
      logger.error({ err, objectPath }, "Orphan analysis failed");
      await queryRun(`UPDATE call_analysis SET status='failed', error_message=$1 WHERE id=$2`,
        [err instanceof Error ? err.message : String(err), pendingId]);
    }
  })().catch((err) => logger.error({ err }, "analyze-orphan unhandled rejection"));
});

// POST /api/analysis/cleanup
router.post("/analysis/cleanup", async (_req: Request, res: Response): Promise<void> => {
  const deleted = await deleteOldAudio(7);
  recordCleanupRun(deleted);
  res.json({ deleted });
});

// GET /api/analysis/cleanup-status
router.get("/analysis/cleanup-status", async (_req: Request, res: Response): Promise<void> => {
  const [cleanupState, storageStats] = await Promise.all([
    Promise.resolve(getCleanupState()),
    getStorageStats(),
  ]);
  res.json({ ...cleanupState, ...storageStats });
});

// GET /api/analysis/by-phone/:phone
router.get("/analysis/by-phone/:phone", async (req: Request, res: Response): Promise<void> => {
  const phone = decodeURIComponent(req.params.phone);

  const contact = await queryOne<{ id: number; phone: string; name: string | null; call_count: number; first_seen: string | null; last_seen: string | null; notes: string | null; tags: string | null }>(
    "SELECT * FROM contacts WHERE phone = $1",
    [phone],
  );

  const rows = await queryAll<AnalysisRow>(
    "SELECT * FROM call_analysis WHERE phone = $1 ORDER BY created_at DESC",
    [phone],
  );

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

  res.json({
    contact: contact ?? { phone, name: null, call_count: 0, first_seen: null, last_seen: null, notes: null, tags: null },
    analyses,
    stats: { total_analyses: analyses.length, last_analysis: analyses[0]?.created_at ?? null, evaluation_counts: evalCounts },
  });
});

// GET /api/analysis
router.get("/analysis", async (_req: Request, res: Response): Promise<void> => {
  const rows = await queryAll<AnalysisRow>(
    `SELECT ca.*,
       COALESCE(c.caller_name, co.name) AS caller_name
     FROM call_analysis ca
     LEFT JOIN calls c ON ca.call_id IS NOT NULL AND c.call_id = ca.call_id
     LEFT JOIN contacts co ON ca.phone IS NOT NULL AND co.phone = ca.phone
     ORDER BY ca.created_at DESC LIMIT 100`,
  );

  res.json(rows.map((r) => ({
    ...r,
    topics: safeParseJson(r.topics, []),
    action_items: safeParseJson(r.action_items, []),
    customer_evaluation: r.customer_evaluation ?? null,
    status: r.status ?? "done",
    error_message: r.error_message ?? null,
    has_stored_audio: !!r.audio_object_path,
    caller_name: r.caller_name ?? null,
  })));
});

// GET /api/analysis/by-call/:call_id
router.get("/analysis/by-call/:call_id", async (req: Request, res: Response): Promise<void> => {
  const row = await queryOne<AnalysisRow>(
    `SELECT ca.*,
       COALESCE(c.caller_name, co.name) AS caller_name
     FROM call_analysis ca
     LEFT JOIN calls c ON ca.call_id IS NOT NULL AND c.call_id = ca.call_id
     LEFT JOIN contacts co ON ca.phone IS NOT NULL AND co.phone = ca.phone
     WHERE ca.call_id = $1
     ORDER BY ca.created_at DESC LIMIT 1`,
    [req.params.call_id],
  );
  if (!row) { res.status(404).json({ error: "التحليل غير موجود بعد" }); return; }
  res.json({
    ...row,
    topics: safeParseJson(row.topics, []),
    action_items: safeParseJson(row.action_items, []),
    customer_evaluation: row.customer_evaluation ?? null,
    has_stored_audio: !!row.audio_object_path,
    caller_name: row.caller_name ?? null,
  });
});

// GET /api/analysis/:id
router.get("/analysis/:id", async (req: Request, res: Response): Promise<void> => {
  const row = await queryOne<AnalysisRow>(
    `SELECT ca.*,
       COALESCE(c.caller_name, co.name) AS caller_name
     FROM call_analysis ca
     LEFT JOIN calls c ON ca.call_id IS NOT NULL AND c.call_id = ca.call_id
     LEFT JOIN contacts co ON ca.phone IS NOT NULL AND co.phone = ca.phone
     WHERE ca.id = $1`,
    [req.params.id],
  );
  if (!row) { res.status(404).json({ error: "التحليل غير موجود" }); return; }
  res.json({
    ...row,
    topics: safeParseJson(row.topics, []),
    action_items: safeParseJson(row.action_items, []),
    customer_evaluation: row.customer_evaluation ?? null,
    has_stored_audio: !!row.audio_object_path,
    caller_name: row.caller_name ?? null,
  });
});

// DELETE /api/analysis/audio/orphans/all
router.delete("/analysis/audio/orphans/all", async (_req: Request, res: Response): Promise<void> => {
  try {
    const rows = await queryAll<{ audio_object_path: string }>(
      "SELECT audio_object_path FROM call_analysis WHERE audio_object_path IS NOT NULL",
    );
    const linkedPaths = new Set(rows.map((r) => r.audio_object_path));

    const bucketId = process.env["DEFAULT_OBJECT_STORAGE_BUCKET_ID"] ?? "";
    if (!bucketId) { res.json({ deleted: 0 }); return; }

    const bucket = objectStorageClient.bucket(bucketId);
    const [gcsFiles] = await bucket.getFiles({ prefix: "callyzer-audio" });
    const orphans = gcsFiles.filter((f) => !linkedPaths.has(f.name));
    let deleted = 0;
    for (const f of orphans) {
      try { await deleteAudio(f.name); deleted++; }
      catch (err) { logger.warn({ err, path: f.name }, "Failed to delete orphan"); }
    }
    res.json({ deleted });
  } catch (err) {
    logger.error({ err }, "Failed to bulk-delete orphans");
    res.status(500).json({ error: "فشل حذف الملفات اليتيمة" });
  }
});

// DELETE /api/analysis/audio/orphan?path=...
router.delete("/analysis/audio/orphan", async (req: Request, res: Response): Promise<void> => {
  const objectPath = typeof req.query["path"] === "string" ? req.query["path"] : "";
  if (!objectPath || !objectPath.startsWith("callyzer-audio/")) {
    res.status(400).json({ error: "مسار غير صالح" }); return;
  }
  const linked = await queryOne<{ id: number }>(
    "SELECT id FROM call_analysis WHERE audio_object_path = $1",
    [objectPath],
  );
  if (linked) { res.status(409).json({ error: "هذا الملف مرتبط بسجل تحليل ولا يمكن حذفه من هنا" }); return; }
  await deleteAudio(objectPath);
  res.json({ deleted: true });
});

// GET /api/analysis/audio/storage-list
router.get("/analysis/audio/storage-list", async (_req: Request, res: Response): Promise<void> => {
  try {
    const rows = await queryAll<{ audio_object_path: string }>(
      "SELECT audio_object_path FROM call_analysis WHERE audio_object_path IS NOT NULL",
    );
    const linkedPaths = new Set(rows.map((r) => r.audio_object_path));

    const bucketId = process.env["DEFAULT_OBJECT_STORAGE_BUCKET_ID"] ?? "";
    if (!bucketId) { res.json({ files: [] }); return; }

    const bucket = objectStorageClient.bucket(bucketId);
    const [gcsFiles] = await bucket.getFiles({ prefix: "callyzer-audio" });
    const files = gcsFiles.map((f) => ({ objectPath: f.name, isOrphaned: !linkedPaths.has(f.name) }));
    res.json({ files });
  } catch (err) {
    logger.error({ err }, "Failed to list storage files");
    res.json({ files: [] });
  }
});

// GET /api/analysis/audio/object?path=...
router.get("/analysis/audio/object", async (req: Request, res: Response): Promise<void> => {
  const objectPath = typeof req.query["path"] === "string" ? req.query["path"] : "";
  if (!objectPath || !objectPath.startsWith("callyzer-audio/")) {
    res.status(400).json({ error: "مسار غير مسموح به" }); return;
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

// GET /api/analysis/audio/:id
router.get("/analysis/audio/:id", async (req: Request, res: Response): Promise<void> => {
  const row = await queryOne<{ audio_object_path: string | null; filename: string | null }>(
    "SELECT audio_object_path, filename FROM call_analysis WHERE id = $1",
    [req.params.id],
  );
  if (!row) { res.status(404).json({ error: "التحليل غير موجود" }); return; }
  if (!row.audio_object_path) { res.status(404).json({ error: "لا يوجد ملف صوتي مخزّن لهذا التحليل" }); return; }
  try {
    const buffer = await loadAudioBuffer(row.audio_object_path);
    const ext = (row.filename ?? "audio.mp3").split(".").pop()?.toLowerCase() ?? "mp3";
    const mimeMap: Record<string, string> = {
      mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav",
      ogg: "audio/ogg", webm: "audio/webm", aac: "audio/aac",
      flac: "audio/flac", mp4: "video/mp4",
    };
    res.setHeader("Content-Type", mimeMap[ext] ?? "audio/mpeg");
    res.setHeader("Content-Length", buffer.length);
    res.setHeader("Content-Disposition", `inline; filename="${row.filename ?? `audio.${ext}`}"`);
    res.setHeader("Accept-Ranges", "bytes");
    res.send(buffer);
  } catch (err) {
    logger.error({ err, id: req.params.id }, "Failed to stream audio file");
    res.status(404).json({ error: "تعذّر تحميل الملف الصوتي" });
  }
});

export default router;

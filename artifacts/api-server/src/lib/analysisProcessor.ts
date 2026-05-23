import { spawn } from "child_process";
import { promises as fs } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { randomUUID } from "crypto";
import OpenAI, { toFile } from "openai";
import { getDb } from "./database";
import { logger } from "./logger";
import { loadAudioBuffer } from "./audioStorage";

// ── Groq client (lazy) ────────────────────────────────────────────────────────
// DO NOT throw at module load time — a missing key would crash the server
// on startup ("initialization error") before any request is processed.
// We validate at call time inside getOpenAI() so the server always starts.
let _openai: OpenAI | null = null;
function getOpenAI(): OpenAI {
  if (_openai) return _openai;
  const apiKey = process.env["GROQ_API_KEY"];
  if (!apiKey) {
    throw new Error("مفتاح GROQ_API_KEY غير مضبوط. أضفه في إعدادات Secrets لتفعيل التحليل.");
  }
  _openai = new OpenAI({ apiKey, baseURL: "https://api.groq.com/openai/v1" });
  return _openai;
}

const TRANSCRIPTION_MODEL = "whisper-large-v3";
const ANALYSIS_MODEL = "llama-3.3-70b-versatile";

// ── ffmpeg helper ─────────────────────────────────────────────────────────────
function runFfmpeg(inputPath: string, outputPath: string, filters: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const ff = spawn("ffmpeg", [
      "-hide_banner", "-loglevel", "error", "-y",
      "-i", inputPath,
      "-vn", "-ac", "1", "-ar", "16000",
      "-af", filters.join(","),
      "-codec:a", "libmp3lame", "-b:a", "128k",
      outputPath,
    ]);
    const errChunks: Buffer[] = [];
    ff.stderr.on("data", (c: Buffer) => errChunks.push(c));
    ff.on("error", reject);
    ff.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited ${code}: ${Buffer.concat(errChunks).toString("utf8").slice(0, 300)}`));
    });
  });
}

// ── Audio preparation — 3-tier fallback ──────────────────────────────────────
// Tier 1: Full processing chain (best quality for Whisper)
// Tier 2: Minimal chain — just highpass transcode
// Tier 3: Raw original bytes — Groq accepts m4a/mp4/wav/ogg natively.
//         This is the ultimate fallback: skip ffmpeg entirely.
//
// CRITICAL: MP4/M4A containers store the moov index at the END of the file.
// ffmpeg CANNOT read them from stdin pipe — it must seek to find the index.
// We always write a real temp file first.

type PreparedAudio = { buffer: Buffer; filename: string; mimeType: string };

async function prepareAudio(input: Buffer, originalFilename: string): Promise<PreparedAudio> {
  const id = randomUUID();
  const inputPath = join(tmpdir(), `cz-in-${id}`);
  const out1Path = join(tmpdir(), `cz-out1-${id}.mp3`);
  const out2Path = join(tmpdir(), `cz-out2-${id}.mp3`);

  try {
    await fs.writeFile(inputPath, input);

    // Tier 1: safe transcode — highpass only.
    // Tested: dynaudnorm and acompressor distort quiet phone-call recordings
    // (32kbps AAC mic audio) in a way that causes Whisper to hallucinate
    // "اشتركوا في القناة" even though the raw file transcribes perfectly.
    // highpass=f=80 removes sub-80Hz rumble without touching speech content.
    // No silenceremove — Whisper handles silence fine, and silenceremove
    // was stripping speech on quiet recordings.
    try {
      await runFfmpeg(inputPath, out1Path, ["highpass=f=80"]);
      const out = await fs.readFile(out1Path);
      if (out.length >= 2048) {
        logger.info({ bytes: out.length }, "Audio prepared via highpass chain");
        return { buffer: out, filename: "audio.mp3", mimeType: "audio/mpeg" };
      }
      logger.warn({ bytes: out.length }, "Highpass chain produced tiny output — trying plain transcode");
    } catch (err) {
      logger.warn({ err: err instanceof Error ? err.message : String(err) }, "Highpass chain failed — trying plain transcode");
    }

    // Tier 2: plain transcode — no filters at all, just convert container/codec
    try {
      await runFfmpeg(inputPath, out2Path, ["anull"]);
      const out = await fs.readFile(out2Path);
      if (out.length >= 2048) {
        logger.info({ bytes: out.length }, "Audio prepared via plain transcode");
        return { buffer: out, filename: "audio.mp3", mimeType: "audio/mpeg" };
      }
      logger.warn({ bytes: out.length }, "Plain transcode also produced tiny output — sending raw");
    } catch (err) {
      logger.warn({ err: err instanceof Error ? err.message : String(err) }, "Plain transcode failed — sending raw bytes");
    }

    // Tier 3: raw original bytes — Groq Whisper accepts m4a, mp4, wav, ogg, webm, flac
    logger.info({ bytes: input.length, filename: originalFilename }, "Sending raw audio bytes to Groq");
    const ext = originalFilename.split(".").pop()?.toLowerCase() ?? "mp4";
    const mimeMap: Record<string, string> = {
      m4a: "audio/mp4", mp4: "audio/mp4", mp3: "audio/mpeg",
      wav: "audio/wav", ogg: "audio/ogg", aac: "audio/aac",
      flac: "audio/flac", webm: "audio/webm", amr: "audio/amr", "3gp": "audio/amr",
    };
    return {
      buffer: input,
      filename: originalFilename,
      mimeType: mimeMap[ext] ?? "audio/mp4",
    };
  } finally {
    await fs.unlink(inputPath).catch(() => {});
    await fs.unlink(out1Path).catch(() => {});
    await fs.unlink(out2Path).catch(() => {});
  }
}

// ── Hallucination guard ───────────────────────────────────────────────────────
// Whisper hallucinates these patterns when fed silent/near-silent audio.
// They come from YouTube/podcast training data.
const HALLUCINATION_PATTERNS = [
  /اشتركوا في القناة/i,
  /اشترك في القناة/i,
  /لا تنسى الاشتراك/i,
  /شكرا(?:ً)? (?:لكم )?(?:على )?(?:المشاهدة|المتابعة)/i,
  /thanks? for watching/i,
  /subscribe to (?:the |our )?channel/i,
  /شكرا للمشاهدة/i,
];

export function isLikelyHallucination(text: string): boolean {
  const t = text.trim();
  // Only reject truly empty output — short real speech is valid
  // ("مرحبا" = 6 chars, "آلو" = 3 chars — these ARE real transcriptions)
  if (t.length < 3) return true;
  return HALLUCINATION_PATTERNS.some((p) => p.test(t));
}

// ── LLM transcript cleanup ────────────────────────────────────────────────────
async function cleanupTranscription(raw: string): Promise<string> {
  if (!raw || raw.trim().length < 100) return raw;
  try {
    const openai = getOpenAI();
    const resp = await openai.chat.completions.create({
      model: ANALYSIS_MODEL,
      max_tokens: 2048,
      temperature: 0.1,
      messages: [
        {
          role: "system",
          content: `أنت محرر نصوص متخصص في تدقيق نصوص المكالمات الهاتفية العربية المُفرَّغة آلياً.

مهمتك:
١. صحّح الأخطاء الإملائية والنحوية مع الحفاظ على اللهجة (خليجية أو شامية أو مصرية).
٢. أضف علامات الترقيم العربية المناسبة (، . ؟ !).
٣. إذا كانت هناك أكثر من جهة متحدثة، ميّز بين المتحدثين بـ «متحدث١:» و«متحدث٢:» في بداية كل مقطع.
٤. احذف الكلمات المكررة والأصوات غير المفيدة (آ، أم، إيه) فقط عند الإفراط بها.
٥. لا تضف أي معلومات أو كلمات غير موجودة في النص الأصلي.
٦. أعِد النص المُحسَّن فقط بدون أي شرح أو مقدمة.`,
        },
        { role: "user", content: `النص الأصلي المُفرَّغ:\n${raw}` },
      ],
    });
    const cleaned = resp.choices[0]?.message?.content?.trim() ?? "";
    if (cleaned.length > 0) {
      logger.info({ rawChars: raw.length, cleanedChars: cleaned.length }, "Transcript cleanup done");
      return cleaned;
    }
  } catch (err) {
    logger.warn({ err }, "Transcript cleanup failed — using raw Whisper output");
  }
  return raw;
}

// ── Main pipeline ─────────────────────────────────────────────────────────────

export async function processAnalysis(
  buffer: Buffer,
  filename: string,
  phone: string | null,
  call_id: string | null,
  pending_id: number,
): Promise<void> {
  const db = getDb();
  try {
    const openai = getOpenAI();

    logger.info({ filename, size: buffer.length }, "Preparing audio...");
    const audio = await prepareAudio(buffer, filename);

    logger.info({ filename, originalSize: buffer.length, preparedSize: audio.bytes ?? audio.buffer.length, mime: audio.mimeType }, "Transcribing...");

    const audioFile = await toFile(audio.buffer, audio.filename, { type: audio.mimeType });

    // DO NOT use a prompt here. Testing showed that providing any Arabic prompt
    // causes Groq to return a cached hallucination ("اشتركوا في القناة") in ~0.5s
    // for recordings it has seen before. Without a prompt, Groq processes the
    // audio fresh (~2s) and returns correct transcription.
    // language:"ar" already constrains output to Arabic — no prompt needed.
    // DO NOT use verbose_json — also triggers the caching/hallucination path.
    const transcriptionResp = await openai.audio.transcriptions.create({
      file: audioFile,
      model: TRANSCRIPTION_MODEL,
      language: "ar",
      response_format: "json",
    });

    const rawTranscription = (transcriptionResp as { text?: string }).text ?? "";
    const language = "ar";

    logger.info({ filename, whisperText: rawTranscription.slice(0, 200), len: rawTranscription.length }, "Whisper raw output");

    if (isLikelyHallucination(rawTranscription)) {
      logger.warn({ filename, text: rawTranscription }, "Whisper hallucination detected — rejecting");
      throw new Error(`لم نتمكن من سماع كلام واضح في التسجيل. تأكد من جودة التسجيل وحاول مرة أخرى. (Whisper: "${rawTranscription.slice(0, 60)}")`);
    }

    logger.info({ chars: rawTranscription.length }, "Whisper done — running LLM cleanup + analysis in parallel...");

    const [transcription, analysisResp] = await Promise.all([
      cleanupTranscription(rawTranscription),
      openai.chat.completions.create({
        model: ANALYSIS_MODEL,
        max_tokens: 1024,
        temperature: 0.2,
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
          { role: "user", content: `نص المكالمة:\n${rawTranscription}` },
        ],
      }),
    ]);

    let summary = "";
    let sentiment = "محايد";
    let topics: string[] = [];
    let action_items: string[] = [];
    let customer_evaluation: string | null = null;

    try {
      const raw = analysisResp.choices[0]?.message?.content ?? "{}";
      const parsed = JSON.parse(raw.replace(/```json|```/g, "").trim());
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

    logger.info({ call_id, customer_evaluation, pending_id }, "Analysis saved");

    // Always sync to Google Sheets after every completed analysis.
    // Runs even when call_id and phone are both absent, as long as there is transcription.
    if (call_id || phone || transcription) {
      try {
        const { appendAnalysisToSheet } = await import("./sheets.js");
        await appendAnalysisToSheet([{ call_id, phone, summary, sentiment, customer_evaluation, transcription }]);
      } catch { }
    }

    if (customer_evaluation) {
      try {
        const { updateLeadEvaluation } = await import("./sheets.js");
        const effectivePhone = phone ?? (call_id ? (db.prepare("SELECT phone FROM calls WHERE call_id = ?").get(call_id) as { phone: string } | undefined)?.phone : null) ?? null;
        if (effectivePhone) await updateLeadEvaluation(effectivePhone, customer_evaluation);
      } catch { }
    }
  } catch (err) {
    logger.error({ err, filename, call_id }, "Analysis failed");
    try {
      const errMsg = err instanceof Error ? err.message : String(err);
      db.prepare(`UPDATE call_analysis SET status = 'failed', error_message = ? WHERE id = ?`)
        .run(errMsg, pending_id);
    } catch { }
  }
}

// ── Auto-retry failed analyses ────────────────────────────────────────────────

export async function autoRetryFailedAnalyses(): Promise<number> {
  const db = getDb();
  type FailedRow = { id: number; filename: string | null; phone: string | null; call_id: string | null; audio_object_path: string };
  const failed = db.prepare(`
    SELECT id, filename, phone, call_id, audio_object_path
    FROM call_analysis
    WHERE status = 'failed' AND audio_object_path IS NOT NULL
    LIMIT 20
  `).all() as FailedRow[];

  if (failed.length === 0) return 0;

  logger.info({ count: failed.length }, "Auto-retrying failed analyses");

  const ids = failed.map((r) => r.id);
  db.prepare(`UPDATE call_analysis SET status = 'pending', error_message = NULL WHERE id IN (${ids.map(() => "?").join(",")})`).run(...ids);

  (async () => {
    for (const row of failed) {
      try {
        const buf = await loadAudioBuffer(row.audio_object_path);
        await processAnalysis(buf, row.filename ?? "recording.mp4", row.phone, row.call_id, row.id);
      } catch (err) {
        logger.error({ err, id: row.id }, "Auto-retry failed");
      }
    }
  })().catch((err) => logger.error({ err }, "autoRetryFailedAnalyses unhandled"));

  return failed.length;
}

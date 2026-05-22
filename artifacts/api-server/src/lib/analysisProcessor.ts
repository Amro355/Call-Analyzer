import { spawn } from "child_process";
import OpenAI, { toFile } from "openai";
import { getDb } from "./database";
import { logger } from "./logger";
import { loadAudioBuffer } from "./audioStorage";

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

export async function normalizeToMp3(input: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // silenceremove: strip leading/trailing silence AND internal gaps >0.5s
    // This prevents Whisper from hallucinating Chinese/Japanese on silent segments.
    const ff = spawn("ffmpeg", [
      "-hide_banner", "-loglevel", "error",
      "-i", "pipe:0",
      "-vn", "-ac", "1", "-ar", "16000",
      "-af", [
        "silenceremove=start_periods=1:start_silence=0.3:start_threshold=-45dB",
        "silenceremove=stop_periods=-1:stop_silence=0.5:stop_threshold=-45dB",
        "highpass=f=80",
        "loudnorm",
      ].join(","),
      "-codec:a", "libmp3lame", "-b:a", "128k",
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

export async function processAnalysis(
  buffer: Buffer,
  filename: string,
  phone: string | null,
  call_id: string | null,
  pending_id: number,
): Promise<void> {
  const db = getDb();
  try {
    logger.info({ filename, size: buffer.length }, "Normalizing audio to mp3...");

    // Always normalize. No fallback — if ffmpeg can't read the file we MUST fail clearly,
    // never send the raw bytes to Groq (it rejects unknown containers with a confusing error).
    const mp3Buffer = await normalizeToMp3(buffer);

    logger.info({ filename, originalSize: buffer.length, mp3Size: mp3Buffer.length }, "Transcribing audio...");

    const audioFile = await toFile(mp3Buffer, "audio.mp3", { type: "audio/mpeg" });

    const transcriptionResp = await openai.audio.transcriptions.create({
      file: audioFile,
      model: TRANSCRIPTION_MODEL,
      language: "ar",
      prompt: "محادثة هاتفية باللغة العربية فقط. لا تكتب أي كلمات بالصينية أو اليابانية أو الكورية أو الإنجليزية. اكتب كل شيء بالحروف العربية. قد تحتوي على لهجات خليجية أو شامية أو مصرية.",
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

    if (call_id) {
      try {
        const { appendAnalysisToSheet } = await import("./sheets.js");
        await appendAnalysisToSheet([{ call_id, summary, sentiment, customer_evaluation, transcription }]);
      } catch { }
    }

    if (call_id && customer_evaluation) {
      try {
        const { updateLeadEvaluation } = await import("./sheets.js");
        const effectivePhone = phone ?? (db.prepare("SELECT phone FROM calls WHERE call_id = ?").get(call_id) as { phone: string } | undefined)?.phone ?? null;
        if (effectivePhone) await updateLeadEvaluation(effectivePhone, customer_evaluation);
      } catch { }
    }
  } catch (err) {
    logger.error({ err, filename, call_id }, "Background analysis failed");
    try {
      const errMsg = err instanceof Error ? err.message : String(err);
      db.prepare(`UPDATE call_analysis SET status = 'failed', error_message = ? WHERE id = ?`)
        .run(errMsg, pending_id);
    } catch { }
  }
}

/**
 * Retries all failed call_analysis rows that have stored audio.
 * Called as a background fire-and-forget after each sync.
 */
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

  logger.info({ count: failed.length }, "Auto-retrying failed analyses after sync");

  // Reset all to pending at once
  const ids = failed.map((r) => r.id);
  db.prepare(`UPDATE call_analysis SET status = 'pending', error_message = NULL WHERE id IN (${ids.map(() => "?").join(",")})`).run(...ids);

  // Process each in background (sequential to avoid overloading Groq free tier)
  (async () => {
    for (const row of failed) {
      try {
        const buffer = await loadAudioBuffer(row.audio_object_path);
        await processAnalysis(buffer, row.filename ?? "recording.mp3", row.phone, row.call_id, row.id);
      } catch (err) {
        logger.error({ err, id: row.id }, "Auto-retry failed for analysis row");
      }
    }
  })().catch((err) => logger.error({ err }, "autoRetryFailedAnalyses unhandled rejection"));

  return failed.length;
}

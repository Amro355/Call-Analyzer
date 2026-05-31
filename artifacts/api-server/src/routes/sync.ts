import { Router, type IRouter } from "express";
import { transaction, queryOne, queryRun } from "../lib/database";
import { SyncCallsBody, SyncCallsResponse, SyncContactsBody, SyncContactsResponse, CheckNewCallersBody, CheckNewCallersResponse } from "@workspace/api-zod";
import { appendCallsToSheet, appendLeadsToSheet } from "../lib/sheets";
import { autoRetryFailedAnalyses } from "../lib/analysisProcessor";

const router: IRouter = Router();

router.post("/sync", async (req, res): Promise<void> => {
  const parsed = SyncCallsBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const { device_id, device_name, owner_name, phone_number, calls } = parsed.data;

  // Upsert device
  await queryRun(
    `INSERT INTO devices (device_id, device_name, owner_name, phone_number, last_sync)
     VALUES ($1, $2, $3, $4, NOW()::text)
     ON CONFLICT(device_id) DO UPDATE SET
       device_name = EXCLUDED.device_name,
       owner_name = EXCLUDED.owner_name,
       phone_number = EXCLUDED.phone_number,
       last_sync = EXCLUDED.last_sync`,
    [device_id, device_name ?? null, owner_name ?? null, phone_number ?? null],
  );

  let synced = 0;
  let firstCallers = 0;
  let skipped = 0;
  const newCallerCallIds: string[] = [];
  const newCallObjects: Array<{
    call_id: string;
    phone: string;
    caller_name: string | null;
    type: string;
    duration: number;
    timestamp: string;
    device_id: string;
    is_first_call: number;
  }> = [];

  await transaction(async (client) => {
    for (const call of calls) {
      const existingContact = await client.query(
        "SELECT id FROM contacts WHERE phone = $1",
        [call.phone],
      );
      const isFirst = (!existingContact.rows[0] && !call.caller_name) ? 1 : 0;

      const insertResult = await client.query(
        `INSERT INTO calls (call_id, device_id, phone, caller_name, type, duration, timestamp, is_first_call)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (call_id) DO NOTHING`,
        [call.call_id, device_id, call.phone, call.caller_name ?? null, call.type, call.duration, call.timestamp, isFirst],
      );

      if ((insertResult.rowCount ?? 0) > 0) {
        if (isFirst) {
          await client.query(
            `INSERT INTO contacts (phone, name, call_count, first_seen, last_seen)
             VALUES ($1, $2, 1, $3, $3)
             ON CONFLICT (phone) DO NOTHING`,
            [call.phone, call.caller_name ?? null, call.timestamp],
          );
          firstCallers++;
        } else {
          if (call.caller_name) {
            await client.query(
              "UPDATE contacts SET name = $1 WHERE phone = $2 AND name IS NULL",
              [call.caller_name, call.phone],
            );
          }
          await client.query(
            "UPDATE contacts SET call_count = call_count + 1, last_seen = $1 WHERE phone = $2",
            [call.timestamp, call.phone],
          );
        }
        synced++;
        if (isFirst) newCallerCallIds.push(call.call_id);
        newCallObjects.push({
          call_id: call.call_id,
          phone: call.phone,
          caller_name: call.caller_name ?? null,
          type: call.type,
          duration: call.duration,
          timestamp: call.timestamp,
          device_id,
          is_first_call: isFirst,
        });
      } else {
        skipped++;
      }
    }
  });

  // Async push to Google Sheets — all new calls (non-blocking, best effort)
  if (newCallObjects.length > 0) {
    appendCallsToSheet(newCallObjects).catch((err) => {
      req.log.warn({ err }, "Failed to append calls to Google Sheets");
    });
  }

  // Push any first-time callers to "عملاء محتملون" sheet
  const newLeads = newCallObjects.filter((c) => c.is_first_call === 1);
  if (newLeads.length > 0) {
    appendLeadsToSheet(newLeads).catch((err) => {
      req.log.warn({ err }, "Failed to append leads to Google Sheets");
    });
  }

  res.json(
    SyncCallsResponse.parse({ synced, firstCallers, skipped, newCallerCallIds }),
  );

  if (synced > 0 || skipped > 0) {
    autoRetryFailedAnalyses().catch((err) =>
      req.log?.warn({ err }, "autoRetryFailedAnalyses error after sync"),
    );
  }
});

router.post("/sync/check-new", async (req, res): Promise<void> => {
  const parsed = CheckNewCallersBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "phones array required" });
    return;
  }

  const { phones } = parsed.data;

  const newPhones: string[] = [];
  for (const phone of phones) {
    const contact = await queryOne<{ id: number; name: string | null }>(
      "SELECT id, name FROM contacts WHERE phone = $1",
      [phone],
    );
    if (contact && contact.name) continue;
    if (contact) continue;
    newPhones.push(phone);
  }

  res.json(CheckNewCallersResponse.parse({ newPhones }));
});

router.post("/sync/contacts", async (req, res): Promise<void> => {
  const parsed = SyncContactsBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const { contacts } = parsed.data;

  let imported = 0;
  for (const c of contacts) {
    const normalizedPhone = c.phone.replace(/\s+/g, "");
    if (!normalizedPhone) continue;
    const changed = await queryRun(
      `INSERT INTO contacts (phone, name, call_count, first_seen, last_seen)
       VALUES ($1, $2, 0, NOW()::text, NOW()::text)
       ON CONFLICT(phone) DO UPDATE SET
         name = CASE WHEN contacts.name IS NULL OR contacts.name = '' THEN EXCLUDED.name ELSE contacts.name END`,
      [normalizedPhone, c.name.trim()],
    );
    if (changed > 0) imported++;
  }

  res.json(SyncContactsResponse.parse({ imported, total: contacts.length }));
});

export default router;

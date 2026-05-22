import { Router, type IRouter } from "express";
import { getDb } from "../lib/database";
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

  const { device_id, device_name, owner_name, phone_number, calls } =
    parsed.data;
  const db = getDb();

  // Upsert device
  db.prepare(`
    INSERT INTO devices (device_id, device_name, owner_name, phone_number, last_sync)
    VALUES (?, ?, ?, ?, datetime('now'))
    ON CONFLICT(device_id) DO UPDATE SET
      device_name = excluded.device_name,
      owner_name = excluded.owner_name,
      phone_number = excluded.phone_number,
      last_sync = excluded.last_sync
  `).run(device_id, device_name ?? null, owner_name ?? null, phone_number ?? null);

  const insertContact = db.prepare(`
    INSERT OR IGNORE INTO contacts (phone, name, call_count, first_seen, last_seen)
    VALUES (?, ?, 1, ?, ?)
  `);

  const updateContactName = db.prepare(`
    UPDATE contacts SET name = ? WHERE phone = ? AND name IS NULL
  `);

  const updateContact = db.prepare(`
    UPDATE contacts SET call_count = call_count + 1, last_seen = ? WHERE phone = ?
  `);

  const insertCall = db.prepare(`
    INSERT OR IGNORE INTO calls (call_id, device_id, phone, caller_name, type, duration, timestamp, is_first_call)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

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

  const tx = db.transaction(() => {
    for (const call of calls) {
      // Determine if this is a new contact BEFORE inserting the call
      // A caller is "new" only when BOTH conditions hold:
      //   1. Phone not in contacts table (never called before)
      //   2. No saved name (not a known/saved contact in the device)
      const existing = db
        .prepare("SELECT id FROM contacts WHERE phone = ?")
        .get(call.phone);
      const isFirst = (!existing && !call.caller_name) ? 1 : 0;

      // Attempt to insert the call (IGNORE means duplicate call_id is skipped)
      const result = insertCall.run(
        call.call_id,
        device_id,
        call.phone,
        call.caller_name ?? null,
        call.type,
        call.duration,
        call.timestamp,
        isFirst,
      );

      if (result.changes > 0) {
        // Call was successfully inserted — now update contact stats
        if (isFirst) {
          insertContact.run(
            call.phone,
            call.caller_name ?? null,
            call.timestamp,
            call.timestamp,
          );
          firstCallers++;
        } else {
          if (call.caller_name) {
            updateContactName.run(call.caller_name, call.phone);
          }
          updateContact.run(call.timestamp, call.phone);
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

  tx();

  // Async push to Google Sheets — all new calls (non-blocking, best effort)
  if (newCallObjects.length > 0) {
    appendCallsToSheet(newCallObjects).catch((err) => {
      req.log.warn({ err }, "Failed to append calls to Google Sheets");
    });
  }

  // Push any first-time caller (any type) to "عملاء محتملون" sheet immediately
  const newLeads = newCallObjects.filter((c) => c.is_first_call === 1);
  if (newLeads.length > 0) {
    appendLeadsToSheet(newLeads).catch((err) => {
      req.log.warn({ err }, "Failed to append leads to Google Sheets");
    });
  }

  res.json(
    SyncCallsResponse.parse({ synced, firstCallers, skipped, newCallerCallIds }),
  );

  // After every sync, auto-retry any failed analyses that have stored audio (fire-and-forget)
  if (synced > 0 || skipped > 0) {
    autoRetryFailedAnalyses().catch((err) =>
      req.log?.warn({ err }, "autoRetryFailedAnalyses error after sync")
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
  const db = getDb();

  // A phone is "new" only if it's not in the contacts table AND has no saved name.
  // The check-new endpoint receives raw phone numbers without names, so we check
  // the contacts table name field: if a contact exists with a non-null name, it's a saved contact.
  const newPhones = phones.filter((phone) => {
    const contact = db
      .prepare("SELECT id, name FROM contacts WHERE phone = ?")
      .get(phone) as { id: number; name: string | null } | undefined;
    // Not new if already in contacts table with a saved name
    if (contact && contact.name) return false;
    // Not new if already in contacts table (called before, even without a name)
    if (contact) return false;
    return true;
  });

  res.json(CheckNewCallersResponse.parse({ newPhones }));
});

router.post("/sync/contacts", async (req, res): Promise<void> => {
  const parsed = SyncContactsBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const { contacts } = parsed.data;
  const db = getDb();

  const upsert = db.prepare(`
    INSERT INTO contacts (phone, name, call_count, first_seen, last_seen)
    VALUES (?, ?, 0, datetime('now'), datetime('now'))
    ON CONFLICT(phone) DO UPDATE SET
      name = CASE WHEN contacts.name IS NULL OR contacts.name = '' THEN excluded.name ELSE contacts.name END
  `);

  const tx = db.transaction(() => {
    let imported = 0;
    for (const c of contacts) {
      const normalizedPhone = c.phone.replace(/\s+/g, "");
      if (!normalizedPhone) continue;
      const result = upsert.run(normalizedPhone, c.name.trim());
      if (result.changes > 0) imported++;
    }
    return imported;
  });

  const imported = tx();
  res.json(SyncContactsResponse.parse({ imported, total: contacts.length }));
});

export default router;

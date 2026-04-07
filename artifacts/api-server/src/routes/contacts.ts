import { Router, type IRouter } from "express";
import { getDb } from "../lib/database";
import {
  GetContactsResponse,
  GetContactsQueryParams,
  GetContactHistoryResponse,
  UpsertContactBody,
  UpsertContactResponse,
  GetContactHistoryParams,
  UpdateCallbackStatusBody,
  UpdateCallbackStatusResponse,
  UpdateCallbackStatusParams,
} from "@workspace/api-zod";

const router: IRouter = Router();

router.get("/contacts", async (req, res): Promise<void> => {
  const db = getDb();
  const parsed = GetContactsQueryParams.safeParse(req.query);
  const search = parsed.success ? (parsed.data.search ?? null) : null;

  let contacts;
  if (search) {
    contacts = db
      .prepare(
        "SELECT * FROM contacts WHERE phone LIKE ? OR name LIKE ? ORDER BY call_count DESC",
      )
      .all(`%${search}%`, `%${search}%`);
  } else {
    contacts = db
      .prepare("SELECT * FROM contacts ORDER BY call_count DESC")
      .all();
  }

  res.json(GetContactsResponse.parse(contacts));
});

router.post("/contacts", async (req, res): Promise<void> => {
  const parsed = UpsertContactBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const { phone, name, tags, notes } = parsed.data;
  const db = getDb();

  const existing = db
    .prepare("SELECT * FROM contacts WHERE phone = ?")
    .get(phone) as { id: number } | undefined;

  if (existing) {
    db.prepare(
      "UPDATE contacts SET name = ?, tags = ?, notes = ? WHERE phone = ?",
    ).run(name ?? null, tags ?? null, notes ?? null, phone);
  } else {
    db.prepare(
      "INSERT INTO contacts (phone, name, tags, notes, call_count) VALUES (?, ?, ?, ?, 0)",
    ).run(phone, name ?? null, tags ?? null, notes ?? null);
  }

  const contact = db
    .prepare("SELECT * FROM contacts WHERE phone = ?")
    .get(phone);

  res.json(UpsertContactResponse.parse(contact));
});

router.get("/contacts/:phone", async (req, res): Promise<void> => {
  const rawPhone = Array.isArray(req.params.phone)
    ? req.params.phone[0]
    : req.params.phone;

  const params = GetContactHistoryParams.safeParse({ phone: rawPhone });
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const db = getDb();
  const contact = db
    .prepare("SELECT * FROM contacts WHERE phone = ?")
    .get(params.data.phone);

  if (!contact) {
    res.status(404).json({ error: "Contact not found" });
    return;
  }

  const calls = db
    .prepare(
      "SELECT * FROM calls WHERE phone = ? ORDER BY timestamp DESC LIMIT 100",
    )
    .all(params.data.phone);

  res.json(GetContactHistoryResponse.parse({ contact, calls }));
});

router.patch("/contacts/:phone/callback", async (req, res): Promise<void> => {
  const rawPhone = Array.isArray(req.params.phone)
    ? req.params.phone[0]
    : req.params.phone;

  const pathParams = UpdateCallbackStatusParams.safeParse({ phone: rawPhone });
  if (!pathParams.success) {
    res.status(400).json({ error: pathParams.error.message });
    return;
  }

  const body = UpdateCallbackStatusBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }

  const db = getDb();
  const contact = db
    .prepare("SELECT id FROM contacts WHERE phone = ?")
    .get(pathParams.data.phone);

  if (!contact) {
    res.status(404).json({ error: "Contact not found" });
    return;
  }

  const callbackDoneVal = body.data.callback_done ? 1 : 0;
  db.prepare(
    "UPDATE contacts SET callback_done = ? WHERE phone = ?",
  ).run(callbackDoneVal, pathParams.data.phone);

  res.json(
    UpdateCallbackStatusResponse.parse({
      success: true,
      callback_done: callbackDoneVal,
    }),
  );
});

export default router;

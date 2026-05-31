import { Router, type IRouter } from "express";
import { queryOne, queryAll, queryRun, queryInsert } from "../lib/database";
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
  const parsed = GetContactsQueryParams.safeParse(req.query);
  const search = parsed.success ? (parsed.data.search ?? null) : null;

  let contacts;
  if (search) {
    contacts = await queryAll(
      "SELECT * FROM contacts WHERE phone LIKE $1 OR name LIKE $2 ORDER BY call_count DESC",
      [`%${search}%`, `%${search}%`],
    );
  } else {
    contacts = await queryAll("SELECT * FROM contacts ORDER BY call_count DESC");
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

  const existing = await queryOne<{ id: number }>(
    "SELECT * FROM contacts WHERE phone = $1",
    [phone],
  );

  if (existing) {
    await queryRun(
      "UPDATE contacts SET name = $1, tags = $2, notes = $3 WHERE phone = $4",
      [name ?? null, tags ?? null, notes ?? null, phone],
    );
  } else {
    await queryInsert(
      "INSERT INTO contacts (phone, name, tags, notes, call_count) VALUES ($1, $2, $3, $4, 0) RETURNING id",
      [phone, name ?? null, tags ?? null, notes ?? null],
    );
  }

  const contact = await queryOne("SELECT * FROM contacts WHERE phone = $1", [phone]);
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

  const contact = await queryOne(
    "SELECT * FROM contacts WHERE phone = $1",
    [params.data.phone],
  );

  if (!contact) {
    res.status(404).json({ error: "Contact not found" });
    return;
  }

  const calls = await queryAll(
    "SELECT * FROM calls WHERE phone = $1 ORDER BY timestamp DESC LIMIT 100",
    [params.data.phone],
  );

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

  const contact = await queryOne<{ id: number }>(
    "SELECT id FROM contacts WHERE phone = $1",
    [pathParams.data.phone],
  );

  if (!contact) {
    res.status(404).json({ error: "Contact not found" });
    return;
  }

  const callbackDoneVal = body.data.callback_done ? 1 : 0;
  await queryRun(
    "UPDATE contacts SET callback_done = $1 WHERE phone = $2",
    [callbackDoneVal, pathParams.data.phone],
  );

  res.json(
    UpdateCallbackStatusResponse.parse({
      success: true,
      callback_done: callbackDoneVal,
    }),
  );
});

export default router;

import AsyncStorage from "@react-native-async-storage/async-storage";
import axios from "axios";
import { SERVER_URL_KEY } from "./callSync";

export const LAST_CONTACT_SYNC_KEY = "callyzer_last_contact_sync_ts";

export type ContactSyncResult = {
  imported: number;
  total: number;
  error?: string;
};

export async function syncDeviceContacts(): Promise<ContactSyncResult> {
  const serverUrl = await AsyncStorage.getItem(SERVER_URL_KEY);
  if (!serverUrl) {
    return { imported: 0, total: 0, error: "لم يتم تحديد رابط الخادم بعد" };
  }

  let Contacts: typeof import("expo-contacts");
  try {
    Contacts = await import("expo-contacts");
  } catch {
    return { imported: 0, total: 0, error: "مكتبة جهات الاتصال غير متاحة" };
  }

  const { status } = await Contacts.requestPermissionsAsync();
  if (status !== "granted") {
    return { imported: 0, total: 0, error: "لم يتم منح إذن جهات الاتصال" };
  }

  const { data } = await Contacts.getContactsAsync({
    fields: [Contacts.Fields.PhoneNumbers, Contacts.Fields.Name],
  });

  const pairs: Array<{ phone: string; name: string }> = [];
  for (const c of data) {
    if (!c.phoneNumbers?.length) continue;
    const name = (c.name ?? c.firstName ?? "").trim();
    if (!name) continue;
    for (const ph of c.phoneNumbers) {
      const phone = ph.number?.replace(/\s+/g, "");
      if (phone) pairs.push({ phone, name });
    }
  }

  if (pairs.length === 0) {
    return { imported: 0, total: 0 };
  }

  const BATCH = 500;
  const base = serverUrl.replace(/\/$/, "");
  let totalImported = 0;

  for (let i = 0; i < pairs.length; i += BATCH) {
    const batch = pairs.slice(i, i + BATCH);
    const res = await axios.post(
      `${base}/api/sync/contacts`,
      { contacts: batch },
      { timeout: 30000 },
    );
    totalImported += res.data?.imported ?? 0;
  }

  await AsyncStorage.setItem(LAST_CONTACT_SYNC_KEY, String(Date.now()));
  return { imported: totalImported, total: pairs.length };
}

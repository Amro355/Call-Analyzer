/**
 * Normalise a Saudi phone number to E.164 (+9665XXXXXXXX).
 * Non-Saudi numbers are returned as-is (with whitespace stripped).
 */
export function normalizePhone(phone: string): string {
  let p = phone.replace(/[\s\-().]/g, "");

  if (p.startsWith("00966")) {
    p = "+" + p.slice(2);
  } else if (p.startsWith("9665") && !p.startsWith("+")) {
    p = "+" + p;
  } else if (p.startsWith("05") && p.length === 10) {
    p = "+966" + p.slice(1);
  } else if (/^5\d{8}$/.test(p)) {
    p = "+966" + p;
  }

  return p;
}

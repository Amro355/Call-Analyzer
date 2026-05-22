// Google Sheets REST caller
// Supports two auth modes:
//   1. Google Service Account (GOOGLE_SERVICE_ACCOUNT_JSON env var) — for external servers
//   2. Replit connectors-sdk proxy (auto-handles identity/token refresh) — for Replit deployment
import { google } from "googleapis";
import { ReplitConnectors } from "@replit/connectors-sdk";

// A function that makes an authenticated REST call to the Sheets v4 API and returns parsed JSON.
// path  — e.g. "/v4/spreadsheets/{id}/values/{range}:append?valueInputOption=RAW"
// body  — JSON-serialisable request body (omit for GET/DELETE)
export type SheetsCaller = (method: string, path: string, body?: unknown) => Promise<unknown>;

// ── Service Account mode ──────────────────────────────────────────────────────

function tryServiceAccountCallerFactory(): (() => Promise<SheetsCaller>) | null {
  const json = process.env["GOOGLE_SERVICE_ACCOUNT_JSON"];
  if (!json) return null;

  const credentials = JSON.parse(json) as Record<string, unknown>;

  return async () => {
    const auth = new google.auth.GoogleAuth({
      credentials,
      scopes: ["https://www.googleapis.com/auth/spreadsheets"],
    });
    const token = await auth.getAccessToken();

    return async (method: string, path: string, body?: unknown) => {
      const res = await fetch(`https://sheets.googleapis.com${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`Sheets API ${res.status}: ${text.slice(0, 300)}`);
      }
      return res.json() as unknown;
    };
  };
}

// ── Replit connectors-sdk proxy mode ─────────────────────────────────────────

function getReplitCallerFactory(): () => Promise<SheetsCaller> {
  return async () => {
    const connectors = new ReplitConnectors();

    return async (method: string, path: string, body?: unknown) => {
      const res = await connectors.proxy("google-sheet", path, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`Sheets API ${res.status}: ${text.slice(0, 300)}`);
      }
      return res.json() as unknown;
    };
  };
}

// ── Public API ────────────────────────────────────────────────────────────────

// Returns a factory that creates a fresh authenticated caller on each invocation.
// WARNING: Call the factory fresh on every request — tokens expire.
export function getUncachableSheetsCallerFactory(): () => Promise<SheetsCaller> {
  return tryServiceAccountCallerFactory() ?? getReplitCallerFactory();
}

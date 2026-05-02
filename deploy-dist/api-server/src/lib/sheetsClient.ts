// Google Sheets integration
// Supports two auth modes:
//   1. Google Service Account (GOOGLE_SERVICE_ACCOUNT_JSON env var) — for Ubuntu/external servers
//   2. Replit OAuth connector (REPLIT_CONNECTORS_HOSTNAME + REPL_IDENTITY/WEB_REPL_RENEWAL) — for Replit deployment
import { google } from "googleapis";

// ── Service Account mode ──────────────────────────────────────────────────────

function tryServiceAccountClient() {
  const json = process.env["GOOGLE_SERVICE_ACCOUNT_JSON"];
  if (!json) return null;

  const credentials = JSON.parse(json) as Record<string, unknown>;
  const auth = new google.auth.GoogleAuth({
    credentials,
    scopes: ["https://www.googleapis.com/auth/spreadsheets"],
  });
  return google.sheets({ version: "v4", auth });
}

// ── Replit OAuth connector mode ───────────────────────────────────────────────

let connectionSettings: {
  settings: {
    expires_at?: string;
    access_token?: string;
    oauth?: { credentials?: { access_token?: string } };
  };
} | null = null;

function extractToken(settings: typeof connectionSettings): string | undefined {
  return (
    settings?.settings?.access_token ||
    settings?.settings?.oauth?.credentials?.access_token
  );
}

async function getReplitAccessToken(): Promise<string> {
  if (
    connectionSettings &&
    connectionSettings.settings.expires_at &&
    new Date(connectionSettings.settings.expires_at).getTime() > Date.now()
  ) {
    const cachedToken = extractToken(connectionSettings);
    if (cachedToken) return cachedToken;
  }

  const hostname = process.env["REPLIT_CONNECTORS_HOSTNAME"];
  const xReplitToken = process.env["REPL_IDENTITY"]
    ? "repl " + process.env["REPL_IDENTITY"]
    : process.env["WEB_REPL_RENEWAL"]
    ? "depl " + process.env["WEB_REPL_RENEWAL"]
    : null;

  if (!hostname || !xReplitToken) {
    throw new Error(
      "Google Sheets not configured. Set GOOGLE_SERVICE_ACCOUNT_JSON for external servers, " +
        "or configure the Replit google-sheet connector for Replit deployments."
    );
  }

  const res = await fetch(
    "https://" +
      hostname +
      "/api/v2/connection?include_secrets=true&connector_names=google-sheet",
    {
      headers: {
        Accept: "application/json",
        "X-Replit-Token": xReplitToken,
      },
    }
  );

  const data = (await res.json()) as { items?: typeof connectionSettings[] };
  connectionSettings = data.items?.[0] ?? null;

  const accessToken = extractToken(connectionSettings);

  if (!connectionSettings || !accessToken) {
    throw new Error("Google Sheet not connected via Replit connector");
  }
  return accessToken;
}

// ── Public API ────────────────────────────────────────────────────────────────

// WARNING: Never cache this client.
// Access tokens expire — always call fresh per request.
export async function getUncachableGoogleSheetClient() {
  // Prefer Service Account (works on Ubuntu and any server)
  const saClient = tryServiceAccountClient();
  if (saClient) return saClient;

  // Fallback: Replit OAuth connector (Replit deployment only)
  const accessToken = await getReplitAccessToken();
  const oauth2Client = new google.auth.OAuth2();
  oauth2Client.setCredentials({ access_token: accessToken });
  return google.sheets({ version: "v4", auth: oauth2Client });
}

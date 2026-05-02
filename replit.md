# Callyzer — متابع المكالمات

## Overview

Full-stack call analytics system with a web dashboard, Android mobile app, and shared REST API.
Arabic RTL design with a teal (#01696f) theme throughout.

## Architecture

```
artifacts/api-server/       — Express 5 REST API, better-sqlite3 (SQLite), port 8080
artifacts/callyzer-dashboard/ — React + Vite web dashboard, Arabic RTL, Tailwind CSS
artifacts/callyzer-mobile/   — Expo React Native mobile app (Android/iOS/Web), 4 tabs
lib/api-client-react/        — Auto-generated React Query hooks (Orval from OpenAPI spec)
lib/api-zod/                 — Auto-generated Zod schemas from OpenAPI spec
lib/db/                      — Drizzle ORM schema (not used in prod yet — API uses raw better-sqlite3)
```

## Stack

- **Monorepo**: pnpm workspaces, Node.js 24
- **API**: Express 5, better-sqlite3 (SQLite), pino logger
- **Web**: React 19, Vite, Tailwind CSS 4, Wouter routing, Chart.js + react-chartjs-2, shadcn/ui components
- **Mobile**: Expo SDK 54, expo-router 6, @tanstack/react-query, axios, expo-task-manager, expo-background-fetch, react-native-call-log
- **Validation**: Zod, drizzle-zod
- **API codegen**: Orval (from `lib/api-spec/openapi.yaml`)
- **Build**: esbuild

## Key Features

1. **Web dashboard** (7 pages): لوحة التحكم, المكالمات, المكالمات الفائتة, جهات الاتصال, التحليلات, الأجهزة, **تحليل التسجيلات** (جديد)
2. **Mobile app** (4 tabs): الداشبورد, المكالمات, الإعداد, الإعدادات
   - **الداشبورد**: incoming calls hero, KPI row, recent 10 calls list
   - **المكالمات**: full call log with type filters (ALL/INCOMING/OUTGOING/MISSED/REJECTED)
   - **الإعداد**: server URL, device name (expo-device auto-fill), owner name, call log permission
   - **الإعدادات**: manual sync (axios + react-native-call-log), background sync (expo-task-manager + expo-background-fetch), interval control, connected devices, clear data
   - Background task: `CALLYZER_BACKGROUND_SYNC` registered via expo-background-fetch; Android-only (guarded with Platform.OS check)
   - Call log: `lib/callSync.ts` uses react-native-call-log (requires dev build for READ_CALL_LOG permission)
3. **Call sync API**: `/api/sync` — devices POST calls in batches; first-call detection built-in
   - Fixed: contact stats only incremented when call is newly inserted (no double-counting on re-sync)
4. **Google Sheets export**: `/api/export/sheets` — exports all calls; needs OAuth setup (see below)
   - Uses `sheets_v4.Sheets` type properly (no `any` casts); googleapis v4 `requestBody` API
5. **Analytics**: hourly/daily trend, call type distribution, new vs returning callers, missed caller analysis
6. **Callback tracking**: missed callers have a "تم الرد" (called back) toggle; stored in contacts.callback_done
   - `PATCH /api/contacts/:phone/callback` — toggles callback_done for a contact
7. **AI Call Recording Analysis** (NEW):
   - Web: `/recording-analysis` page — drag-and-drop audio upload, Whisper STT, GPT analysis (summary/sentiment/topics/action items), history log
   - Mobile: "تحليل التسجيلات" section in Settings screen — expo-document-picker to pick audio file, upload to server
   - API: `POST /api/analysis/upload` (multipart, multer, 50MB limit); `GET /api/analysis`; `GET /api/analysis/:id`
   - DB: `call_analysis` table in SQLite (phone, call_id, filename, transcription, summary, sentiment, topics, action_items, language, created_at)
   - Models: `gpt-4o-mini-transcribe` (Whisper STT), `gpt-5.2` (GPT analysis)
   - Env: `AI_INTEGRATIONS_OPENAI_BASE_URL` + `AI_INTEGRATIONS_OPENAI_API_KEY` (provisioned via Replit AI Integrations)

## Database

SQLite at `artifacts/api-server/calls.db`. Seeded with ~70 demo calls on first run.
Native binding: `node_modules/.pnpm/better-sqlite3@12.8.0/.../build/Release/better_sqlite3.node`
(Downloaded automatically by the `dev` script using `prebuild-install`)

## Key Commands

```bash
pnpm run typecheck            # TypeScript check all packages
pnpm --filter @workspace/api-server run dev   # Start API server (port 8080)
pnpm --filter @workspace/callyzer-dashboard run dev  # Start web dashboard
pnpm --filter @workspace/callyzer-mobile run dev     # Start Expo app
pnpm --filter @workspace/api-spec run codegen        # Regenerate API hooks from OpenAPI
```

## Environment Variables

### Replit (auto-injected)
- `PORT` — assigned per-workflow by Replit (each artifact has its own port)
- `BASE_PATH` — URL path prefix per-artifact (e.g. `/callyzer-dashboard`)
- `EXPO_PUBLIC_DOMAIN` — set to `$REPLIT_DEV_DOMAIN` in the Expo workflow script
- `REPLIT_CONNECTORS_HOSTNAME`, `REPL_IDENTITY`, `WEB_REPL_RENEWAL` — auto-injected by Replit for integrations

### Ubuntu / External Server (set in /opt/callyzer/.env)
- `PORT` — port the API server listens on (default: 4000)
- `DB_PATH` — absolute path to the SQLite database file (default: next to dist/index.mjs)
- `GOOGLE_SERVICE_ACCOUNT_JSON` — full JSON content of Google Service Account key file
- `NODE_ENV=production`

## Google Sheets Integration

Two modes supported (auto-detected in `sheetsClient.ts`):
1. **Google Service Account** (priority) — set `GOOGLE_SERVICE_ACCOUNT_JSON` env var; works on any server
2. **Replit OAuth connector** (fallback) — uses `REPLIT_CONNECTORS_HOSTNAME` + `REPL_IDENTITY`/`WEB_REPL_RENEWAL`

`artifacts/api-server/src/lib/sheets.ts` contains the full export logic.

## Ubuntu Deployment

See `DEPLOY.md` for the full step-by-step guide. Summary:
- `bash scripts/deploy-build.sh` — builds API + Dashboard
- `deploy/nginx.conf` — Nginx reverse proxy config
- `deploy/callyzer-api.service` — systemd service for the API
- `deploy/.env.example` — environment variable template
- DB path configurable via `DB_PATH` env var
- Dashboard: `BASE_PATH` and `PORT` now have sensible defaults (no crash outside Replit)

## API Endpoints

```
GET  /api/health
GET  /api/dashboard         — KPIs, recent calls, 7-day trend
GET  /api/calls             — paginated call list with search/type filter
GET  /api/calls/missed      — missed call stats + frequent missed callers
GET  /api/contacts          — contacts list
POST /api/contacts          — upsert contact (phone, name, tags, notes)
GET  /api/contacts/:phone/history — call history for a contact
GET  /api/analytics/hourly  — hourly call distribution
GET  /api/analytics/daily   — daily call trend (last N days)
GET  /api/devices           — registered devices list
POST /api/sync              — sync calls from device
GET  /api/export/csv        — CSV export
POST /api/export/sheets     — Google Sheets export
```

## Color Theme

```
Primary: #01696f (HSL 183 98% 22%)
Background: #f7f6f2
Dark bg: #171614
Font (web): Cairo (Google Fonts)
Font (mobile): Inter (expo-google-fonts)
```

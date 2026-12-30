# AttendX

AttendX is a full-stack, subject-wise attendance manager for academic semester tracking. It uses React/Vite, Express, and SQLite.

## Features

- Subject CRUD with archive/restore and individual targets
- Attendance for present, absent, cancelled, and holiday statuses
- Duplicate, validation, and missing-record protection
- Dashboard and subject analytics calculated from SQLite records
- FullCalendar monthly, weekly, daily, and list views
- Weekly timetable with lecture-instance generation
- Attendance recovery and maximum-miss calculations
- CSV and PDF reports
- Dark/light themes and responsive layout
- Optional Google Calendar integration hooks; credentials are server-only
- Email/password accounts with secure server-side sessions and user-isolated data
- Password recovery using the configured Resend email API
- Profile updates, password changes, secure account deletion, and protected admin user management

## Start locally

Requirements: Node.js 20+ and npm.

```powers
npm.cmd install
npm.cmd run setup
Copy-Item .env.example .env
npm.cmd run dev
```

Open `http://localhost:5173`; unauthenticated visitors can create an account or sign in. The API runs at `http://localhost:4000`.

## Backend

```powers
npm.cmd install --prefix backend
npm.cmd run dev --prefix backend
```

SQLite is created automatically at `backend/data/attendx.db`. Set `DATABASE_PATH` in `.env` for a different persistent database path. Passwords are bcrypt-hashed; session cookies are HttpOnly and scoped to the server. `SESSION_SECRET` must be a random secret in production.

Password reset delivery requires `EMAIL_PROVIDER_API_KEY`, a verified `EMAIL_FROM`, and `PASSWORD_RESET_URL`. These settings use Resend's email API. If they are absent, the forgot-password endpoint reports that email integration is not configured.

## Frontend

```powers
npm.cmd install --prefix frontend
npm.cmd run dev --prefix frontend
npm.cmd run build --prefix frontend
```

Set `VITE_API_URL` to a deployed API URL when building for hosting.

## Tests

```powers
npm.cmd test
```

The suite uses an isolated test database and exercises authentication, password reset, session security, cross-account isolation, subject, attendance, calculation, calendar, timetable, settings, export, validation, and persistence scenarios.

## API documentation

- Authentication: `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`, `GET /api/auth/session`, `POST /api/auth/forgot-password`, `POST /api/auth/reset-password`, `PUT /api/auth/change-password`
- User profile: `GET/PUT /api/users/me`, `DELETE /api/users/me`
- Administration: `GET /api/admin/users`, `GET /api/admin/users/:id`, `PUT /api/admin/users/:id/status`, `DELETE /api/admin/users/:id`, `DELETE /api/admin/users/:id/sessions`
- `GET /api/health`
- Subjects: `GET/POST /api/subjects`, `GET/PUT/DELETE /api/subjects/:id`, `POST /api/subjects/:id/restore`
- Attendance: `GET/POST /api/attendance`, `GET/PUT/DELETE /api/attendance/:id`
- Dashboard: `GET /api/dashboard`, `/api/dashboard/subject-summary`, `/api/dashboard/monthly-summary`
- Calendar: `GET/POST /api/calendar`, `PUT/DELETE /api/calendar/:id`
- Timetable: `GET/POST /api/timetable`, `PUT/DELETE /api/timetable/:id`, `POST /api/timetable/generate`
- Analytics: `GET /api/analytics/overview`, `/subjects`, `/monthly`, `/export/csv`, `/export/pdf`
- Settings: `GET/PUT /api/settings`

The API returns `{ "success": true, "data": ... }` on success and `{ "success": false, "error": { "code": ..., "message": ... } }` on failure.

## Production deployment

AttendX currently uses SQLite. The `DATABASE_URL` variable is reserved and is not a PostgreSQL adapter. Do not deploy authenticated data to Vercel's function filesystem: its SQLite file is stored in ephemeral `/tmp`, so accounts, sessions, and attendance are not durable across instances or deploys. For production authentication, run the Express backend on a persistent host with a backed-up disk and a single durable SQLite database, or implement a shared production database adapter before using serverless hosting.

For the current codebase, the least disruptive production setup is a persistent SQLite volume with one Express backend process, while Vercel serves the static frontend. `.railway/railway.ts` defines the backend and daily volume backups. Keep the browser's `/api` requests on the Vercel origin by setting Vercel's server-side `BACKEND_URL` to the backend origin; `api/index.js` proxies requests and cookies. This preserves the `SameSite=Lax` session cookie and avoids third-party-cookie blocking. Do not expose registration on the current Vercel `/tmp` API.

For this setup:

1. Build the frontend: `npm.cmd run build --prefix frontend`.
2. Serve `frontend/dist` behind HTTPS (or deploy it to a static host).
3. Configure `SESSION_SECRET` (at least 32 cryptographically random bytes), `CORS_ORIGIN`, and `FRONTEND_URL` server-side.
4. Set `DATABASE_PATH` to a persistent, backed-up path and keep the SQLite database on storage shared by the Express process.
5. Configure `EMAIL_PROVIDER_API_KEY`, `EMAIL_FROM`, and an HTTPS `PASSWORD_RESET_URL` for password recovery.
6. Configure Vercel's server-side `BACKEND_URL` to the deployed Railway service origin and keep `VITE_API_URL=/api`; do not point browser requests directly to a different-site API host while cookies use `SameSite=Lax`.
7. Run `npm.cmd start --prefix backend` behind a reverse proxy and process manager. Configure Google OAuth only with server environment variables; no Google credentials are stored in the frontend.

For a public deployment, place the backend behind HTTPS, restrict CORS, use a process manager, and back up the SQLite database and WAL files.

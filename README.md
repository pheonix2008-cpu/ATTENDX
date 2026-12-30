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

## Start locally

Requirements: Node.js 20+ and npm.

```powers
npm.cmd install
npm.cmd run setup
Copy-Item .env.example .env
npm.cmd run dev
```

Open `http://localhost:5173`. The API runs at `http://localhost:4000`.

## Backend

```powers
npm.cmd install --prefix backend
npm.cmd run dev --prefix backend
```

SQLite is created automatically at `backend/data/attendx.db`. Set `DATABASE_PATH` in `.env` for a different database path.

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

The suite uses an isolated test database and exercises subject, attendance, calculation, calendar, timetable, settings, export, validation, and persistence scenarios.

## API documentation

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

1. Build the frontend: `npm.cmd run build --prefix frontend`
2. Serve `frontend/dist` behind HTTPS (or deploy it to a static host).
3. Set `CORS_ORIGIN` to the deployed frontend origin.
4. Set `DATABASE_PATH` to a persistent, backed-up local path.
5. Run `npm.cmd start --prefix backend` behind a reverse proxy and process manager.
6. Configure Google OAuth only with server environment variables. No Google credentials are stored in the frontend.

For a public deployment, place the backend behind HTTPS, restrict CORS, use a process manager, and back up the SQLite database and WAL files.

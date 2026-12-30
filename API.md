# AttendX API

All endpoints are prefixed with `/api`.

## Responses

Successful responses use:

```json
{ "success": true, "data": {} }
```

Errors use:

```json
{
  "success": false,
  "error": { "code": "NOT_FOUND", "message": "Subject not found" }
}
```

## Authentication

Auth endpoints are under `/auth`. Registration and login issue an HttpOnly, SameSite=Lax session cookie; the browser client includes credentials automatically. Sessions expire after seven days. Logout revokes the current server-side session. Protected application endpoints require a valid session and return `401` otherwise.

| Method | Route | Purpose |
|---|---|---|
| POST | `/auth/register` | Create an account and start a session |
| POST | `/auth/login` | Verify credentials and start a session |
| POST | `/auth/logout` | Revoke the current session |
| GET | `/auth/me` | Restore the current user |
| GET | `/auth/session` | Validate the session and report remaining lifetime |
| POST | `/auth/forgot-password` | Request a one-time email reset link |
| POST | `/auth/reset-password` | Set a new password and revoke all sessions |

Passwords require at least 12 characters with uppercase, lowercase, and a number; bcrypt is used for password hashes. Registration normalizes email addresses and enforces a unique email constraint. Reset tokens expire after 30 minutes and are single-use. Email delivery requires the server-side Resend configuration in `.env`; until configured, forgot-password returns an explicit `EMAIL_NOT_CONFIGURED` response.

All subjects, attendance, calendar, timetable, settings, analytics, and report queries are scoped to the authenticated user. Never send or trust a client-supplied user ID as authorization.

## Subjects

| Method | Route | Purpose |
|---|---|---|
| GET | `/subjects` | List active subjects |
| GET | `/subjects?includeArchived=true` | Include archived subjects |
| POST | `/subjects` | Create subject |
| GET | `/subjects/:id` | Get subject |
| PUT | `/subjects/:id` | Edit subject |
| DELETE | `/subjects/:id` | Archive subject |
| POST | `/subjects/:id/restore` | Restore archived subject |

## Attendance

| Method | Route | Purpose |
|---|---|---|
| GET | `/attendance` | List records; optional `subjectId`, `status`, `date` filters |
| POST | `/attendance` | Create attendance record |
| GET | `/attendance/:id` | Get record |
| PUT | `/attendance/:id` | Edit record |
| DELETE | `/attendance/:id` | Delete record |

Valid statuses: `PRESENT`, `ABSENT`, `CANCELLED`, `HOLIDAY`.

## Dashboard and analytics

- `GET /dashboard`
- `GET /dashboard/subject-summary`
- `GET /dashboard/monthly-summary`
- `GET /analytics/overview`
- `GET /analytics/subjects`
- `GET /analytics/monthly`
- `GET /analytics/export/csv`
- `GET /analytics/export/pdf`

## Calendar and timetable

- `GET/POST /calendar`
- `PUT/DELETE /calendar/:id`
- `GET/POST /timetable`
- `PUT/DELETE /timetable/:id`
- `POST /timetable/generate`

Calendar generation accepts `start_date` and `end_date` ISO dates.

## Settings

- `GET /settings`
- `PUT /settings`

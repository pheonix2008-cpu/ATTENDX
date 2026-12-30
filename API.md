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

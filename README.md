# FieldTrack — Phase 1 & Phase 2 Field Force Management Platform

FieldTrack is a multi-tenant field force management platform consisting of a complete Node.js + Express REST API (Admin + Mobile APIs) and a Liquid Glass React Admin Panel with live route mapping, geofenced attendance, visit photo proof, reporting hierarchy, Tasks, Customers CRM, Locations, Leave & Permission, Reimbursement & KM Claims, Scheduled Ready-Made Reports, and a Drag-and-Drop Form Builder.

---

## Architecture & Repository Layout

- `/server.ts` — Full-stack Express server mounting security middleware (`helmet`, scoped CORS, `express-rate-limit`), `/api/*` routers, `/uploads/*` path-confined photo/report delivery, Phase 2 background scheduler, and Vite SPA serving on port `3000`.
- `/server/models/mongooseModels.ts` — Complete Mongoose schemas and compound indexes for all Phase 1 & Phase 2 models (`Company`, `Branch`, `Department`, `User`, `AttendanceDay`, `LocationPoint`, `Visit`, `Notification`, `AuditLog`, `Task`, `Customer`, `Location`, `LeaveType`, `LeaveBalance`, `LeaveRequest`, `ReimbursementSettings`, `ReimbursementClaim`, `ReportSubscription`, `GeneratedReport`, `FormTemplate`, `FormSubmission`).
- `/server/db/store.ts` — Dual-mode storage layer: connects to MongoDB via Mongoose whenever `MONGODB_URI` is set, and falls back seamlessly to a local persistent JSON disk store (`./data/fieldtrack-db.json`) when running without a local `mongod` daemon.
- `/server/utils/geo.ts` & `/server/utils/phase2.ts` — Pure server-side Haversine distance, geofence checks, GPS gap/waiting/mock filtering, CSV RFC-4180 parser & formula-safe exporter, repeat-task date advancement, leave balance math, and server-authoritative KM reimbursement calculation.
- `/server/utils/permissions.ts` — RBAC permission matrix (`super_admin`, `admin`, `manager`, `employee`) and cycle-safe reporting subtree isolation.
- `/server/routes/` — `authCompany.ts`, `users.ts`, `mobile.ts`, `adminData.ts`, `tasksCustomersLocations.ts`, `leaveReimbursement.ts`, `readyReportsForms.ts`, `mobilePhase2.ts`.
- `/server/seed.ts` — Deterministic demo company seed script covering all Phase 1 and Phase 2 modules.
- `/src/` — React + Vite + Tailwind CSS v4 Admin Panel with Dark/Light Liquid Glass theme and Google Maps Platform (`@vis.gl/react-google-maps`).

---

## Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Configure environment (copy .env.example to .env)
cp .env.example .env

# 3. Seed demo company, Phase 1 routes, and all Phase 2 demo modules
npm run seed

# 4. Run full-stack server + admin panel on http://localhost:3000
npm run dev

# 5. Run unit tests (geo math + RBAC + Phase 2 pure logic)
npm test

# 6. Build for production
npm run build
```

---

## Environment Variables (`.env.example`)

| Variable | Description |
| --- | --- |
| `PORT` | Server port (default `3000`). |
| `APP_URL` | Public URL of the app (used in CORS allowlist). |
| `MONGODB_URI` | Optional MongoDB connection string. Uses Mongoose when set; otherwise persists to `./data/fieldtrack-db.json`. |
| `JWT_SECRET` | Secret key for signing JWT Bearer tokens (minimum 16 chars in production). |
| `JWT_EXPIRES_IN` | JWT expiration window (default `24h`). |
| `CORS_ORIGINS` | Comma-separated allowed origins. |
| `UPLOAD_DIR` | Local disk directory for uploaded photos, receipts, signatures, and CSV reports (default `uploads`). |
| `MAX_UPLOAD_MB` | Maximum upload size in MB (default `5`). |
| `VITE_GOOGLE_MAPS_API_KEY` | Browser API key for Google Maps Platform (`@vis.gl/react-google-maps`). |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Optional SMTP settings for scheduled report emails. When unset, scheduled reports still generate CSV files and wait in **Reports -> My Reports** for download (the UI explicitly reports `Email not configured`). |

---

## Demo Login Credentials (Seeded: Apex Field Ops)

Password for all seeded accounts: **`FieldTrack@2026`**  
Default mobile Device PIN for seeded employees: **`1234`**

| Role | Name | Email | Phone (Mobile Login) | Scope |
| --- | --- | --- | --- | --- |
| Super Admin | Aarav Sharma | `admin@fieldtrack.demo` | `+919800000001` | Full company |
| Manager | Priya Menon | `priya.manager@fieldtrack.demo` | `+919800000002` | Sales subtree (Arjun, Meera, Sneha) |
| Manager | Vikram Rao | `vikram.manager@fieldtrack.demo` | `+919800000003` | Service subtree (Rohan, Kabir) |
| Employee | Arjun Nair | `arjun.field@fieldtrack.demo` | `+919800000011` | Mobile API only (route with GPS gap + waiting + 2 visits + tasks + leave) |
| Employee | Meera Iyer | `meera.field@fieldtrack.demo` | `+919800000012` | Mobile API only (ongoing visit + mock GPS alert + flagged KM claim) |
| Employee | Sneha Kulkarni | `sneha.field@fieldtrack.demo` | `+919800000013` | Mobile API only (overdue task + pending device reset) |
| Employee | Rohan Verma | `rohan.field@fieldtrack.demo` | `+919800000014` | Mobile API only (Whitefield service route + approved claim) |
| Employee | Kabir Deshmukh | `kabir.field@fieldtrack.demo` | `+919800000015` | Mobile API only (absent today, half-day leave request, device pending) |

---

## Overdue Tasks & Scheduled Reports Execution

- **Background Server Job (`startPhase2Scheduler` in `server/routes/readyReportsForms.ts`)**: Runs every 60 seconds inside the Express process (`unref`'d so CLI/tests exit cleanly). It executes any active `ReportSubscription` whose `nextRunAt <= now` and runs `checkAndNotifyOverdueTasks()` across companies.
- **On-Read Overdue Guard**: `GET /api/tasks` and `GET /api/mobile/tasks` also invoke `checkAndNotifyOverdueTasks(companyId, timezone)`. Each overdue open task notifies its assignee and reporting manager **at most once per calendar day** (tracked via `task.overdueNotifiedDate`).

---

## Complete REST API Reference

All protected routes require `Authorization: Bearer <JWT>`. Every query is strictly scoped to `companyId` decoded from the verified JWT — client-supplied `companyId` values are ignored. Managers see only their reporting subtree; employees receive `403` on all admin endpoints.

### Phase 1 — Auth, Company, Users, Tracking & Attendance Reports
- `POST /api/auth/register-company`, `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/change-password`
- `GET / PUT /api/company`, `GET / POST / PUT / DELETE /api/branches`, `GET / POST / PUT / DELETE /api/departments`, `GET /api/roles`, `GET /api/audit-logs`
- `GET / POST /api/users`, `GET / PUT / DELETE /api/users/:id`, `POST /api/users/bulk-config`, `GET /api/users/org-tree`, `POST /api/users/:id/device-pin`, `POST /api/users/:id/approve-device`
- `GET /api/dashboard?date=YYYY-MM-DD` (includes Phase 1 metrics + `phase2` Tasks / Leave Pending / Reimbursement Pending cards)
- `GET /api/tracking`, `GET /api/tracking/:userId/day?date=YYYY-MM-DD`, `POST /api/visits/:id/approve`, `POST /api/visits/:id/reject`
- `GET /api/reports/attendance?month=&year=`, `GET /api/reports/attendance/export.csv?month=&year=`
- `GET /api/notifications`, `POST /api/notifications/:id/read`, `POST /api/notifications/read-all`

### Phase 2 — Admin APIs
- **Tasks**: `GET /api/tasks`, `POST /api/tasks` (supports single `assignedTo` or bulk `assignedUserIds[]`), `GET / PUT /api/tasks/:id`, `POST /api/tasks/:id/cancel`
- **Customers**: `GET /api/customers` (with 7d/30d coverage stats), `POST / PUT / DELETE /api/customers/:id`, `GET /api/customers/:id/history`, `POST /api/customers/import-csv` (row-level error report), `GET /api/customers/export.csv`
- **Locations**: `GET / POST /api/locations`, `PUT / DELETE /api/locations/:id` (usable in task targets and User `config.attendanceLocationId`)
- **Leave & Permission**: `GET / POST / PUT / DELETE /api/leave/types`, `GET / PUT /api/leave/balances`, `GET /api/leave/requests`, `POST /api/leave/requests/:id/approve` (blocks if insufficient balance; auto-updates `AttendanceDay` to `leave` or `half-day`), `POST /api/leave/requests/:id/reject`
- **Reimbursement & KM Claims**: `GET / PUT /api/reimbursement/settings`, `GET /api/reimbursement/claims` (with monthly per-employee totals & >20% variance flags), `GET /api/reimbursement/claims/export.csv`, `POST /api/reimbursement/claims/:id/approve`, `POST /api/reimbursement/claims/:id/reject`, `POST /api/reimbursement/claims/:id/mark-paid`
- **Scheduled Ready-Made Reports**: `GET /api/reports/templates` (8 templates), `GET /api/reports/ready/:templateId/preview`, `GET /api/reports/ready/:templateId/export.csv`, `GET / POST / DELETE /api/reports/subscriptions`, `POST /api/reports/subscriptions/:id/run`, `GET /api/reports/generated`
- **Form Builder**: `GET / POST / PUT / DELETE /api/forms`, `GET /api/forms/:id/submissions`, `GET /api/forms/:id/submissions/export.csv`

---

## Mobile API Reference & `curl` Examples

### Phase 1 Mobile Flow (Login, Device Pin, Attendance, Batch GPS, Visits)
```bash
# Login
curl -s -X POST http://localhost:3000/api/mobile/login \
  -H "Content-Type: application/json" \
  -d '{"phone":"+919800000015","password":"FieldTrack@2026"}'

# Attendance IN
curl -s -X POST http://localhost:3000/api/mobile/attendance/in \
  -H "Authorization: Bearer $MOBILE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"planNote":"Whitefield SLA checks","location":{"lat":12.9698,"lng":77.7500},"batteryLevel":95}'

# Visit Check-In linked to Customer (auto-checks customer geofence & flags if outside)
curl -s -X POST http://localhost:3000/api/mobile/visits/checkin \
  -H "Authorization: Bearer $MOBILE_TOKEN" \
  -F "customerId=$CUSTOMER_ID" \
  -F "eventType=visit" \
  -F "notes=Quarterly stock check" \
  -F 'location={"lat":12.9784,"lng":77.6408}'
```

### Phase 2 Mobile APIs (Tasks, Customers, Leave, Reimbursement, Forms)
```bash
# 1. Tasks: List mine, start, complete (with photo + spawns next repeat occurrence)
curl -s "http://localhost:3000/api/mobile/tasks?status=pending" \
  -H "Authorization: Bearer $MOBILE_TOKEN"

curl -s -X POST "http://localhost:3000/api/mobile/tasks/$TASK_ID/start" \
  -H "Authorization: Bearer $MOBILE_TOKEN"

curl -s -X POST "http://localhost:3000/api/mobile/tasks/$TASK_ID/complete" \
  -H "Authorization: Bearer $MOBILE_TOKEN" \
  -F "note=Completed on site" \
  -F "photo=@./site-photo.png" \
  -F 'location={"lat":12.9784,"lng":77.6408}'

# 2. Customers: List, add, and inspect visit history
curl -s "http://localhost:3000/api/mobile/customers?mine=true" \
  -H "Authorization: Bearer $MOBILE_TOKEN"

curl -s "http://localhost:3000/api/mobile/customers/$CUSTOMER_ID/history" \
  -H "Authorization: Bearer $MOBILE_TOKEN"

# 3. Leave & Permission: Check balances, apply (enforces balance), list mine, cancel
curl -s "http://localhost:3000/api/mobile/leave/balance" \
  -H "Authorization: Bearer $MOBILE_TOKEN"

curl -s -X POST "http://localhost:3000/api/mobile/leave/apply" \
  -H "Authorization: Bearer $MOBILE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"leaveTypeId":"'"$LEAVE_TYPE_ID"'","kind":"leave","fromDate":"2026-12-20","toDate":"2026-12-20","halfDay":"none","reason":"Personal appointment"}'

curl -s "http://localhost:3000/api/mobile/leave/mine" \
  -H "Authorization: Bearer $MOBILE_TOKEN"

# 4. Reimbursement & KM Claims: Fetch rates, submit KM claim (server computes amount + >20% variance flag)
curl -s "http://localhost:3000/api/mobile/reimbursement/rates" \
  -H "Authorization: Bearer $MOBILE_TOKEN"

curl -s -X POST "http://localhost:3000/api/mobile/reimbursement" \
  -H "Authorization: Bearer $MOBILE_TOKEN" \
  -F "type=travel" \
  -F "vehicleType=bike" \
  -F "date=2026-12-13" \
  -F "distanceKm=18.5" \
  -F "fromPlace=Central Hub" \
  -F "toPlace=Indiranagar" \
  -F "receipt=@./receipt.png"

# 5. Forms: List active templates and submit answers (supports multipart photos + PNG signature)
curl -s "http://localhost:3000/api/mobile/forms" \
  -H "Authorization: Bearer $MOBILE_TOKEN"

curl -s -X POST "http://localhost:3000/api/mobile/forms/$FORM_ID/submit" \
  -H "Authorization: Bearer $MOBILE_TOKEN" \
  -F 'answers={"customer_rating":5,"visit_outcome":"Order Confirmed","remarks":"Great visit"}' \
  -F "site_photo=@./site-photo.png" \
  -F "customer_signature=@./signature.png"
```


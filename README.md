# FieldTrack — Phase 1 Field Force Management Platform

FieldTrack is a multi-tenant field force management platform consisting of a complete Node.js + Express REST API (Admin + Mobile APIs) and a Liquid Glass React Admin Panel with live route mapping, geofenced attendance, visit photo proof, reporting hierarchy, and monthly CSV attendance reports.

---

## Architecture & Repository Layout

- `/server.ts` — Full-stack Express server mounting security middleware (`helmet`, scoped CORS, `express-rate-limit`), `/api/*` routers, `/uploads/*` path-confined photo delivery, and Vite SPA serving on port `3000`.
- `/server/models/mongooseModels.ts` — Complete Mongoose schemas and compound indexes (`Company`, `Branch`, `Department`, `User`, `AttendanceDay`, `LocationPoint`, `Visit`, `Notification`, `AuditLog`).
- `/server/db/store.ts` — Dual-mode storage layer: connects to MongoDB via Mongoose whenever `MONGODB_URI` is set, and falls back seamlessly to a local persistent JSON disk store (`./data/fieldtrack-db.json`) when running without a local `mongod` daemon.
- `/server/utils/geo.ts` — Pure server-side Haversine distance, geofence radius checks, GPS gap detection (`> 15 min`), stationary waiting cluster detection (`> 10 min` outside visits), and mock-location filtering.
- `/server/utils/permissions.ts` — RBAC permission matrix (`super_admin`, `admin`, `manager`, `employee`) and cycle-safe reporting subtree isolation.
- `/server/routes/` — `authCompany.ts`, `users.ts`, `mobile.ts`, `adminData.ts`.
- `/server/seed.ts` — Deterministic demo company seed script.
- `/src/` — React + Vite + Tailwind CSS v4 Admin Panel with Dark/Light Liquid Glass theme and Google Maps Platform (`@vis.gl/react-google-maps`).

---

## Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Configure environment (copy .env.example to .env)
cp .env.example .env

# 3. Seed demo company, branches, departments, staff, and 10 days of routes
npm run seed

# 4. Run full-stack server + admin panel on http://localhost:3000
npm run dev

# 5. Run unit tests (geo math + RBAC permissions)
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
| `UPLOAD_DIR` | Local disk directory for uploaded visit photo proofs (default `uploads`). |
| `MAX_UPLOAD_MB` | Maximum photo upload size in MB (default `5`). |
| `VITE_GOOGLE_MAPS_API_KEY` | Browser API key for Google Maps Platform (`@vis.gl/react-google-maps`). |

---

## Demo Login Credentials (Seeded: Apex Field Ops)

Password for all seeded accounts: **`FieldTrack@2026`**  
Default mobile Device PIN for seeded employees: **`1234`**

| Role | Name | Email | Phone (Mobile Login) | Scope |
| --- | --- | --- | --- | --- |
| Super Admin | Aarav Sharma | `admin@fieldtrack.demo` | `+919800000001` | Full company |
| Manager | Priya Menon | `priya.manager@fieldtrack.demo` | `+919800000002` | Sales subtree (Arjun, Meera, Sneha) |
| Manager | Vikram Rao | `vikram.manager@fieldtrack.demo` | `+919800000003` | Service subtree (Rohan, Kabir) |
| Employee | Arjun Nair | `arjun.field@fieldtrack.demo` | `+919800000011` | Mobile API only (route with GPS gap + waiting + 2 visits) |
| Employee | Meera Iyer | `meera.field@fieldtrack.demo` | `+919800000012` | Mobile API only (ongoing visit + mock GPS alert) |
| Employee | Sneha Kulkarni | `sneha.field@fieldtrack.demo` | `+919800000013` | Mobile API only (pending device change request) |
| Employee | Rohan Verma | `rohan.field@fieldtrack.demo` | `+919800000014` | Mobile API only (Whitefield service route) |
| Employee | Kabir Deshmukh | `kabir.field@fieldtrack.demo` | `+919800000015` | Mobile API only (absent today, device pending) |

---

## Complete REST API Reference

All protected routes require `Authorization: Bearer <JWT>`. Every query is strictly scoped to `companyId` decoded from the verified JWT — client-supplied `companyId` values are ignored.

### Auth & Company Setup
- `POST /api/auth/register-company` — Create company + first Super Admin
- `POST /api/auth/login` — Admin/Manager login (rate-limited)
- `GET /api/auth/me` — Current user, company, permissions, unread count
- `POST /api/auth/change-password` — Change current user password
- `GET /api/company`, `PUT /api/company` — Company profile, timezone, feature switches, default user settings
- `GET / POST /api/branches`, `PUT / DELETE /api/branches/:id` — Branches & geofences CRUD
- `GET / POST /api/departments`, `PUT / DELETE /api/departments/:id` — Departments CRUD
- `GET /api/roles` — Role list and permission matrix
- `GET /api/audit-logs` — Immutable admin audit trail

### Users & Org Tree
- `GET /api/users` — Search & filter (`search`, `status`, `role`, `manager`, `branch`, `department`, `deviceSetupStatus`, `page`, `limit`)
- `POST /api/users` — Create user with attendance/tracking config + auto-generated hashed Device PIN
- `GET / PUT / DELETE /api/users/:id` — View, update, or soft-deactivate (preserves history)
- `POST /api/users/bulk-config` — Apply config to `userIds` or filter (`branchId`/`departmentId`/`managerId`)
- `GET /api/users/org-tree` — Hierarchical reporting tree with direct/total report counts
- `POST /api/users/:id/device-pin` — Generate/reset 4–6 digit device binding PIN
- `POST /api/users/:id/approve-device` — Approve a pending device change request

### Admin Data, Tracking & Reports
- `GET /api/dashboard?date=YYYY-MM-DD` — Attendance counts, punctuality, visits, total km, 10-day trend, recent activity
- `GET /api/tracking?date=&status=&managerId=&branchId=&departmentId=&search=` — Live/daily employee tracking list
- `GET /api/tracking/:userId/day?date=YYYY-MM-DD` — Route points, solid vs. dashed gap segments, visits, chronological timeline, server totals
- `GET /api/reports/attendance?month=&year=` — Monthly attendance matrix (`P`, `A`, `L`, `H`, `WO`, `HO` + late/early totals)
- `GET /api/reports/attendance/export.csv?month=&year=` — Same matrix exported as CSV
- `GET /api/notifications`, `POST /api/notifications/:id/read`, `POST /api/notifications/read-all`
- `POST /api/visits/:id/approve`, `POST /api/visits/:id/reject`

---

## Mobile API Reference & `curl` Examples

### 1. Mobile Login
```bash
curl -s -X POST http://localhost:3000/api/mobile/login \
  -H "Content-Type: application/json" \
  -d '{"phone":"+919800000015","password":"FieldTrack@2026"}'
```

### 2. Device Binding (Rejects Unauthorized Device Takeover)
```bash
curl -s -X POST http://localhost:3000/api/mobile/device/register \
  -H "Authorization: Bearer $MOBILE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"deviceId":"ANDROID-KABIR-01","devicePin":"1234"}'
```

### 3. Attendance IN (Enforces Geofence Radius When `location-restricted`)
```bash
curl -s -X POST http://localhost:3000/api/mobile/attendance/in \
  -H "Authorization: Bearer $MOBILE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"planNote":"Whitefield SLA checks","location":{"lat":12.9698,"lng":77.7500},"batteryLevel":95}'
```

### 4. Batch GPS Location Upload (Idempotent via `clientPointId` + Mock Flagging)
```bash
curl -s -X POST http://localhost:3000/api/mobile/locations/batch \
  -H "Authorization: Bearer $MOBILE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "points": [
      {"clientPointId":"pt-1","timestamp":"2026-12-13T04:00:00.000Z","latitude":12.9710,"longitude":77.7450,"speedKmh":22,"batteryLevel":92,"isMock":false,"source":"gps"},
      {"clientPointId":"pt-2","timestamp":"2026-12-13T04:05:00.000Z","latitude":12.9760,"longitude":77.7380,"speedKmh":26,"batteryLevel":90,"isMock":false,"source":"gps"}
    ]
  }'
```

### 5. Visit Check-In & Check-Out with Photo Upload
```bash
curl -s -X POST http://localhost:3000/api/mobile/visits/checkin \
  -H "Authorization: Bearer $MOBILE_TOKEN" \
  -F "customerName=Summit Industrial Park" \
  -F "eventType=service" \
  -F "peopleMetCount=2" \
  -F "notes=Started inverter inspection" \
  -F 'location={"lat":12.9760,"lng":77.7380,"address":"Whitefield Main Rd"}'

curl -s -X POST http://localhost:3000/api/mobile/visits/$VISIT_ID/checkout \
  -H "Authorization: Bearer $MOBILE_TOKEN" \
  -F "notes=Inspection complete; signed checklist" \
  -F "photo=@./site-photo.png" \
  -F 'location={"lat":12.9760,"lng":77.7380}'
```

### 6. Attendance OUT & Today Summary / Config
```bash
curl -s -X POST http://localhost:3000/api/mobile/attendance/out \
  -H "Authorization: Bearer $MOBILE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"endNote":"All tasks complete","location":{"lat":12.9698,"lng":77.7500},"batteryLevel":68}'

curl -s http://localhost:3000/api/mobile/me/today -H "Authorization: Bearer $MOBILE_TOKEN"
curl -s http://localhost:3000/api/mobile/config -H "Authorization: Bearer $MOBILE_TOKEN"
```

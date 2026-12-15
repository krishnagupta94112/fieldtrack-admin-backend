# FieldTrack — Complete Backend API Contract (`MOBILE_API_CONTRACT.md`)

> **Source of Truth**: Extracted directly from the actual backend source code in `server.ts`, `server/middleware/auth.ts`, `server/services/storage.ts`, `server/services/phase2Helpers.ts`, `server/types.ts`, `server/utils/permissions.ts`, `server/utils/geo.ts`, `server/utils/phase2.ts`, `server/seed.ts`, and all 8 route modules in `server/routes/*.ts`.  
> Where `README.md` and code disagree, **the actual code wins** — every disagreement and quirk is explicitly cataloged in [Section 11: README vs. Code Disagreements & Code Quirks](#11-readme-vs-code-disagreements--code-quirks).

---

## Endpoint Count Summary (Exact Code Count: **115 Endpoints**)

| # | Group | Source File(s) | Route Count |
| --- | --- | --- | ---: |
| 1 | [Auth & Company](#2-auth--company-17-endpoints) | `server/routes/authCompany.ts` | **17** |
| 2 | [Users & Org](#3-users--org-9-endpoints) | `server/routes/users.ts` | **9** |
| 3 | [Notifications](#4-notifications-3-endpoints) | `server/routes/adminData.ts` | **3** |
| 4 | [Admin Data, Tracking, Visits & Attendance Reports](#5-admin-data-tracking-visits--attendance-reports-7-endpoints) | `server/routes/adminData.ts` | **7** |
| 5 | [Admin Phase 2 — Tasks, Customers, Locations, Leave, Reimbursement, Ready Reports, Forms](#6-admin-phase-2-endpoints-47-endpoints) | `tasksCustomersLocations.ts` (17), `leaveReimbursement.ts` (16), `readyReportsForms.ts` (14) | **47** |
| 6 | [Mobile Phase 1](#7-mobile-phase-1-9-endpoints) | `server/routes/mobile.ts` | **9** |
| 7 | [Mobile Phase 2 (Tasks, Customers, Locations, Leave, Reimbursement, Forms)](#8-mobile-phase-2-19-endpoints) | `server/routes/mobilePhase2.ts` | **19** |
| 8 | [Manager Endpoints (Cross-Reference)](#9-manager-endpoints-cross-reference--subtree-scoping) | *(Uses existing Admin/Tracking/Approval routes with Manager JWT)* | *(0 separate)* |
| 9 | [File / Photo Serving, Health & Real-Time Events (SSE)](#10-file--photo-serving-system-health--real-time-events-4-endpoints) | `server.ts`, `server/routes/events.ts` | **4** |
| | **TOTAL** | | **115** |

---

## 1. Cross-Cutting Contracts

### 1.1 Base URL, Server Startup & Dev Connectivity
- **Default Port**: `PORT=3000` (binds on `0.0.0.0:3000` in `server.ts:149`).
- **Start Commands**:
  - Development (Express + Vite SPA + Phase 2 Scheduler): `npm run dev` (`tsx server.ts`) — automatically runs `seedDatabase({ force: false })` on startup if no companies exist.
  - Force-reseed demo data: `npm run seed` (`tsx server/seed.ts`).
  - Production build & start: `npm run build` then `NODE_ENV=production npm start` (`node server.ts`).
- **Storage Mode**: Dual-mode (`server/db/store.ts`). Uses MongoDB/Mongoose if `MONGODB_URI` is set; otherwise persists to `./data/fieldtrack-db.json`. Inspect active mode via `GET /api/health`.
- **Android Base URLs**:
  - **Android Emulator (AVD) -> Host Machine**: `http://10.0.2.2:3000`
  - **Physical Android Phone on same Wi-Fi LAN**: `http://<YOUR_LAPTOP_LAN_IP>:3000` (e.g. `http://192.168.1.42:3000`; server listens on `0.0.0.0`, so LAN access works as long as laptop firewall allows TCP 3000)
  - **Production / Hosted HTTPS**: `https://<your-deployed-domain>` (e.g., AI Studio Cloud Run preview URL if reachable with valid TLS)
  - **Android Cleartext Note**: For `http://10.0.2.2:3000` and LAN `http://192.168.x.x:3000` in debug builds, configure Android `network_security_config.xml` (debug flavor only) to permit cleartext HTTP to dev hosts; enforce HTTPS-only in release builds.
  - **CORS Note**: Native Android HTTP clients (OkHttp/Retrofit) do not send a browser `Origin` header; `server.ts:53` explicitly allows requests with no `Origin` header.

### 1.2 Authentication, JWT Lifecycle, Session Cookie & Company Scoping
- **Auth Header Format (Android / API clients)**:
  ```http
  Authorization: Bearer <JWT>
  ```
- **HttpOnly Session Cookie (Web Admin Portal)**:
  - `POST /api/auth/login` and `POST /api/auth/register-company` also set an HttpOnly cookie named `ft_session` (`HttpOnly; Path=/; Max-Age=<tokenTTL>`; `SameSite=None; Secure; Partitioned` on HTTPS, `SameSite=Lax` on local HTTP) so browser refreshes persist sessions without storing JWTs in `localStorage`.
  - Cookie-authenticated state-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`) require either `X-Requested-With: FieldTrack` or a same-host `Origin` header (CSRF guard). Bearer-token requests (Android) are unaffected.
  - `POST /api/auth/logout` clears the `ft_session` cookie.
- **JWT Claims** (`server/middleware/auth.ts:25-40`):
  ```json
  {
    "userId": "675c1a2b3c4d5e6f7a8b9c01",
    "companyId": "675c1a2b3c4d5e6f7a8b9c00",
    "role": "employee",
    "iat": 1765600000,
    "exp": 1765686400
  }
  ```
- **Token Expiry**: `JWT_EXPIRES_IN` env var, default **`24h`**.
- **No Refresh Token Endpoint**: There is **no** `/api/auth/refresh` or `/api/mobile/refresh` endpoint. When any protected call returns `401` (with `code: "SESSION_EXPIRED"` on expired/invalid tokens), the client must clear its session and prompt re-authentication.
- **Server-Side DB Verification on Every Request (`requireAuth`)**:
  - Accepts `Authorization: Bearer <JWT>` OR the `ft_session` HttpOnly cookie.
  - Verifies signature & expiry using `JWT_SECRET` (falls back to an ephemeral random secret in dev if unset — meaning server restarts invalidate dev tokens unless `JWT_SECRET` is configured).
  - Reloads `user` from DB by `payload.userId` and verifies `user.companyId === payload.companyId` and `user.status === 'active'`.
  - Sets `req.auth = { userId: user._id, companyId: user.companyId, role: user.role }` strictly from the DB record.
- **Multi-Tenant Company Scoping**: Every query is scoped to `req.auth.companyId`. Client-supplied `companyId` fields are ignored everywhere.
- **Input Sanitization (`sanitizeRequestInputs`)**: Recursively strips any object keys in `req.body` starting with `$` or containing `.` to prevent NoSQL operator injection.
- **Role Hierarchy & Access**:
  - `super_admin` — Full company scope; all permissions.
  - `admin` — Full company scope; identical permission matrix to `super_admin`.
  - `manager` — Subtree-scoped (`reportingTo` graph including self + all direct/indirect reports, cycle-safe). Can access admin/tracking/approval routes and also log into `POST /api/mobile/login`.
  - `employee` — Self-only scope. Blocked (`403`) on `POST /api/auth/login` and on all routes behind `requireAdminPanelAccess`. Allowed on `/api/mobile/*`, `/api/notifications/*`, `/api/auth/me`, and `/api/auth/change-password`.

### 1.3 Common Error Shapes & Global Error Handling
Every error response is JSON with an `error` string (plus optional `details`, `code`, or domain fields):
- **Validation Error (`400`)**:
  ```json
  {
    "error": "Invalid <resource> payload",
    "details": {
      "formErrors": [],
      "fieldErrors": { "fieldName": ["Expected string, received undefined"] }
    }
  }
  ```
- **Auth Errors (`401`)**:
  - Missing header: `{"error": "Authentication required. Provide Bearer token."}`
  - Invalid/expired JWT: `{"error": "Invalid or expired authentication token."}`
  - User deleted/mismatched company: `{"error": "Session is no longer valid."}`
- **Forbidden Errors (`403`)**:
  - Inactive/suspended account: `{"error": "Account is suspended. Contact your administrator."}`
  - Employee hitting admin route: `{"error": "Employee accounts cannot access admin endpoints. Use the mobile API."}`
  - Missing RBAC permission: `{"error": "Insufficient permissions: role \"manager\" cannot delete tasks."}`
- **Multer / Global API Error Handler (`server.ts`)**:
  - File exceeds limit (**`413 Payload Too Large`**): `{"error": "Uploaded file exceeds maximum allowed size (5MB).", "code": "FILE_TOO_LARGE", "maxSizeBytes": 5242880}`
  - Too many files (`400`): `{"error": "Too many files uploaded in a single request.", "code": "TOO_MANY_FILES"}`
  - Disallowed MIME (`400`): `{"error": "Only JPEG, PNG, and WebP images are permitted (max 5MB).", "code": "UNSUPPORTED_FILE_TYPE"}` (or attachment/form variant)
  - Unhandled exception (`500`): `{"error": "Internal server error."}`
- **Unknown `/api/*` Route (`404`)**: `{"error": "API endpoint not found."}`

### 1.4 Rate Limits
Applied via `express-rate-limit` (`standardHeaders: true`, `legacyHeaders: false`):
- `POST /api/auth/register-company` & `POST /api/auth/login`: **60 requests per 15 minutes** per IP -> `429 {"error": "Too many authentication attempts. Please try again later."}`
- `POST /api/mobile/login`: **60 requests per 15 minutes** per IP -> `429 {"error": "Too many mobile login attempts. Please try again later."}`
- All other endpoints: no rate-limit middleware configured.

### 1.5 Date, Time & Timezone Conventions
- **Timestamps**: All client-supplied timestamps (`attendance/in`, `attendance/out`, `visits/checkin`, `visits/:id/checkout`, `locations/batch`) accept **both** ISO-8601 strings **with timezone offset** (e.g., `"2026-12-15T15:31:00+05:30"`) **and** UTC `"Z"` strings (e.g., `"2026-12-15T10:01:00.000Z"`), validated with `z.string().datetime({ offset: true })` (`server/utils/mobileValidation.ts`) and normalized to canonical UTC ISO strings before storage. Validation rejections are logged server-side with `endpoint`, `userId`, and `fieldErrors` (never secrets/tokens) and returned in `400` responses under `details.fieldErrors`.
- **Calendar Dates**: `YYYY-MM-DD` evaluated in the company's IANA timezone (`company.timezone`, default `"Asia/Kolkata"`).
- **Shift / Schedule / Due Times**: 24-hour `HH:mm` strings (regex `/^\d{2}:\d{2}$/`), e.g., `"09:00"`, `"18:00"`.
- **Work Days**: Array of integers `0..6` where `0 = Sunday`, `1 = Monday`, ..., `6 = Saturday` (default `[1, 2, 3, 4, 5, 6]`).
- **Client-Accepted vs. Server-Computed Fields**:
  - Client may send optional ISO `time` (with offset or `Z`) on attendance IN/OUT and visit check-in/check-out (defaults to `new Date().toISOString()` on server).
  - Server **always computes**: `date` (from timestamp in company timezone), `lateByMinutes`, `earlyByMinutes`, `totalWorkMinutes`, `totalDistanceKm` (Haversine over non-mock points, ignoring jitter `< 8m` when `speedKmh < 1`, never interpolating across gaps `> 15 min`), `locationGapMinutes`, `waitingMinutes` (stationary `> 10 min` within `65m` outside visits), `mockLocationCount`, visit `durationMinutes` (min `1`), visit `distanceFromPreviousKm`, `geofenceFlagged`, `geofenceDistanceMeters`, leave `daysCount`, and travel KM reimbursement `amount` (`round(distanceKm * ratePerKm, 2)`) + `exceedsTrackedFlag` (`claimedKm > trackedKm * 1.2`).

### 1.6 Location Batch Contract (`POST /api/mobile/locations/batch`)
- **Max Batch Size**: `1..500` points per request.
- **Idempotency**: Keyed by `(userId, clientPointId)` within the company. Duplicate `clientPointId` values (either already stored in DB or repeated inside the same batch) are skipped and counted in `duplicates`.
- **Important Caveat — Missing `AttendanceDay`**: If a point's `timestamp` maps to a company-timezone `YYYY-MM-DD` date that does **not** have an existing `AttendanceDay` record for that employee (e.g. before clocking IN), the server **silently skips** that point (`mobile.ts:840-842`) — it is NOT inserted, NOT counted in `accepted`, NOT counted in `duplicates`, and NOT reported as an error. Android must ensure Attendance IN is synced before flushing location points for that date.
- **Telemetry Constants (`server/utils/geo.ts`)**:
  - `LOCATION_GAP_THRESHOLD_MINUTES = 15` (gaps `> 15` min split segments into dashed `'gap'` segments; distance is NOT extrapolated across gaps)
  - `WAITING_CLUSTER_THRESHOLD_MINUTES = 10`
  - `WAITING_RADIUS_METERS = 65` (clusters outside visit time windows ±60s)
  - GPS jitter filter: segments `< 0.008 km` (8m) with `speedKmh < 1` contribute `0` km.
  - Mock points (`isMock: true`): stored in `locationPoints`, excluded from `totalDistanceKm` and `segments`, counted in `mockLocationCount`, and trigger a `mock-location` notification.

### 1.7 Photo & File Uploads
- **Request Body Size Limit (JSON/urlencoded)**: `2mb` (`server.ts`).
- **Multipart File Size Limit**: `MAX_UPLOAD_MB` env var (default **`5MB`** per file). Uploads exceeding the limit return HTTP **`413 Payload Too Large`** with `{"error": "...", "code": "FILE_TOO_LARGE", "maxSizeBytes": 5242880}`.
- **Storage Policy**: Files are stored on disk under `uploads/` (`LocalDiskStorageProvider`); only the relative URL path (`/uploads/<filename>`) is persisted in MongoDB / JSON store (binaries are never stored in the database).
- **Allowed MIME Types**:
  - `photoUploadMiddleware` (visit check-in, visit check-out, task complete — max **1** file, field name **`photo`**): `image/jpeg`, `image/jpg`, `image/png`, `image/webp`.
  - `attachmentUploadMiddleware` (leave apply field **`attachment`**, reimbursement submit field **`receipt`** — max **1** file): `image/jpeg`, `image/jpg`, `image/png`, `image/webp`, `application/pdf`.
  - `formFilesUploadMiddleware` (form submit `.any()` — max **8** files, field name = **`<field.id>`**): `image/jpeg`, `image/jpg`, `image/png`, `image/webp`, `application/pdf`.
  - Form submissions also accept base64 data URLs (`data:image/(png|jpeg|jpg|webp);base64,...`, decoded and saved to `uploads/`, max `MAX_UPLOAD_MB` — returns `413 FILE_TOO_LARGE` if exceeded) inside `answers[field.id]` for `photo` and `signature` fields.
- **Returned File URL Format**: Relative path `/uploads/<prefix>-<timestampMs>-<randomHex>.<ext>` (e.g., `/uploads/visit-1765601234567-a1b2c3d4e5f67890.jpg`). Prepend the server base URL to load images.
- **File Serving Auth**: `GET /uploads/:filename` requires **NO authentication** (public static delivery with path-traversal confinement).

### 1.8 Pagination Format
- **ONLY `GET /api/users` is paginated**:
  - Query params: `page` (default `1`, min `1`), `limit` (default `25`, min `1`, max `100`).
  - Response envelope: `{ "data": [...], "pagination": { "page": 1, "limit": 25, "total": 8, "totalPages": 1 } }`.
- `GET /api/audit-logs` caps output to the **100 most recent** logs (`.slice(0, 100)`), with no pagination params.
- **All other list endpoints** return the full array in `{ "data": [...] }` with no pagination.

### 1.9 Demo Seed Accounts (`DEMO ONLY`)
Seeded by `server/seed.ts` for company **Apex Field Ops** (`timezone: "Asia/Kolkata"`).  
**Password for ALL accounts**: `FieldTrack@2026` | **Device PIN for ALL accounts**: `1234`

| Role | Name | Code | Email | Phone | Manager | Device ID | `deviceSetupStatus` | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `super_admin` | Aarav Sharma | `FT-001` | `admin@fieldtrack.demo` | `+919800000001` | `null` | `DEV-HQ-001` | `active` | Full company access |
| `manager` | Priya Menon | `FT-002` | `priya.manager@fieldtrack.demo` | `+919800000002` | Aarav | `DEV-MGR-002` | `active` | Sales subtree (Arjun, Meera, Sneha); non-restricted attendance |
| `manager` | Vikram Rao | `FT-003` | `vikram.manager@fieldtrack.demo` | `+919800000003` | Aarav | `DEV-MGR-003` | `active` | Service subtree (Rohan, Kabir); Whitefield geofence (250m) |
| `employee` | Arjun Nair | `FT-101` | `arjun.field@fieldtrack.demo` | `+919800000011` | Priya | `AND-ARJUN-01` | `active` | Full route, GPS gap, waiting cluster, 2 visits, tasks, leave |
| `employee` | Meera Iyer | `FT-102` | `meera.field@fieldtrack.demo` | `+919800000012` | Priya | `AND-MEERA-02` | `active` | Ongoing visit, mock GPS alert, flagged KM claim |
| `employee` | Sneha Kulkarni | `FT-103` | `sneha.field@fieldtrack.demo` | `+919800000013` | Priya | `AND-SNEHA-03` (`pendingDeviceId: "AND-SNEHA-NEW-99"`) | `reset-requested` | Overdue task, pending device change approval |
| `employee` | Rohan Verma | `FT-104` | `rohan.field@fieldtrack.demo` | `+919800000014` | Vikram | `AND-ROHAN-04` | `active` | Whitefield route, approved KM claim |
| `employee` | Kabir Deshmukh | `FT-105` | `kabir.field@fieldtrack.demo` | `+919800000015` | Vikram | `null` | `pending` | Absent today — ideal for testing first-time PIN bind + Attendance IN |

**Seeded Branch Geofences**:
- **Bengaluru Central Hub**: `lat: 12.9716, lng: 77.5946, radiusMeters: 300`
- **Whitefield Service Depot**: `lat: 12.9698, lng: 77.7500, radiusMeters: 250`

### 1.10 Standard Sanitized User Object (`SanitizedUser`)
Returned by login, `/auth/me`, and user endpoints (`passwordHash` and `devicePinHash` are always stripped; `hasDevicePin` boolean is added):
```json
{
  "_id": "675c1a2b3c4d5e6f7a8b9c11",
  "companyId": "675c1a2b3c4d5e6f7a8b9c00",
  "name": "Arjun Nair",
  "email": "arjun.field@fieldtrack.demo",
  "phone": "+919800000011",
  "role": "employee",
  "reportingTo": "675c1a2b3c4d5e6f7a8b9c02",
  "branchId": "675c1a2b3c4d5e6f7a8b9b01",
  "departmentId": "675c1a2b3c4d5e6f7a8b9d01",
  "employeeCode": "FT-101",
  "jobTitle": "Senior Field Executive",
  "joiningDate": "2024-08-01",
  "employmentType": "field-agent",
  "status": "active",
  "deviceId": "AND-ARJUN-01",
  "pendingDeviceId": null,
  "deviceSetupStatus": "active",
  "hasDevicePin": true,
  "config": {
    "attendanceMethod": "location-restricted",
    "attendanceLocation": { "lat": 12.9716, "lng": 77.5946, "radiusMeters": 300 },
    "attendanceLocationId": null,
    "workStartTime": "09:00",
    "workEndTime": "18:00",
    "workDays": [1, 2, 3, 4, 5, 6],
    "trackingEnabled": true,
    "trackingStartTime": "09:00",
    "trackingEndTime": "18:30",
    "trackingMode": "interval",
    "trackingIntervalSeconds": 60,
    "offlineTrackingAllowed": true
  },
  "createdAt": "2026-12-13T03:00:00.000Z",
  "updatedAt": "2026-12-13T03:00:00.000Z"
}
```
Nullable fields: `reportingTo`, `branchId`, `departmentId`, `deviceId`, `pendingDeviceId`, `config.attendanceLocation`, `config.attendanceLocationId` (optional/nullable).

---

## 2. Auth & Company (17 Endpoints)

Source: `server/routes/authCompany.ts` (mounted at `/api`).

### 2.1 `POST /api/auth/register-company`
- **Who can call**: `public` (no auth header). Rate-limited (`60 req / 15 min`).
- **Query parameters**: None.
- **Request body** (`application/json`):
  - `companyName`: `string` (required, trimmed, min 2, max 120)
  - `timezone`: `string` (optional, trimmed, min 3, max 60, default `"Asia/Kolkata"`)
  - `adminName`: `string` (required, trimmed, min 2, max 100)
  - `email`: `string` (required, trimmed, valid email; lowercased on save)
  - `phone`: `string` (required, trimmed, min 7, max 20)
  - `password`: `string` (required, min 8, max 128)
- **Success response (`201 Created`)**:
  ```json
  {
    "token": "<jwt>",
    "user": { "...SanitizedUser (role: super_admin, employeeCode: FT-001, deviceSetupStatus: active)..." },
    "company": {
      "_id": "675c1a2b3c4d5e6f7a8b9c00",
      "name": "Acme Field Services",
      "logo": "",
      "timezone": "Asia/Kolkata",
      "featureSwitches": {
        "tracking": true,
        "visits": true,
        "photoProof": true,
        "tasks": true,
        "employeeCanCreateTasks": true,
        "employeeCanAddCustomers": true
      },
      "customTaskTypes": ["visit", "meeting", "delivery", "service", "other"],
      "defaultUserSettings": {
        "attendanceMethod": "location-restricted",
        "attendanceLocation": null,
        "workStartTime": "09:00",
        "workEndTime": "18:00",
        "workDays": [1, 2, 3, 4, 5, 6],
        "trackingEnabled": true,
        "trackingStartTime": "09:00",
        "trackingEndTime": "18:30",
        "trackingMode": "interval",
        "trackingIntervalSeconds": 60,
        "offlineTrackingAllowed": true
      },
      "createdAt": "2026-12-13T08:00:00.000Z",
      "updatedAt": "2026-12-13T08:00:00.000Z"
    },
    "permissions": { "dashboard": ["view"], "users": ["view", "create", "edit", "delete"], "...": "..." }
  }
  ```
- **Error responses**:
  - `400`: `{"error": "Validation failed", "details": {...}}`
  - `409`: `{"error": "An account with this email already exists."}`
  - `429`: `{"error": "Too many authentication attempts. Please try again later."}`
  - `500`: `{"error": "Internal server error."}`
- **Side effects**: Creates `Company`, initializes default Phase 2 records (3 `LeaveType`s: CL=12, SL=8, EL=15; default `ReimbursementSettings`: bike=6, car=12, bus=3, train=2.5, flight=18, INR), creates `super_admin` user, writes `create` `AuditLog`.

### 2.2 `POST /api/auth/login`
- **Who can call**: `public` — only `super_admin`, `admin`, `manager` accounts succeed (`employee` is rejected with `403`). Rate-limited (`60 req / 15 min`).
- **Query parameters**: None.
- **Request body** (`application/json`):
  - `identifier` (or legacy alias `email` / `phone`): `string` (required, trimmed, min 3 — matches `user.email` case-insensitively OR normalized `user.phone`; formats such as `9410460640`, `+919410460640`, `+91 94104-60640`, and `09410460640` normalize to the same mobile number)
  - `password`: `string` (required, min 1)
- **Success response (`200 OK`)**: Same shape as `2.1` (`{ token, user, company, permissions }`).
- **Error responses**:
  - `400`: `{"error": "Email or mobile number and password are required."}`
  - `401`: `{"error": "Invalid credentials."}`
  - `403`: `{"error": "Account is <status>."}` or `{"error": "Employee accounts must sign in using the mobile app (/api/mobile/login)."}`
  - `429`: `{"error": "Too many authentication attempts. Please try again later."}`
  - `500`: `{"error": "Company record not found."}`
- **Side effects**: Sets HttpOnly `ft_session` session cookie (`Set-Cookie`) matching JWT expiry so web admin refreshes stay authenticated.

### 2.2b `POST /api/auth/logout`
- **Who can call**: `public` (idempotent; clears cookie if present).
- **Request body**: None.
- **Success response (`200 OK`)**:
  ```json
  { "ok": true, "message": "Signed out successfully." }
  ```
- **Side effects**: Clears the `ft_session` HttpOnly cookie (`Max-Age=0`).

### 2.3 `GET /api/auth/me`
- **Who can call**: `employee`, `manager`, `admin`, `super_admin`. Auth: `Authorization: Bearer <JWT>` OR `ft_session` HttpOnly cookie.
- **Query parameters**: None.
- **Request body**: None.
- **Success response (`200 OK`)**:
  ```json
  {
    "user": { "...SanitizedUser..." },
    "company": { "...CompanyDoc (or null if missing)..." },
    "permissions": { "notifications": ["view", "edit"], "...": "..." },
    "unreadNotifications": 2
  }
  ```
- **Error responses**: `401` (invalid/missing JWT), `403` (inactive/suspended account), `500`.
- **Side effects**: None.

### 2.4 `POST /api/auth/change-password`
- **Who can call**: `employee`, `manager`, `admin`, `super_admin`. Header: `Authorization: Bearer <JWT>`.
- **Query parameters**: None.
- **Request body** (`application/json`):
  - `currentPassword`: `string` (required, min 1)
  - `newPassword`: `string` (required, min 8, max 128)
- **Success response (`200 OK`)**:
  ```json
  { "message": "Password updated successfully." }
  ```
- **Error responses**:
  - `400`: `{"error": "New password must be at least 8 characters."}` or `{"error": "Current password is incorrect."}`
  - `401`, `403`, `500`.
- **Side effects**: Updates `user.passwordHash` (bcrypt cost 10). Existing JWTs remain valid until expiry.

### 2.5 `GET /api/company`
- **Who can call**: `super_admin`, `admin`, `manager` (`requireAuth` + `requireAdminPanelAccess`). Header: `Authorization: Bearer <JWT>`.
- **Query parameters**: None.
- **Success response (`200 OK`)**: Returns `CompanyDoc` directly (not wrapped in `{ company }`).
- **Error responses**: `401`, `403` (employee), `404` (`{"error": "Company not found."}`), `500`.
- **Side effects**: None.

### 2.6 `PUT /api/company`
- **Who can call**: `super_admin`, `admin` (`settings:edit`). Header: `Authorization: Bearer <JWT>`.
- **Request body** (`application/json`, all optional):
  - `name`: `string` (min 2, max 120)
  - `logo`: `string` (max 300)
  - `timezone`: `string` (min 3, max 60)
  - `featureSwitches`: `{ tracking?: boolean, visits?: boolean, photoProof?: boolean, tasks?: boolean, employeeCanCreateTasks?: boolean, employeeCanAddCustomers?: boolean }`
  - `customTaskTypes`: `string[]` (items min 2, max 40; array max 20)
  - `defaultUserSettings`: partial `UserConfig` (`attendanceMethod`: `'location-restricted' | 'non-restricted' | 'face' | 'qr'`, `attendanceLocation`: `{ lat: -90..90, lng: -180..180, radiusMeters: 20..50000 } | null`, `workStartTime`/`workEndTime`/`trackingStartTime`/`trackingEndTime`: `HH:mm`, `workDays`: `int[] (0..6)`, `trackingEnabled`: `boolean`, `trackingMode`: `'interval' | 'continuous'`, `trackingIntervalSeconds`: `int (10..3600)`, `offlineTrackingAllowed`: `boolean`)
- **Success response (`200 OK`)**: Updated `CompanyDoc` (direct object).
- **Error responses**: `400` (`{"error": "Invalid company payload", "details": {...}}`), `401`, `403`, `404` (`{"error": "Company not found."}`), `500`.
- **Side effects**: Merges `featureSwitches` and `defaultUserSettings`; writes `update` `AuditLog`.

### 2.7 `GET /api/branches`
- **Who can call**: `super_admin`, `admin`, `manager` (`branches:view`). Header: `Authorization: Bearer <JWT>`.
- **Success response (`200 OK`)**:
  ```json
  {
    "data": [
      {
        "_id": "675c1a2b3c4d5e6f7a8b9b01",
        "companyId": "675c1a2b3c4d5e6f7a8b9c00",
        "name": "Bengaluru Central Hub",
        "address": "42 MG Road, Ashok Nagar, Bengaluru 560001",
        "latitude": 12.9716,
        "longitude": 77.5946,
        "radiusMeters": 300,
        "workStartTime": "09:00",
        "workEndTime": "18:00",
        "workDays": [1, 2, 3, 4, 5, 6],
        "timezone": "Asia/Kolkata",
        "createdAt": "2026-12-13T03:00:00.000Z",
        "updatedAt": "2026-12-13T03:00:00.000Z"
      }
    ]
  }
  ```
- **Error responses**: `401`, `403`, `500`.
- **Side effects**: None.

### 2.8 `POST /api/branches`
- **Who can call**: `super_admin`, `admin` (`branches:create`). Header: `Authorization: Bearer <JWT>`.
- **Request body** (`application/json`):
  - `name`: `string` (required, min 2, max 120)
  - `address`: `string` (optional, max 300, default `""`)
  - `latitude`: `number` (required, `-90..90`)
  - `longitude`: `number` (required, `-180..180`)
  - `radiusMeters`: `number` (optional, `20..50000`, default `250`)
  - `workStartTime`: `string` (`HH:mm`, default `"09:00"`)
  - `workEndTime`: `string` (`HH:mm`, default `"18:00"`)
  - `workDays`: `number[]` (`int 0..6`, default `[1,2,3,4,5,6]`)
  - `timezone`: `string` (min 3, max 60, default `"Asia/Kolkata"`)
- **Success response (`201 Created`)**: Created `BranchDoc` (direct object).
- **Error responses**: `400` (`{"error": "Invalid branch fields", "details": {...}}`), `401`, `403`, `500`.
- **Side effects**: Writes `create` `AuditLog`.

### 2.9 `PUT /api/branches/:id`
- **Who can call**: `super_admin`, `admin` (`branches:edit`). Header: `Authorization: Bearer <JWT>`.
- **Request body** (`application/json`): Partial of `2.8` fields.
- **Success response (`200 OK`)**: Updated `BranchDoc` (direct object).
- **Error responses**: `400` (`{"error": "Invalid branch update", "details": {...}}`), `401`, `403`, `404` (`{"error": "Branch not found."}`), `500`.
- **Side effects**: Writes `update` `AuditLog`.

### 2.10 `DELETE /api/branches/:id`
- **Who can call**: `super_admin`, `admin` (`branches:delete`). Header: `Authorization: Bearer <JWT>`.
- **Success response (`200 OK`)**: `{"deleted": true}`.
- **Error responses**: `401`, `403`, `404` (`{"error": "Branch not found."}`), `500`.
- **Side effects**: Hard-deletes branch; writes `delete` `AuditLog`.

### 2.11 `GET /api/departments`
- **Who can call**: `super_admin`, `admin`, `manager` (`departments:view`). Header: `Authorization: Bearer <JWT>`.
- **Success response (`200 OK`)**:
  ```json
  {
    "data": [
      {
        "_id": "675c1a2b3c4d5e6f7a8b9d01",
        "companyId": "675c1a2b3c4d5e6f7a8b9c00",
        "name": "Field Sales & Accounts",
        "description": "Enterprise distributor visits, retail audits, and regional account onboarding.",
        "createdAt": "2026-12-13T03:00:00.000Z",
        "updatedAt": "2026-12-13T03:00:00.000Z"
      }
    ]
  }
  ```
- **Error responses**: `401`, `403`, `500`.

### 2.12 `POST /api/departments`
- **Who can call**: `super_admin`, `admin` (`departments:create`). Header: `Authorization: Bearer <JWT>`.
- **Request body** (`application/json`): `name` (`string`, req, min 2, max 120), `description` (`string`, opt, max 400, default `""`).
- **Success response (`201 Created`)**: Created `DepartmentDoc` (direct object).
- **Error responses**: `400` (`{"error": "Invalid department fields", "details": {...}}`), `401`, `403`, `500`.
- **Side effects**: Writes `create` `AuditLog`.

### 2.13 `PUT /api/departments/:id`
- **Who can call**: `super_admin`, `admin` (`departments:edit`). Header: `Authorization: Bearer <JWT>`.
- **Request body** (`application/json`): Partial of `2.12`.
- **Success response (`200 OK`)**: Updated `DepartmentDoc` (direct object).
- **Error responses**: `400` (`{"error": "Invalid department update", "details": {...}}`), `401`, `403`, `404` (`{"error": "Department not found."}`), `500`.
- **Side effects**: Writes `update` `AuditLog`.

### 2.14 `DELETE /api/departments/:id`
- **Who can call**: `super_admin`, `admin` (`departments:delete`). Header: `Authorization: Bearer <JWT>`.
- **Success response (`200 OK`)**: `{"deleted": true}`.
- **Error responses**: `401`, `403`, `404` (`{"error": "Department not found."}`), `500`.
- **Side effects**: Hard-deletes department; writes `delete` `AuditLog`.

### 2.15 `GET /api/roles`
- **Who can call**: `super_admin`, `admin`, `manager` (`roles:view`). Header: `Authorization: Bearer <JWT>`.
- **Success response (`200 OK`)**:
  ```json
  {
    "data": [
      {
        "role": "super_admin",
        "label": "Super Admin",
        "description": "Full access to company configuration, users, tracking, tasks, CRM, leave, reimbursements, forms, reports, and audit logs.",
        "scope": "company",
        "permissions": { "dashboard": ["view"], "users": ["view", "create", "edit", "delete"] }
      }
    ]
  }
  ```
- **Error responses**: `401`, `403`, `500`.

### 2.16 `GET /api/audit-logs`
- **Who can call**: `super_admin`, `admin` (`auditLogs:view`). Header: `Authorization: Bearer <JWT>`.
- **Query parameters**: None (always returns up to 100 latest records sorted by `createdAt` desc).
- **Success response (`200 OK`)**:
  ```json
  {
    "data": [
      {
        "_id": "675c1a2b3c4d5e6f7a8b9f01",
        "companyId": "675c1a2b3c4d5e6f7a8b9c00",
        "actorId": "675c1a2b3c4d5e6f7a8b9c01",
        "actorName": "Aarav Sharma",
        "action": "approve",
        "entity": "leave-request",
        "entityId": "675c1a2b3c4d5e6f7a8b9e01",
        "beforeSummary": { "status": "pending" },
        "afterSummary": { "status": "approved" },
        "createdAt": "2026-12-13T07:15:00.000Z"
      }
    ]
  }
  ```
  Nullable fields: `beforeSummary`, `afterSummary`.
- **Error responses**: `401`, `403`, `500`.

---

## 3. Users & Org (9 Endpoints)

Source: `server/routes/users.ts` (mounted at `/api/users`; all routes require `requireAuth` + `requireAdminPanelAccess`).

### 3.1 `GET /api/users/org-tree`
- **Who can call**: `super_admin`, `admin`, `manager` (`orgTree:view`, subtree-scoped for managers). Header: `Authorization: Bearer <JWT>`.
- **Query parameters**: None.
- **Success response (`200 OK`)**:
  ```json
  {
    "roots": [
      {
        "id": "675c1a2b3c4d5e6f7a8b9c02",
        "name": "Priya Menon",
        "role": "manager",
        "jobTitle": "Regional Sales Manager",
        "employeeCode": "FT-002",
        "branchName": "Bengaluru Central Hub",
        "departmentName": "Field Sales & Accounts",
        "status": "active",
        "isOnlineToday": true,
        "directReportsCount": 3,
        "totalReportsCount": 3,
        "children": []
      }
    ],
    "summary": { "totalUsers": 4, "onlineToday": 3, "offlineToday": 1 }
  }
  ```
  Nullable fields per node: `branchName`, `departmentName`. Excludes `status === 'inactive'` users.
- **Error responses**: `401`, `403`, `500`.

### 3.2 `GET /api/users`
- **Who can call**: `super_admin`, `admin`, `manager` (`users:view`, subtree-scoped for managers). Header: `Authorization: Bearer <JWT>`.
- **Query parameters** (all optional):
  - `search`: `string` (matches `name`, `email`, `phone`, `employeeCode`, `jobTitle`)
  - `status`: `'active' | 'inactive' | 'suspended'`
  - `role`: `'super_admin' | 'admin' | 'manager' | 'employee'`
  - `manager`: `string` (exact `reportingTo` userId)
  - `branch`: `string` (exact `branchId`)
  - `department`: `string` (exact `departmentId`)
  - `deviceSetupStatus`: `'pending' | 'active' | 'reset-requested'`
  - `page`: `number` (default `1`, min `1`)
  - `limit`: `number` (default `25`, min `1`, max `100`)
- **Success response (`200 OK`)**:
  ```json
  {
    "data": [
      {
        "...SanitizedUser...",
        "branchName": "Bengaluru Central Hub",
        "departmentName": "Field Sales & Accounts",
        "reportingToName": "Priya Menon"
      }
    ],
    "pagination": { "page": 1, "limit": 25, "total": 8, "totalPages": 1 }
  }
  ```
  Nullable enrichment fields: `branchName`, `departmentName`, `reportingToName`.
- **Error responses**: `401`, `403`, `500`.

### 3.3 `POST /api/users`
- **Who can call**: `super_admin`, `admin` (`users:create`). Header: `Authorization: Bearer <JWT>`.
- **Request body** (`application/json`):
  - `name`: `string` (required, min 2, max 100)
  - `email`: `string` (required, valid email)
  - `phone`: `string` (required, min 7, max 20)
  - `password`: `string` (required, min 6, max 128)
  - `role`: `'super_admin' | 'admin' | 'manager' | 'employee'` (optional, default `'employee'`)
  - `reportingTo`: `string | null` (optional, default `null`, must belong to same company)
  - `branchId`: `string | null` (optional, default `null`, must belong to same company)
  - `departmentId`: `string | null` (optional, default `null`, must belong to same company)
  - `employeeCode`: `string` (optional, max 40; auto-generated `FT-XXX` if omitted)
  - `jobTitle`: `string` (optional, max 100, default `""`)
  - `joiningDate`: `string` (optional, max 20, default today `YYYY-MM-DD`)
  - `employmentType`: `'full-time' | 'part-time' | 'contract' | 'field-agent'` (optional, default `'field-agent'`)
  - `status`: `'active' | 'inactive' | 'suspended'` (optional, default `'active'`)
  - `devicePin`: `string` (optional, regex `/^\d{4,6}$/`; random 4-digit PIN generated if omitted)
  - `config`: partial `UserConfig` (optional; inherits company defaults -> branch geofence/hours -> explicit `config` -> if `attendanceLocationId` set, resolves geofence from `locations`)
- **Success response (`201 Created`)**:
  ```json
  {
    "user": { "...SanitizedUser (deviceSetupStatus: pending, deviceId: null)..." },
    "generatedDevicePin": "4829"
  }
  ```
- **Error responses**:
  - `400`: `{"error": "Invalid user payload", "details": {...}}`, `{"error": "Invalid branchId for this company."}`, `{"error": "Invalid departmentId for this company."}`, `{"error": "Invalid reportingTo manager for this company."}`, `{"error": "Invalid attendanceLocationId for this company."}`
  - `401`, `403`
  - `409`: `{"error": "A user with this email already exists in your company."}`
  - `500`.
- **Side effects**: Hashes password & device PIN; sets `deviceSetupStatus: "pending"`; writes `create` `AuditLog`.

### 3.4 `POST /api/users/bulk-config`
- **Who can call**: `super_admin`, `admin` (`users:edit`). Header: `Authorization: Bearer <JWT>`.
- **Request body** (`application/json`):
  - `userIds`: `string[]` (optional; takes precedence over `filter` if non-empty)
  - `filter`: `{ branchId?: string, departmentId?: string, managerId?: string }` (optional; required if `userIds` empty)
  - `config`: partial `UserConfig` (required; resolves `attendanceLocationId` if provided)
- **Success response (`200 OK`)**:
  ```json
  { "updatedCount": 3, "appliedConfig": { "trackingIntervalSeconds": 30 } }
  ```
- **Error responses**: `400` (`{"error": "Invalid bulk-config payload", ...}`, `{"error": "Provide either userIds or a filter (branchId/departmentId/managerId)."}`, `{"error": "Invalid attendanceLocationId for this company."}`), `401`, `403`, `500`.
- **Side effects**: Merges `config` into all matching company users; writes `bulk-config` `AuditLog`.

### 3.5 `GET /api/users/:id`
- **Who can call**: `super_admin`, `admin`, `manager` (`users:view`, subtree-scoped). Header: `Authorization: Bearer <JWT>`.
- **Success response (`200 OK`)**: `SanitizedUser` (direct object).
- **Error responses**: `401`, `403`, `404` (`{"error": "User not found."}` — also returned if outside manager subtree), `500`.

### 3.6 `PUT /api/users/:id`
- **Who can call**: `super_admin`, `admin` (`users:edit`). Header: `Authorization: Bearer <JWT>`.
- **Request body** (`application/json`): All fields from `3.3` optional. Note: `reportingTo === user._id` is coerced to `null`. Note: `devicePin` in schema is accepted by Zod validation but **NOT applied** in `PUT /api/users/:id` — use `POST /api/users/:id/device-pin` instead (see Section 11).
- **Success response (`200 OK`)**: Updated `SanitizedUser` (direct object, or `null`).
- **Error responses**: `400` (`{"error": "Invalid user update", ...}`, `{"error": "Invalid attendanceLocationId for this company."}`), `401`, `403`, `404` (`{"error": "User not found."}`), `500`.
- **Side effects**: Updates user & config; writes `update` `AuditLog`.

### 3.7 `DELETE /api/users/:id`
- **Who can call**: `super_admin`, `admin` (`users:delete`). Header: `Authorization: Bearer <JWT>`.
- **Success response (`200 OK`)**:
  ```json
  { "deactivated": true, "user": { "...SanitizedUser (status: inactive)..." } }
  ```
- **Error responses**: `400` (`{"error": "You cannot deactivate your own account."}`), `401`, `403`, `404` (`{"error": "User not found."}`), `500`.
- **Side effects**: Soft-deactivates (`status: "inactive"`), preserving all attendance/visit history; writes `delete` `AuditLog`.

### 3.8 `POST /api/users/:id/device-pin`
- **Who can call**: `super_admin`, `admin` (`users:edit`). Header: `Authorization: Bearer <JWT>`.
- **Request body** (`application/json`, optional): `{ "pin"?: "1234" }` (regex `/^\d{4,6}$/`; random 4-digit generated if omitted).
- **Success response (`200 OK`)**:
  ```json
  { "pin": "4921", "user": { "...SanitizedUser (deviceId: null, pendingDeviceId: null, deviceSetupStatus: pending)..." } }
  ```
- **Error responses**: `400` (`{"error": "PIN must be 4 to 6 digits."}`), `401`, `403`, `404` (`{"error": "User not found."}`), `500`.
- **Side effects**: Clears bound `deviceId` & `pendingDeviceId`, resets `deviceSetupStatus` to `"pending"`, hashes new PIN, writes `device-pin` `AuditLog`.

### 3.9 `POST /api/users/:id/approve-device`
- **Who can call**: `super_admin`, `admin` (`users:edit`). Header: `Authorization: Bearer <JWT>`.
- **Request body**: None.
- **Success response (`200 OK`)**:
  ```json
  { "approved": true, "user": { "...SanitizedUser (deviceId: <approvedPendingId>, pendingDeviceId: null, deviceSetupStatus: active)..." } }
  ```
- **Error responses**: `400` (`{"error": "No pending device change request for this user."}`), `401`, `403`, `404` (`{"error": "User not found."}`), `500`.
- **Side effects**: Promotes `pendingDeviceId` -> `deviceId`, clears `pendingDeviceId`, sets `deviceSetupStatus: "active"`, writes `approve-device` `AuditLog`.

---

## 4. Notifications (3 Endpoints)

Source: `server/routes/adminData.ts` lines 18–50 (mounted at `/api` **before** `requireAdminPanelAccess` -> **accessible to ALL authenticated roles, including `employee` on Android**).

### 4.1 `GET /api/notifications`
- **Who can call**: `employee`, `manager`, `admin`, `super_admin`. Header: `Authorization: Bearer <JWT>`.
- **Query parameters**: None (returns all notifications for `req.auth.userId`, newest first).
- **Success response (`200 OK`)**:
  ```json
  {
    "data": [
      {
        "_id": "675c1a2b3c4d5e6f7a8b9a01",
        "companyId": "675c1a2b3c4d5e6f7a8b9c00",
        "userId": "675c1a2b3c4d5e6f7a8b9c11",
        "type": "task-assigned",
        "title": "New task assigned",
        "body": "Priya Menon assigned \"Q4 Stock Audit\" (due 2026-12-14 14:00).",
        "relatedId": "675c1a2b3c4d5e6f7a8b9t01",
        "isRead": false,
        "createdAt": "2026-12-13T04:10:00.000Z"
      }
    ],
    "unreadCount": 1
  }
  ```
  `type` enum: `'attendance' | 'checkin' | 'checkout' | 'location-gap' | 'mock-location' | 'device-pin-request' | 'task-assigned' | 'task-overdue' | 'task-completed' | 'visit-geofence-flag' | 'leave-applied' | 'leave-decision' | 'reimbursement-submitted' | 'reimbursement-decision' | 'form-submitted' | 'report-generated'`.  
  Nullable fields: `relatedId`.
- **Error responses**: `401`, `403` (inactive account), `500`.

### 4.2 `POST /api/notifications/:id/read`
- **Who can call**: `employee`, `manager`, `admin`, `super_admin` (owner only). Header: `Authorization: Bearer <JWT>`.
- **Request body**: None.
- **Success response (`200 OK`)**: Updated `NotificationDoc` (`isRead: true`, direct object).
- **Error responses**: `401`, `403`, `404` (`{"error": "Notification not found."}`), `500`.
- **Side effects**: Sets `isRead: true`.

### 4.3 `POST /api/notifications/read-all`
- **Who can call**: `employee`, `manager`, `admin`, `super_admin`. Header: `Authorization: Bearer <JWT>`.
- **Request body**: None.
- **Success response (`200 OK`)**:
  ```json
  { "markedRead": 4 }
  ```
- **Error responses**: `401`, `403`, `500`.
- **Side effects**: Marks every unread notification for the authenticated user as `isRead: true`.

---

## 5. Admin Data, Tracking, Visits & Attendance Reports (7 Endpoints)

Source: `server/routes/adminData.ts` lines 56–905 (all require `requireAuth` + `requireAdminPanelAccess`; managers are automatically scoped to their reporting subtree).

### 5.1 `GET /api/dashboard`
- **Who can call**: `super_admin`, `admin`, `manager` (`dashboard:view`). Header: `Authorization: Bearer <JWT>`.
- **Query parameters**:
  - `date`: `string` (`YYYY-MM-DD`, optional, defaults to today in `company.timezone`).
- **Success response (`200 OK`)**:
  ```json
  {
    "date": "2026-12-13",
    "timezone": "Asia/Kolkata",
    "attendance": {
      "present": 5,
      "absent": 2,
      "half-day": 0,
      "leave": 0,
      "weekly-off": 0,
      "holiday": 0
    },
    "punctuality": { "onTime": 4, "late": 1 },
    "visits": { "total": 9, "completed": 8, "ongoing": 1 },
    "totalDistanceKm": 112.45,
    "organisation": {
      "users": 8,
      "fieldStaff": 7,
      "managers": 2,
      "branches": 2,
      "departments": 2
    },
    "phase2": {
      "tasks": { "total": 10, "pending": 4, "inProgress": 2, "completed": 4, "overdue": 1 },
      "leavePendingApprovals": 2,
      "reimbursementPending": {
        "count": 3,
        "totalAmount": 1420.5,
        "flaggedCount": 1,
        "currency": "INR"
      }
    },
    "trend": [
      { "date": "2026-12-04", "present": 5, "distanceKm": 98.2, "visits": 7 }
    ],
    "recentActivity": [
      {
        "id": "675c1a2b3c4d5e6f7a8b9v01",
        "userId": "675c1a2b3c4d5e6f7a8b9c11",
        "userName": "Arjun Nair",
        "action": "Checked out · Orion Retail Hub",
        "timestamp": "2026-12-13T05:30:00.000Z",
        "status": "completed",
        "approvalStatus": "approved"
      }
    ],
    "recentNotifications": [ "...up to 6 latest NotificationDoc for current user..." ]
  }
  ```
  Notes: `fieldStaff` excludes `super_admin` users; `trend` is a 10-day array ending on `date`; `recentActivity` returns up to 8 items.
- **Error responses**: `401`, `403`, `500`.

### 5.2 `GET /api/tracking`
- **Who can call**: `super_admin`, `admin`, `manager` (`tracking:view`, subtree-scoped for managers). Header: `Authorization: Bearer <JWT>`. *(Used by Manager mobile Team tab.)*
- **Query parameters** (all optional):
  - `date`: `YYYY-MM-DD` (default today in company timezone)
  - `status`: `'present' | 'absent' | 'all'` (default all)
  - `managerId`: `string` (filter by `user.reportingTo`)
  - `branchId`: `string`
  - `departmentId`: `string`
  - `search`: `string` (matches `name`, `jobTitle`, `employeeCode`, `email`)
- **Success response (`200 OK`)**:
  ```json
  {
    "date": "2026-12-13",
    "timezone": "Asia/Kolkata",
    "data": [
      {
        "userId": "675c1a2b3c4d5e6f7a8b9c11",
        "name": "Arjun Nair",
        "role": "employee",
        "jobTitle": "Senior Field Executive",
        "employeeCode": "FT-101",
        "branchId": "675c1a2b3c4d5e6f7a8b9b01",
        "branchName": "Bengaluru Central Hub",
        "departmentId": "675c1a2b3c4d5e6f7a8b9d01",
        "departmentName": "Field Sales & Accounts",
        "attendanceStatus": "present",
        "isPresent": true,
        "isLive": false,
        "inTime": "2026-12-13T03:32:00.000Z",
        "outTime": "2026-12-13T12:25:00.000Z",
        "lateByMinutes": 2,
        "totalDistanceKm": 24.6,
        "totalWorkMinutes": 533,
        "checkinCount": 2,
        "waitingMinutes": 16,
        "locationGapMinutes": 22,
        "mockLocationCount": 0,
        "lastLocation": { "lat": 12.9716, "lng": 77.5946 },
        "lastLocationAt": "2026-12-13T12:25:00.000Z",
        "lastBatteryLevel": 48,
        "pointCount": 28
      }
    ],
    "counts": { "present": 4, "absent": 1 }
  }
  ```
  Nullable fields per row: `branchId`, `branchName`, `departmentId`, `departmentName`, `inTime`, `outTime`, `lastLocation`, `lastLocationAt`, `lastBatteryLevel`. Sorted by `isPresent` desc then `totalDistanceKm` desc. Excludes `super_admin` and non-active users.
- **Error responses**: `401`, `403`, `500`.

### 5.3 `GET /api/tracking/:userId/day`
- **Who can call**: `super_admin`, `admin`, `manager` (`tracking:view`, subtree-checked). Header: `Authorization: Bearer <JWT>`. *(Used by Manager mobile employee detail/route map.)*
- **Query parameters**:
  - `date`: `YYYY-MM-DD` (optional, default today in company timezone).
- **Success response (`200 OK`)**:
  ```json
  {
    "date": "2026-12-13",
    "timezone": "Asia/Kolkata",
    "user": {
      "_id": "675c1a2b3c4d5e6f7a8b9c11",
      "name": "Arjun Nair",
      "jobTitle": "Senior Field Executive",
      "employeeCode": "FT-101",
      "role": "employee"
    },
    "attendanceDay": { "...AttendanceDayDoc or null if no attendance for date..." },
    "points": [
      {
        "_id": "675c1a2b3c4d5e6f7a8b9p01",
        "companyId": "675c1a2b3c4d5e6f7a8b9c00",
        "userId": "675c1a2b3c4d5e6f7a8b9c11",
        "attendanceDayId": "675c1a2b3c4d5e6f7a8b9a01",
        "timestamp": "2026-12-13T03:32:00.000Z",
        "latitude": 12.9716,
        "longitude": 77.5946,
        "accuracyMeters": 10,
        "speedKmh": 0,
        "batteryLevel": 94,
        "isMock": false,
        "source": "gps",
        "clientPointId": "in-675c1a2b3c4d5e6f7a8b9a01",
        "createdAt": "2026-12-13T03:32:01.000Z"
      }
    ],
    "segments": [
      {
        "type": "solid",
        "distanceKm": 8.4,
        "points": [
          { "lat": 12.9716, "lng": 77.5946, "timestamp": "2026-12-13T03:32:00.000Z", "isMock": false, "speedKmh": 0 }
        ]
      },
      {
        "type": "gap",
        "durationMinutes": 22,
        "points": [
          { "lat": 12.9784, "lng": 77.6408, "timestamp": "2026-12-13T05:30:00.000Z", "isMock": false, "speedKmh": 0 },
          { "lat": 12.9352, "lng": 77.6245, "timestamp": "2026-12-13T05:52:00.000Z", "isMock": false, "speedKmh": 24 }
        ]
      }
    ],
    "gaps": [
      {
        "startTime": "2026-12-13T05:30:00.000Z",
        "endTime": "2026-12-13T05:52:00.000Z",
        "durationMinutes": 22,
        "from": { "lat": 12.9784, "lng": 77.6408 },
        "to": { "lat": 12.9352, "lng": 77.6245 }
      }
    ],
    "waitingClusters": [
      {
        "startTime": "2026-12-13T07:00:00.000Z",
        "endTime": "2026-12-13T07:16:00.000Z",
        "durationMinutes": 16,
        "location": { "lat": 12.9501, "lng": 77.6112 },
        "pointCount": 4
      }
    ],
    "mockPoints": [],
    "visits": [ "...VisitDoc[]..." ],
    "timeline": [
      {
        "id": "in-675c1a2b3c4d5e6f7a8b9a01",
        "type": "in",
        "timestamp": "2026-12-13T03:32:00.000Z",
        "title": "Attendance IN",
        "subtitle": "2m late · Indiranagar & Koramangala distributor visits",
        "location": { "lat": 12.9716, "lng": 77.5946 }
      }
    ],
    "summary": {
      "totalWorkMinutes": 533,
      "totalDistanceKm": 24.6,
      "checkinCount": 2,
      "waitingMinutes": 16,
      "locationGapMinutes": 22,
      "mockLocationCount": 0,
      "validPointCount": 28,
      "totalPointCount": 28,
      "lastBatteryLevel": 48,
      "lastLocationAt": "2026-12-13T12:25:00.000Z"
    }
  }
  ```
  Note: When `attendanceDay` is `null`, `gaps`, `waitingClusters`, and `mockPoints` are omitted from the JSON object (only `date`, `timezone`, `user`, `attendanceDay: null`, `points: []`, `segments: []`, `visits: []`, `timeline: []`, `summary` are returned). `timeline[].type` is `'in' | 'checkin' | 'checkout' | 'waiting' | 'gap' | 'mock' | 'out'`.
- **Error responses**: `401`, `403`, `404` (`{"error": "Employee not found or outside your reporting scope."}`), `500`.

### 5.4 `POST /api/visits/:id/approve`
- **Who can call**: `super_admin`, `admin`, `manager` (`visits:approve`, subtree-checked). Header: `Authorization: Bearer <JWT>`.
- **Request body**: None.
- **Success response (`200 OK`)**: `{"visit": { "...VisitDoc (approvalStatus: 'approved', approvedBy: <actorId>)..." }}`.
- **Error responses**: `401`, `403` (`{"error": "Cannot approve visit outside your reporting scope."}`), `404` (`{"error": "Visit not found."}`), `500`.
- **Side effects**: Sets `approvalStatus: "approved"`, `approvedBy`; writes `visit-approval` `AuditLog`. *(Note: does NOT create a notification for the employee.)*

### 5.5 `POST /api/visits/:id/reject`
- **Who can call**: `super_admin`, `admin`, `manager` (`visits:approve`, subtree-checked). Header: `Authorization: Bearer <JWT>`.
- **Request body**: None.
- **Success response (`200 OK`)**: `{"visit": { "...VisitDoc (approvalStatus: 'rejected', approvedBy: <actorId>)..." }}`.
- **Error responses**: `401`, `403` (`{"error": "Cannot reject visit outside your reporting scope."}`), `404` (`{"error": "Visit not found."}`), `500`.
- **Side effects**: Sets `approvalStatus: "rejected"`, `approvedBy`; writes `visit-approval` `AuditLog`. *(Note: does NOT create a notification for the employee.)*

### 5.6 `GET /api/reports/attendance`
- **Who can call**: `super_admin`, `admin`, `manager` (`reports:view`, subtree-scoped). Header: `Authorization: Bearer <JWT>`.
- **Query parameters**:
  - `month`: `integer` (`1..12`, optional, default current month in company timezone)
  - `year`: `integer` (`2020..2100`, optional, default current year in company timezone)
- **Success response (`200 OK`)**:
  ```json
  {
    "month": 12,
    "year": 2026,
    "daysInMonth": 31,
    "timezone": "Asia/Kolkata",
    "summary": {
      "presentPercent": 86,
      "presentDays": 42,
      "scheduledDays": 49,
      "lateIncidents": 6,
      "absentIncidents": 7
    },
    "rows": [
      {
        "userId": "675c1a2b3c4d5e6f7a8b9c11",
        "name": "Arjun Nair",
        "employeeCode": "FT-101",
        "jobTitle": "Senior Field Executive",
        "role": "employee",
        "branchName": "Bengaluru Central Hub",
        "days": [
          { "day": 1, "date": "2026-12-01", "code": "P", "isLate": false, "isEarly": false, "workMinutes": 540, "distanceKm": 21.4 }
        ],
        "totals": {
          "present": 10, "absent": 0, "leave": 1, "halfDay": 0, "weeklyOff": 2, "holiday": 0,
          "lateCount": 2, "earlyCount": 0, "totalWorkMinutes": 5200, "totalDistanceKm": 210.5
        }
      }
    ]
  }
  ```
  Day codes: `'P'` (present), `'A'` (absent), `'L'` (leave), `'H'` (half-day), `'WO'` (weekly-off), `'HO'` (holiday), `'-'` (future or no record).
- **Error responses**: `401`, `403`, `500`.

### 5.7 `GET /api/reports/attendance/export.csv`
- **Who can call**: `super_admin`, `admin`, `manager` (`reports:export`, subtree-scoped). Header: `Authorization: Bearer <JWT>`.
- **Query parameters**: `month` (`1..12`), `year` (`2020..2100`).
- **Success response (`200 OK`)**: `Content-Type: text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="fieldtrack-attendance-YYYY-MM.csv"`. Formula-injection neutralized (`=`, `+`, `-`, `@` prefixed with `'`). Late days suffixed with `*` (e.g. `P*`).
- **Error responses**: `401`, `403`, `500`.

---

## 6. Admin Phase 2 Endpoints (47 Endpoints)

All 47 endpoints below require `requireAuth` + `requireAdminPanelAccess` (`employee` receives `403`).

### 6.1 Tasks (6 Endpoints) — `server/routes/tasksCustomersLocations.ts`

#### 6.1.1 `GET /api/tasks`
- **Who can call**: `super_admin`, `admin`, `manager` (`tasks:view`, subtree-scoped). Header: `Authorization: Bearer <JWT>`.
- **Query parameters** (all optional): `search`, `status` (`pending|in-progress|completed|cancelled`), `priority` (`low|medium|high`), `assignee` (`userId`), `dueDate` (`YYYY-MM-DD`), `taskType`.
- **Success response (`200 OK`)**:
  ```json
  {
    "data": [
      {
        "_id": "675c1a2b3c4d5e6f7a8b9t01",
        "companyId": "675c1a2b3c4d5e6f7a8b9c00",
        "title": "Q4 Stock Audit at Orion Retail",
        "description": "Verify end-cap display and SKU count",
        "taskType": "visit",
        "assignedTo": "675c1a2b3c4d5e6f7a8b9c11",
        "assignedBy": "675c1a2b3c4d5e6f7a8b9c02",
        "customerId": "675c1a2b3c4d5e6f7a8b9cu1",
        "locationId": null,
        "dueDate": "2026-12-13",
        "dueTime": "14:00",
        "reminderMinutesBefore": 30,
        "repeat": "weekly",
        "priority": "high",
        "status": "pending",
        "completedAt": null,
        "completionNote": "",
        "completionPhotoUrl": null,
        "visitId": null,
        "overdueNotifiedDate": null,
        "history": [
          { "at": "2026-12-13T03:10:00.000Z", "actorId": "...", "actorName": "Priya Menon", "action": "created", "note": "Assigned task due 2026-12-13 14:00" }
        ],
        "createdAt": "2026-12-13T03:10:00.000Z",
        "updatedAt": "2026-12-13T03:10:00.000Z",
        "assigneeName": "Arjun Nair",
        "assignedByName": "Priya Menon",
        "customerName": "Orion Retail Hub",
        "locationName": null,
        "isOverdue": false
      }
    ],
    "taskTypes": ["visit", "meeting", "delivery", "service", "other", "audit"]
  }
  ```
  Nullable fields: `customerId`, `locationId`, `completedAt`, `completionPhotoUrl`, `visitId`, `overdueNotifiedDate`, `customerName`, `locationName`.
- **Error responses**: `401`, `403`, `500`.
- **Side effects**: Lazily runs `checkAndNotifyOverdueTasks(companyId, timezone)` — sends `task-overdue` notifications to assignee + reporting manager at most once per calendar day per overdue open task.

#### 6.1.2 `POST /api/tasks`
- **Who can call**: `super_admin`, `admin`, `manager` (`tasks:create`; assignees must be inside caller's scope). Header: `Authorization: Bearer <JWT>`.
- **Request body** (`application/json`):
  - `title`: `string` (req, min 2, max 160)
  - `description`: `string` (opt, max 1000, default `""`)
  - `taskType`: `string` (opt, min 1, max 60, default `"visit"`)
  - `assignedTo`: `string` (opt, single userId — required if `assignedToIds` absent/empty)
  - `assignedToIds`: `string[]` (opt, bulk assign — takes precedence over `assignedTo`; **note: field is `assignedToIds`, NOT `assignedUserIds`**)
  - `customerId`: `string | null` (opt, default `null`)
  - `locationId`: `string | null` (opt, default `null`)
  - `dueDate`: `string` (req, `YYYY-MM-DD`)
  - `dueTime`: `string` (opt, `HH:mm`, default `"17:00"`)
  - `reminderMinutesBefore`: `int` (opt, `0..1440`, default `30`)
  - `repeat`: `'none' | 'daily' | 'weekly' | 'monthly'` (opt, default `'none'`)
  - `priority`: `'low' | 'medium' | 'high'` (opt, default `'medium'`)
- **Success response (`201 Created`)**:
  - Single assignee: `{ "task": TaskDoc, "createdCount": 1, "tasks": [TaskDoc] }`
  - Multiple assignees: `{ "tasks": TaskDoc[], "createdCount": N }`
- **Error responses**: `400` (`Invalid task payload` or `At least one assignee is required.`), `401`, `403` (`One or more assignees are outside your company or reporting subtree.`), `404` (`Selected customer not found.` / `Selected location not found.`), `500`.
- **Side effects**: Creates `task-assigned` notification for every assignee; writes `create` or `bulk-create` `AuditLog`.

#### 6.1.3 `GET /api/tasks/:id`
- **Who can call**: `super_admin`, `admin`, `manager` (`tasks:view`, subtree-checked). Header: `Authorization: Bearer <JWT>`.
- **Success response (`200 OK`)**: `{ "task": { ...TaskDoc, assigneeName, assignedByName, customerName, locationName }, "visit": VisitDoc | null }`.
- **Error responses**: `401`, `403` (`Task is outside your reporting scope.`), `404` (`Task not found.`), `500`.

#### 6.1.4 `PUT /api/tasks/:id`
- **Who can call**: `super_admin`, `admin`, `manager` (`tasks:edit`, subtree-checked). Header: `Authorization: Bearer <JWT>`.
- **Request body** (`application/json`, all optional): `title`, `description`, `taskType`, `assignedTo`, `customerId`, `locationId`, `dueDate`, `dueTime`, `reminderMinutesBefore`, `repeat`, `priority`, `status` (`pending|in-progress|completed|cancelled`).
- **Success response (`200 OK`)**: `{ "task": TaskDoc }`.
- **Error responses**: `400`, `401`, `403` (`Task is outside your reporting scope.` / `New assignee is outside your reporting scope.`), `404` (`Task not found.`), `500`.
- **Side effects**: Appends history entry; sets `completedAt` if `status === 'completed'`; writes `update` `AuditLog`.

#### 6.1.5 `POST /api/tasks/:id/cancel`
- **Who can call**: `super_admin`, `admin`, `manager` (`tasks:edit`, subtree-checked). Header: `Authorization: Bearer <JWT>`.
- **Request body** (`application/json`, optional): `{ "reason"?: "Client rescheduled" }`.
- **Success response (`200 OK`)**: `{ "task": TaskDoc (status: "cancelled") }`.
- **Error responses**: `401`, `403`, `404`, `500`.
- **Side effects**: Sets `status: "cancelled"`, appends history entry, writes `update` `AuditLog`.

#### 6.1.6 `DELETE /api/tasks/:id`
- **Who can call**: `super_admin`, `admin` (`tasks:delete` — managers receive `403`). Header: `Authorization: Bearer <JWT>`.
- **Success response (`200 OK`)**: `{ "deleted": true }`.
- **Error responses**: `401`, `403`, `404` (`Task not found.`), `500`.
- **Side effects**: Hard-deletes task; writes `delete` `AuditLog`.

---

### 6.2 Customers (7 Endpoints) — `server/routes/tasksCustomersLocations.ts`

#### 6.2.1 `GET /api/customers`
- **Who can call**: `super_admin`, `admin`, `manager` (`customers:view`; managers see unassigned customers + subtree-assigned customers). Header: `Authorization: Bearer <JWT>`.
- **Query parameters** (all optional): `search`, `status` (`active|inactive`), `assignee` (`userId` OR `'unassigned'`), `tag`.
- **Success response (`200 OK`)**:
  ```json
  {
    "data": [
      {
        "_id": "675c1a2b3c4d5e6f7a8b9cu1",
        "companyId": "675c1a2b3c4d5e6f7a8b9c00",
        "name": "Orion Retail Hub",
        "code": "CUST-0001",
        "contactPerson": "Ramesh Shetty",
        "phone": "+919845011111",
        "email": "ramesh@orionretail.in",
        "address": "100 Feet Rd, Indiranagar, Bengaluru",
        "latitude": 12.9784,
        "longitude": 77.6408,
        "radiusMeters": 150,
        "assignedTo": "675c1a2b3c4d5e6f7a8b9c11",
        "assignedUserId": "675c1a2b3c4d5e6f7a8b9c11",
        "unassigned": false,
        "assignmentStatus": "assigned",
        "tags": ["distributor", "tier-1"],
        "status": "active",
        "notes": "Key West Bengaluru distributor",
        "lastVisitAt": "2026-12-13T05:30:00.000Z",
        "totalVisits": 4,
        "createdAt": "2026-12-01T06:00:00.000Z",
        "updatedAt": "2026-12-13T05:30:00.000Z",
        "assignedToName": "Arjun Nair",
        "visitedLast7Days": true,
        "visitedLast30Days": true
      }
    ],
    "tags": ["distributor", "tier-1"],
    "coverage": {
      "total": 8,
      "visitedLast7Days": 5,
      "visitedLast30Days": 7,
      "coverage7dPercent": 63,
      "coverage30dPercent": 88
    }
  }
  ```
  Nullable fields: `latitude`, `longitude`, `assignedTo`, `assignedUserId`, `lastVisitAt`, `assignedToName`.
- **Error responses**: `401`, `403`, `500`.

#### 6.2.2 `GET /api/customers/export.csv`
- **Who can call**: `super_admin`, `admin`, `manager` (`customers:export`, subtree-scoped). Header: `Authorization: Bearer <JWT>`.
- **Success response (`200 OK`)**: `Content-Type: text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="fieldtrack-customers.csv"`.
- **Error responses**: `401`, `403`, `500`.

#### 6.2.3 `POST /api/customers/import-csv`
- **Who can call**: `super_admin`, `admin`, `manager` (`customers:create`). Header: `Authorization: Bearer <JWT>`.
- **Request body** (`application/json`): `{ "csvText": "name,code,phone,address,latitude,longitude,radiusMeters,assignedEmployeePhone,tags,notes\n..." }` (required non-empty string). Supported header aliases include `name|customername|company|accountname`, `phone|mobile|phonenumber|contactphone`, `address|location|streetaddress`, `assignedemployeephone|employeephone|assignedphone|repphone|assignedto`, `latitude|lat`, `longitude|lng|lon`, `radiusmeters|radius`, `tags|tag` (delimited by `;` or `|`).
- **Success response (`201 Created`)**:
  ```json
  {
    "importedCount": 2,
    "errorCount": 1,
    "imported": [ "...CustomerDoc[]..." ],
    "errors": [ { "rowNumber": 3, "raw": "Bad Row", "error": "Valid phone number (min 7 digits) is required." } ]
  }
  ```
- **Error responses**: `400` (`{"error": "csvText is required."}`), `401`, `403`, `500`.
- **Side effects**: Inserts valid rows; writes `import` `AuditLog`.

#### 6.2.4 `POST /api/customers`
- **Who can call**: `super_admin`, `admin`, `manager` (`customers:create`). Header: `Authorization: Bearer <JWT>`.
- **Request body** (`application/json`):
  - `name`: `string` (req, min 2, max 160)
  - `code`: `string` (opt, max 40; auto-generated `CUST-000N` uppercased if omitted)
  - `contactPerson`: `string` (opt, max 120, default `""`)
  - `phone`: `string` (req, min 7, max 24)
  - `email`: `string` (opt, valid email or `""`, default `""`)
  - `address`: `string` (req, min 3, max 400)
  - `latitude`: `number | null` (`-90..90`, default `null`)
  - `longitude`: `number | null` (`-180..180`, default `null`)
  - `radiusMeters`: `number` (`30..5000`, default `150`)
  - `assignedTo`: `string | null` (opt, default `null`; must be in caller's scope)
  - `tags`: `string[]` (items min 1, max 40, default `[]`)
  - `status`: `'active' | 'inactive'` (opt, default `'active'`)
  - `notes`: `string` (opt, max 1000, default `""`)
- **Success response (`201 Created`)**: `{ "customer": CustomerDoc }`.
- **Error responses**: `400`, `401`, `403` (`Assigned employee is outside your reporting scope.`), `409` (`Customer code "CUST-0001" already exists in your company.`), `500`.
- **Side effects**: Writes `create` `AuditLog`.

#### 6.2.5 `GET /api/customers/:id`
- **Who can call**: `super_admin`, `admin`, `manager` (`customers:view`, subtree-checked). Header: `Authorization: Bearer <JWT>`.
- **Success response (`200 OK`)**:
  ```json
  {
    "customer": { "...CustomerDoc...", "assignedToName": "Arjun Nair" },
    "visits": [ { "...VisitDoc...", "employeeName": "Arjun Nair" } ]
  }
  ```
  *(Note: `README.md` erroneously lists `GET /api/customers/:id/history` for admin; actual admin endpoint is `GET /api/customers/:id`.)*
- **Error responses**: `401`, `403`, `404` (`Customer not found.`), `500`.

#### 6.2.6 `PUT /api/customers/:id`
- **Who can call**: `super_admin`, `admin`, `manager` (`customers:edit`, subtree-checked). Header: `Authorization: Bearer <JWT>`.
- **Request body** (`application/json`): Partial of `6.2.4`.
- **Success response (`200 OK`)**: `{ "customer": CustomerDoc }`.
- **Error responses**: `400`, `401`, `403`, `404`, `500`.
- **Side effects**: Writes `update` `AuditLog`.

#### 6.2.7 `DELETE /api/customers/:id`
- **Who can call**: `super_admin`, `admin` (`customers:delete` — managers receive `403`). Header: `Authorization: Bearer <JWT>`.
- **Success response (`200 OK`)**: `{ "deleted": true }`.
- **Error responses**: `401`, `403`, `404`, `500`.
- **Side effects**: Hard-deletes customer; writes `delete` `AuditLog`.

---

### 6.3 Locations (4 Endpoints) — `server/routes/tasksCustomersLocations.ts`

#### 6.3.1 `GET /api/locations`
- **Who can call**: `super_admin`, `admin`, `manager` (`locations:view`; managers see locations with empty `assignedUserIds` or overlapping their subtree). Header: `Authorization: Bearer <JWT>`.
- **Success response (`200 OK`)**:
  ```json
  {
    "data": [
      {
        "_id": "675c1a2b3c4d5e6f7a8b9l01",
        "companyId": "675c1a2b3c4d5e6f7a8b9c00",
        "name": "Peenya Logistics Warehouse",
        "address": "Peenya Industrial Area Phase 2, Bengaluru",
        "latitude": 13.0285,
        "longitude": 77.5197,
        "radiusMeters": 250,
        "assignedUserIds": ["675c1a2b3c4d5e6f7a8b9c11"],
        "notes": "Main northern dispatch hub",
        "status": "active",
        "createdAt": "2026-12-01T06:00:00.000Z",
        "updatedAt": "2026-12-01T06:00:00.000Z",
        "assignedUsers": [{ "_id": "675c1a2b3c4d5e6f7a8b9c11", "name": "Arjun Nair" }]
      }
    ]
  }
  ```
- **Error responses**: `401`, `403`, `500`.

#### 6.3.2 `POST /api/locations`
- **Who can call**: `super_admin`, `admin` (`locations:create`). Header: `Authorization: Bearer <JWT>`.
- **Request body** (`application/json`): `name` (req, 2..160), `address` (opt, max 400, default `""`), `latitude` (req, `-90..90`), `longitude` (req, `-180..180`), `radiusMeters` (opt, `30..20000`, default `200`), `assignedUserIds` (opt `string[]`, default `[]`; filtered to valid company users), `notes` (opt, max 600, default `""`), `status` (`active|inactive`, default `active`).
- **Success response (`201 Created`)**: `{ "location": LocationDoc }`.
- **Error responses**: `400`, `401`, `403`, `500`.
- **Side effects**: Writes `create` `AuditLog`.

#### 6.3.3 `PUT /api/locations/:id`
- **Who can call**: `super_admin`, `admin` (`locations:edit`). Header: `Authorization: Bearer <JWT>`.
- **Request body** (`application/json`): Partial of `6.3.2`.
- **Success response (`200 OK`)**: `{ "location": LocationDoc }`.
- **Error responses**: `400`, `401`, `403`, `404` (`Location not found.`), `500`.
- **Side effects**: Writes `update` `AuditLog`.

#### 6.3.4 `DELETE /api/locations/:id`
- **Who can call**: `super_admin`, `admin` (`locations:delete`). Header: `Authorization: Bearer <JWT>`.
- **Success response (`200 OK`)**: `{ "deleted": true }`.
- **Error responses**: `401`, `403`, `404` (`Location not found.`), `500`.
- **Side effects**: Hard-deletes location; writes `delete` `AuditLog`.

---

### 6.4 Leave & Permission — Admin/Manager (9 Endpoints) — `server/routes/leaveReimbursement.ts`

#### 6.4.1 `GET /api/leave/types`
- **Who can call**: `super_admin`, `admin`, `manager` (`leave:view`). Header: `Authorization: Bearer <JWT>`.
- **Success response (`200 OK`)**: `{ "data": LeaveTypeDoc[] }` (auto-seeds defaults `CL` 12d, `SL` 8d, `EL` 15d if none exist).
  ```json
  {
    "data": [
      {
        "_id": "675c1a2b3c4d5e6f7a8b9lt1",
        "companyId": "675c1a2b3c4d5e6f7a8b9c00",
        "name": "Casual Leave",
        "code": "CL",
        "annualQuota": 12,
        "paid": true,
        "halfDayAllowed": true,
        "attachmentRequired": false,
        "createdAt": "2026-12-01T06:00:00.000Z",
        "updatedAt": "2026-12-01T06:00:00.000Z"
      }
    ]
  }
  ```
- **Error responses**: `401`, `403`, `500`.

#### 6.4.2 `POST /api/leave/types`
- **Who can call**: `super_admin`, `admin` (`leave:create`). Header: `Authorization: Bearer <JWT>`.
- **Request body** (`application/json`): `name` (req, 2..80), `code` (req, 1..12, transformed to UPPERCASE), `annualQuota` (req, `0..365`), `paid` (opt bool, default `true`), `halfDayAllowed` (opt bool, default `true`), `attachmentRequired` (opt bool, default `false`).
- **Success response (`201 Created`)**: `{ "leaveType": LeaveTypeDoc }`.
- **Error responses**: `400`, `401`, `403`, `409` (`Leave type code "CL" already exists.`), `500`.
- **Side effects**: Writes `create` `AuditLog`.

#### 6.4.3 `PUT /api/leave/types/:id`
- **Who can call**: `super_admin`, `admin` (`leave:edit`). Header: `Authorization: Bearer <JWT>`.
- **Request body** (`application/json`): Partial of `6.4.2`.
- **Success response (`200 OK`)**: `{ "leaveType": LeaveTypeDoc }`.
- **Error responses**: `400`, `401`, `403`, `404` (`Leave type not found.`), `500`.
- **Side effects**: Writes `update` `AuditLog`.

#### 6.4.4 `DELETE /api/leave/types/:id`
- **Who can call**: `super_admin`, `admin` (`leave:delete`). Header: `Authorization: Bearer <JWT>`.
- **Success response (`200 OK`)**: `{ "deleted": true }`.
- **Error responses**: `401`, `403`, `404` (`Leave type not found.`), `500`.
- **Side effects**: Hard-deletes leave type; writes `delete` `AuditLog`.

#### 6.4.5 `GET /api/leave/balances`
- **Who can call**: `super_admin`, `admin`, `manager` (`leave:view`, subtree-scoped, excludes `super_admin`). Header: `Authorization: Bearer <JWT>`.
- **Query parameters**: `year` (opt integer, default current year).
- **Success response (`200 OK`)**:
  ```json
  {
    "year": 2026,
    "leaveTypes": [ "...LeaveTypeDoc[]..." ],
    "data": [
      {
        "userId": "675c1a2b3c4d5e6f7a8b9c11",
        "userName": "Arjun Nair",
        "employeeCode": "FT-101",
        "role": "employee",
        "balances": [
          {
            "_id": "675c1a2b3c4d5e6f7a8b9lb1",
            "companyId": "675c1a2b3c4d5e6f7a8b9c00",
            "userId": "675c1a2b3c4d5e6f7a8b9c11",
            "leaveTypeId": "675c1a2b3c4d5e6f7a8b9lt1",
            "year": 2026,
            "allotted": 12,
            "used": 1,
            "pending": 1,
            "leaveTypeName": "Casual Leave",
            "leaveTypeCode": "CL",
            "available": 10,
            "createdAt": "2026-12-01T06:00:00.000Z",
            "updatedAt": "2026-12-13T06:00:00.000Z"
          }
        ]
      }
    ]
  }
  ```
- **Error responses**: `401`, `403`, `500`.
- **Side effects**: Auto-creates missing `LeaveBalance` rows for each scoped user & leave type for `year`.

#### 6.4.6 `PUT /api/leave/balances/:id`
- **Who can call**: `super_admin`, `admin` (`leave:edit`). Header: `Authorization: Bearer <JWT>`.
- **Request body** (`application/json`): `{ "allotted": 15 }` (required finite number `0..365`). *(Note: `README.md` omits `:id` — actual path is `PUT /api/leave/balances/:id`.)*
- **Success response (`200 OK`)**: `{ "balance": LeaveBalanceDoc }`.
- **Error responses**: `400` (`Valid allotted balance (0-365) is required.`), `401`, `403`, `404` (`Leave balance not found.`), `500`.
- **Side effects**: Writes `update` `AuditLog`.

#### 6.4.7 `GET /api/leave/requests`
- **Who can call**: `super_admin`, `admin`, `manager` (`leave:view`, subtree-scoped). Header: `Authorization: Bearer <JWT>`.
- **Query parameters** (all optional): `status` (`pending|approved|rejected|cancelled`), `kind` (`leave|permission`), `userId`.
- **Success response (`200 OK`)**:
  ```json
  {
    "data": [
      {
        "_id": "675c1a2b3c4d5e6f7a8b9lr1",
        "companyId": "675c1a2b3c4d5e6f7a8b9c00",
        "userId": "675c1a2b3c4d5e6f7a8b9c11",
        "leaveTypeId": "675c1a2b3c4d5e6f7a8b9lt1",
        "kind": "leave",
        "fromDate": "2026-12-18",
        "toDate": "2026-12-19",
        "daysCount": 2,
        "halfDay": "none",
        "permissionFromTime": "",
        "permissionToTime": "",
        "reason": "Family function in Mysuru",
        "attachmentUrl": null,
        "approverId": "675c1a2b3c4d5e6f7a8b9c02",
        "status": "pending",
        "decidedBy": null,
        "decidedAt": null,
        "decisionNote": "",
        "createdAt": "2026-12-13T04:00:00.000Z",
        "updatedAt": "2026-12-13T04:00:00.000Z",
        "employeeName": "Arjun Nair",
        "employeeCode": "FT-101",
        "leaveTypeName": "Casual Leave",
        "leaveTypeCode": "CL",
        "approverName": "Priya Menon",
        "decidedByName": null
      }
    ]
  }
  ```
  Nullable fields: `attachmentUrl`, `approverId`, `decidedBy`, `decidedAt`, `approverName`, `decidedByName`.
- **Error responses**: `401`, `403`, `500`.

#### 6.4.8 `POST /api/leave/requests/:id/approve`
- **Who can call**: `super_admin`, `admin`, `manager` (`leave:approve`, subtree-checked). Header: `Authorization: Bearer <JWT>`.
- **Request body** (`application/json`, optional): `{ "decisionNote"?: "Approved, enjoy your trip" }`.
- **Success response (`200 OK`)**: `{ "request": LeaveRequestDoc (status: "approved") }`.
- **Error responses**:
  - `400`: `{"error": "Insufficient leave balance: requested ...", "code": "INSUFFICIENT_LEAVE_BALANCE"}`
  - `401`, `403` (`Leave request is outside your reporting scope.`)
  - `404` (`Leave request not found.`)
  - `409` (`Cannot approve leave request in "<status>" status.`)
  - `500`.
- **Side effects**:
  1. For `kind === 'leave'`: moves `daysCount` from `leaveBalances.pending` to `leaveBalances.used`.
  2. For `kind === 'leave'`: creates/updates `AttendanceDay` for every date in `[fromDate..toDate]` to `status: 'half-day'` (if `halfDay !== 'none'` and 1 day) or `status: 'leave'`.
  3. Sends `leave-decision` notification to the employee.
  4. Writes `approve` `AuditLog`.

#### 6.4.9 `POST /api/leave/requests/:id/reject`
- **Who can call**: `super_admin`, `admin`, `manager` (`leave:approve`, subtree-checked). Header: `Authorization: Bearer <JWT>`.
- **Request body** (`application/json`, optional): `{ "decisionNote"?: "Peak week coverage needed" }`.
- **Success response (`200 OK`)**: `{ "request": LeaveRequestDoc (status: "rejected") }`.
- **Error responses**: `401`, `403`, `404`, `409` (`Cannot reject leave request in "<status>" status.`), `500`.
- **Side effects**: Releases `daysCount` from `leaveBalances.pending` (for `kind === 'leave'`), sends `leave-decision` notification to employee, writes `reject` `AuditLog`.

---

### 6.5 Reimbursement & KM Claims — Admin/Manager (7 Endpoints) — `server/routes/leaveReimbursement.ts`

> **Path Note vs. README**: All admin reimbursement routes use **plural `/api/reimbursements`** (NOT `/api/reimbursement/claims`).

#### 6.5.1 `GET /api/reimbursements/settings`
- **Who can call**: `super_admin`, `admin`, `manager` (`reimbursements:view`). Header: `Authorization: Bearer <JWT>`.
- **Success response (`200 OK`)**:
  ```json
  {
    "settings": {
      "_id": "675c1a2b3c4d5e6f7a8b9rs1",
      "companyId": "675c1a2b3c4d5e6f7a8b9c00",
      "perKmRateByVehicle": { "bike": 6, "car": 12, "bus": 3, "train": 2.5, "flight": 18 },
      "receiptRequired": true,
      "approvalLevels": 1,
      "currency": "INR",
      "createdAt": "2026-12-01T06:00:00.000Z",
      "updatedAt": "2026-12-01T06:00:00.000Z"
    }
  }
  ```
- **Error responses**: `401`, `403`, `500`.

#### 6.5.2 `PUT /api/reimbursements/settings`
- **Who can call**: `super_admin`, `admin` (`reimbursements:edit`). Header: `Authorization: Bearer <JWT>`.
- **Request body** (`application/json`, all optional): `perKmRateByVehicle` (object with ALL 5 keys `bike`, `car`, `bus`, `train`, `flight` each `0..500` if supplied), `receiptRequired` (`boolean`), `approvalLevels` (`int 1..3`), `currency` (`string 1..8`).
- **Success response (`200 OK`)**: `{ "settings": ReimbursementSettingsDoc }`.
- **Error responses**: `400` (`Invalid reimbursement settings`), `401`, `403`, `500`.
- **Side effects**: Writes `update` `AuditLog`.

#### 6.5.3 `GET /api/reimbursements`
- **Who can call**: `super_admin`, `admin`, `manager` (`reimbursements:view`, subtree-scoped). Header: `Authorization: Bearer <JWT>`.
- **Query parameters** (all optional): `status` (`pending|approved|rejected|paid`), `type` (`travel|food|stay|other`), `userId`, `dateFrom` (`YYYY-MM-DD`), `dateTo` (`YYYY-MM-DD`).
- **Success response (`200 OK`)**:
  ```json
  {
    "settings": { "...ReimbursementSettingsDoc..." },
    "data": [
      {
        "_id": "675c1a2b3c4d5e6f7a8b9rc1",
        "companyId": "675c1a2b3c4d5e6f7a8b9c00",
        "userId": "675c1a2b3c4d5e6f7a8b9c12",
        "type": "travel",
        "vehicleType": "bike",
        "date": "2026-12-13",
        "amount": 210,
        "distanceKm": 35,
        "ratePerKm": 6,
        "fromPlace": "MG Road",
        "toPlace": "Electronic City",
        "description": "Client demo trip",
        "receiptUrl": "/uploads/receipt-1765600000000-abcdef1234567890.jpg",
        "attendanceDayId": "675c1a2b3c4d5e6f7a8b9a02",
        "trackedDistanceKm": 18.4,
        "exceedsTrackedFlag": true,
        "approverId": "675c1a2b3c4d5e6f7a8b9c02",
        "status": "pending",
        "decidedBy": null,
        "decidedAt": null,
        "decisionNote": "",
        "paidAt": null,
        "createdAt": "2026-12-13T10:00:00.000Z",
        "updatedAt": "2026-12-13T10:00:00.000Z",
        "employeeName": "Meera Iyer",
        "employeeCode": "FT-102",
        "decidedByName": null
      }
    ],
    "monthlyTotalsByUser": [
      { "userId": "...", "employeeName": "Meera Iyer", "claimsCount": 2, "totalAmount": 660, "approvedOrPaidAmount": 450, "totalKm": 35 }
    ],
    "summary": {
      "totalClaims": 5,
      "pendingCount": 2,
      "pendingAmount": 540,
      "approvedAmount": 320,
      "paidAmount": 450,
      "flaggedCount": 1
    }
  }
  ```
  Nullable fields per claim: `vehicleType`, `receiptUrl`, `attendanceDayId`, `trackedDistanceKm`, `approverId`, `decidedBy`, `decidedAt`, `paidAt`, `decidedByName`.
- **Error responses**: `401`, `403`, `500`.

#### 6.5.4 `GET /api/reimbursements/export.csv`
- **Who can call**: `super_admin`, `admin`, `manager` (`reimbursements:export`, subtree-scoped). Header: `Authorization: Bearer <JWT>`.
- **Query parameters**: Same filters as `6.5.3` (`status`, `type`, `userId`, `dateFrom`, `dateTo`).
- **Success response (`200 OK`)**: `Content-Type: text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="fieldtrack-reimbursements.csv"`.
- **Error responses**: `401`, `403`, `500`.

#### 6.5.5 `POST /api/reimbursements/:id/approve`
- **Who can call**: `super_admin`, `admin`, `manager` (`reimbursements:approve`, subtree-checked). Header: `Authorization: Bearer <JWT>`.
- **Request body** (`application/json`, optional): `{ "decisionNote"?: "Verified with route map" }`.
- **Success response (`200 OK`)**: `{ "claim": ReimbursementClaimDoc (status: "approved") }`.
- **Error responses**: `401`, `403`, `404` (`Claim not found.`), `409` (`Cannot approve claim in "<status>" status.`), `500`.
- **Side effects**: Sets `status: "approved"`, sends `reimbursement-decision` notification to employee, writes `approve` `AuditLog`.

#### 6.5.6 `POST /api/reimbursements/:id/reject`
- **Who can call**: `super_admin`, `admin`, `manager` (`reimbursements:approve`, subtree-checked). Header: `Authorization: Bearer <JWT>`.
- **Request body** (`application/json`, optional): `{ "decisionNote"?: "Claimed KM exceeds tracked route" }`.
- **Success response (`200 OK`)**: `{ "claim": ReimbursementClaimDoc (status: "rejected") }`.
- **Error responses**: `401`, `403`, `404`, `409` (`Cannot reject claim in "<status>" status.`), `500`.
- **Side effects**: Sets `status: "rejected"`, sends `reimbursement-decision` notification to employee, writes `reject` `AuditLog`.

#### 6.5.7 `POST /api/reimbursements/:id/mark-paid`
- **Who can call**: `super_admin`, `admin`, `manager` (`reimbursements:approve`, subtree-checked). Header: `Authorization: Bearer <JWT>`.
- **Request body**: None.
- **Success response (`200 OK`)**: `{ "claim": ReimbursementClaimDoc (status: "paid", paidAt: "<ISO>") }`.
- **Error responses**: `401`, `403`, `404`, `409` (`Only approved claims can be marked as paid.`), `500`.
- **Side effects**: Sets `status: "paid"` & `paidAt`, sends `reimbursement-decision` notification to employee, writes `mark-paid` `AuditLog`.

---

### 6.6 Scheduled & Ready-Made Reports (8 Endpoints) — `server/routes/readyReportsForms.ts`

#### 6.6.1 `GET /api/reports/templates`
- **Who can call**: `super_admin`, `admin`, `manager` (`reports:view`). Header: `Authorization: Bearer <JWT>`.
- **Success response (`200 OK`)**:
  ```json
  {
    "templates": [
      {
        "id": "daily-attendance",
        "title": "Daily Attendance Summary",
        "category": "Attendance",
        "description": "Check-in/out times, shift status, work hours, and visit count per employee."
      }
    ],
    "smtpConfigured": false
  }
  ```
  All 8 valid `templateId` values: `daily-attendance`, `daily-tracking`, `late-early`, `visit-summary`, `task-completion`, `leave-summary`, `reimbursement-summary`, `customer-coverage`.
- **Error responses**: `401`, `403`, `500`.

#### 6.6.2 `GET /api/reports/ready/:templateId/preview`
- **Who can call**: `super_admin`, `admin`, `manager` (`reports:view`, subtree-scoped). Header: `Authorization: Bearer <JWT>`.
- **Query parameters** (all optional): `dateFrom` (`YYYY-MM-DD`, default today − 14 days), `dateTo` (`YYYY-MM-DD`, default today), `branchId`, `departmentId`, `userId`.
- **Success response (`200 OK`)**:
  ```json
  {
    "template": { "id": "daily-tracking", "title": "Daily Tracking & Distance", "category": "Tracking", "description": "..." },
    "dateFrom": "2026-11-29",
    "dateTo": "2026-12-13",
    "rowCount": 4,
    "columns": ["Date", "Employee", "Distance (km)", "Waiting (min)", "GPS Gap (min)", "Mock Points", "Battery %"],
    "rows": [["2026-12-13", "Arjun Nair", 24.6, 16, 22, 0, 48]]
  }
  ```
- **Error responses**: `401`, `403`, `404` (`Report template not found.`), `500`.

#### 6.6.3 `GET /api/reports/ready/:templateId/export.csv`
- **Who can call**: `super_admin`, `admin`, `manager` (`reports:export`, subtree-scoped). Header: `Authorization: Bearer <JWT>`.
- **Query parameters**: Same as `6.6.2` (`dateFrom`, `dateTo`, `branchId`, `departmentId`, `userId`).
- **Success response (`200 OK`)**: `Content-Type: text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="fieldtrack-<templateId>-<dateFrom>-to-<dateTo>.csv"`.
- **Error responses**: `401`, `403`, `404`, `500`.

#### 6.6.4 `GET /api/reports/subscriptions`
- **Who can call**: `super_admin`, `admin`, `manager` (`reports:view`; managers see only subscriptions they created). Header: `Authorization: Bearer <JWT>`.
- **Success response (`200 OK`)**:
  ```json
  {
    "data": [
      {
        "_id": "675c1a2b3c4d5e6f7a8b9sub1",
        "companyId": "675c1a2b3c4d5e6f7a8b9c00",
        "createdBy": "675c1a2b3c4d5e6f7a8b9c01",
        "templateId": "daily-attendance",
        "name": "Daily Attendance Summary (daily)",
        "frequency": "daily",
        "time": "08:00",
        "recipients": ["ops@fieldtrack.demo"],
        "filters": { "branchId": "675c1a2b3c4d5e6f7a8b9b01" },
        "active": true,
        "lastRunAt": null,
        "nextRunAt": "2026-12-14T08:00:00.000Z",
        "createdAt": "2026-12-13T05:00:00.000Z",
        "updatedAt": "2026-12-13T05:00:00.000Z"
      }
    ],
    "smtpConfigured": false
  }
  ```
  Nullable fields: `lastRunAt`.
- **Error responses**: `401`, `403`, `500`.

#### 6.6.5 `POST /api/reports/subscriptions`
- **Who can call**: `super_admin`, `admin`, `manager` (`reports:create`). Header: `Authorization: Bearer <JWT>`.
- **Request body** (`application/json`):
  - `templateId`: one of the 8 template IDs (req)
  - `name`: `string` (opt, min 2, max 120; auto-generated `"<Title> (<frequency>)"` if omitted)
  - `frequency`: `'daily' | 'weekly' | 'monthly'` (req)
  - `time`: `string` (`HH:mm`, default `"08:00"`)
  - `recipients`: `string[]` (valid emails, opt, default `[]`)
  - `filters`: `{ branchId?: string, departmentId?: string, userIds?: string[] }` (opt, default `{}`)
- **Success response (`201 Created`)**: `{ "subscription": ReportSubscriptionDoc, "smtpConfigured": false }`.
- **Error responses**: `400`, `401`, `403`, `500`.
- **Side effects**: Schedules `nextRunAt` for 60-second background job; writes `subscribe` `AuditLog`.

#### 6.6.6 `POST /api/reports/subscriptions/:id/run`
- **Who can call**: `super_admin`, `admin`, `manager` (`reports:create`; managers can only run their own subscriptions). Header: `Authorization: Bearer <JWT>`.
- **Request body**: None.
- **Success response (`201 Created`)**:
  ```json
  {
    "report": {
      "_id": "675c1a2b3c4d5e6f7a8b9gr1",
      "companyId": "675c1a2b3c4d5e6f7a8b9c00",
      "subscriptionId": "675c1a2b3c4d5e6f7a8b9sub1",
      "templateId": "daily-attendance",
      "title": "Daily Attendance Summary (daily)",
      "dateFrom": "2026-12-12",
      "dateTo": "2026-12-13",
      "rowCount": 6,
      "fileName": "report-daily-attendance-1765601234567-a1b2c3d4e5f6.csv",
      "downloadUrl": "/uploads/report-daily-attendance-1765601234567-a1b2c3d4e5f6.csv",
      "generatedBy": "675c1a2b3c4d5e6f7a8b9c01",
      "emailStatus": "not-configured",
      "emailRecipients": ["ops@fieldtrack.demo"],
      "createdAt": "2026-12-13T08:00:00.000Z",
      "updatedAt": "2026-12-13T08:00:00.000Z"
    },
    "smtpConfigured": false
  }
  ```
  `emailStatus` values: `'not-configured' | 'sent' | 'skipped'`. Nullable: `subscriptionId`.
- **Error responses**: `401`, `403` (`Cannot run another user subscription.`), `404` (`Subscription not found.`), `500`.
- **Side effects**: Saves CSV to `uploads/`, updates `lastRunAt` & `nextRunAt`, notifies `sub.createdBy` (`report-generated`), writes `generate-report` `AuditLog`.

#### 6.6.7 `DELETE /api/reports/subscriptions/:id`
- **Who can call**: `super_admin`, `admin` (`reports:delete` — managers receive `403`). Header: `Authorization: Bearer <JWT>`.
- **Success response (`200 OK`)**: `{ "deleted": true }`.
- **Error responses**: `401`, `403`, `404`, `500`.

#### 6.6.8 `GET /api/reports/generated`
- **Who can call**: `super_admin`, `admin`, `manager` (`reports:view`; managers see only reports they generated). Header: `Authorization: Bearer <JWT>`.
- **Success response (`200 OK`)**: `{ "data": GeneratedReportDoc[], "smtpConfigured": false }`.
- **Error responses**: `401`, `403`, `500`.

---

### 6.7 Form Builder — Admin (6 Endpoints) — `server/routes/readyReportsForms.ts`

#### 6.7.1 `GET /api/forms`
- **Who can call**: `super_admin`, `admin`, `manager` (`forms:view`; `submissionsCount` is subtree-scoped). Header: `Authorization: Bearer <JWT>`.
- **Success response (`200 OK`)**:
  ```json
  {
    "data": [
      {
        "_id": "675c1a2b3c4d5e6f7a8b9fm1",
        "companyId": "675c1a2b3c4d5e6f7a8b9c00",
        "name": "Retail Shelf Audit",
        "description": "Capture display compliance, photos, and store manager sign-off.",
        "fields": [
          { "id": "store_code", "type": "text", "label": "Store Code", "placeholder": "e.g. BLR-102", "required": true },
          { "id": "customer_rating", "type": "rating", "label": "Display Rating (1-5)", "required": true },
          { "id": "visit_outcome", "type": "dropdown", "label": "Outcome", "required": true, "options": ["Order Confirmed", "Follow-up Needed", "No Requirement"] },
          { "id": "site_photo", "type": "photo", "label": "Shelf Photo", "required": false },
          { "id": "customer_signature", "type": "signature", "label": "Customer Signature", "required": false }
        ],
        "assignedRoles": ["employee", "manager"],
        "status": "active",
        "createdBy": "675c1a2b3c4d5e6f7a8b9c01",
        "createdAt": "2026-12-01T06:00:00.000Z",
        "updatedAt": "2026-12-01T06:00:00.000Z",
        "submissionsCount": 3
      }
    ]
  }
  ```
  Field `type` enum (10 types): `'text' | 'number' | 'date' | 'dropdown' | 'radio' | 'checkbox' | 'photo' | 'signature' | 'location' | 'rating'`.
- **Error responses**: `401`, `403`, `500`.

#### 6.7.2 `POST /api/forms`
- **Who can call**: `super_admin`, `admin` (`forms:create`). Header: `Authorization: Bearer <JWT>`.
- **Request body** (`application/json`):
  - `name`: `string` (req, min 2, max 140)
  - `description`: `string` (opt, max 600, default `""`)
  - `fields`: `FormFieldDefinition[]` (req, min 1; each `{ id: 1..60, type: <10-value enum>, label: 1..140, placeholder?: max 160, required?: bool default false, options?: string[] }`)
  - `assignedRoles`: `Role[]` (opt, default `['employee', 'manager']`)
  - `status`: `'active' | 'draft' | 'archived'` (opt, default `'active'`)
- **Success response (`201 Created`)**: `{ "form": FormTemplateDoc }`.
- **Error responses**: `400`, `401`, `403`, `500`.
- **Side effects**: Writes `create` `AuditLog`.

#### 6.7.3 `PUT /api/forms/:id`
- **Who can call**: `super_admin`, `admin` (`forms:edit`). Header: `Authorization: Bearer <JWT>`.
- **Request body** (`application/json`): Partial of `6.7.2`.
- **Success response (`200 OK`)**: `{ "form": FormTemplateDoc }`.
- **Error responses**: `400`, `401`, `403`, `404` (`Form template not found.`), `500`.
- **Side effects**: Writes `update` `AuditLog`.

#### 6.7.4 `DELETE /api/forms/:id`
- **Who can call**: `super_admin`, `admin` (`forms:delete`). Header: `Authorization: Bearer <JWT>`.
- **Success response (`200 OK`)**: `{ "deleted": true }`.
- **Error responses**: `401`, `403`, `404`, `500`.
- **Side effects**: Hard-deletes template; writes `delete` `AuditLog`.

#### 6.7.5 `GET /api/forms/:id/submissions`
- **Who can call**: `super_admin`, `admin`, `manager` (`forms:view`, subtree-scoped). Header: `Authorization: Bearer <JWT>`.
- **Success response (`200 OK`)**:
  ```json
  {
    "form": { "...FormTemplateDoc..." },
    "data": [
      {
        "_id": "675c1a2b3c4d5e6f7a8b9fs1",
        "companyId": "675c1a2b3c4d5e6f7a8b9c00",
        "formId": "675c1a2b3c4d5e6f7a8b9fm1",
        "userId": "675c1a2b3c4d5e6f7a8b9c11",
        "visitId": "675c1a2b3c4d5e6f7a8b9v01",
        "answers": {
          "store_code": "BLR-102",
          "customer_rating": 5,
          "site_photo": "/uploads/form-1765600000000-abcdef1234567890.jpg",
          "customer_signature": "/uploads/sig-1765600000001-1234567890abcdef.png"
        },
        "location": { "lat": 12.9784, "lng": 77.6408, "address": "Indiranagar" },
        "submittedAt": "2026-12-13T05:25:00.000Z",
        "createdAt": "2026-12-13T05:25:00.000Z",
        "updatedAt": "2026-12-13T05:25:00.000Z",
        "employeeName": "Arjun Nair",
        "employeeCode": "FT-101"
      }
    ]
  }
  ```
  Nullable fields: `visitId`, `location`.
- **Error responses**: `401`, `403`, `404` (`Form template not found.`), `500`.

#### 6.7.6 `GET /api/forms/:id/submissions/export.csv`
- **Who can call**: `super_admin`, `admin`, `manager` (`forms:export`, subtree-scoped). Header: `Authorization: Bearer <JWT>`.
- **Success response (`200 OK`)**: `Content-Type: text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="fieldtrack-form-<formId>-submissions.csv"`.
- **Error responses**: `401`, `403`, `404`, `500`.

---

## 7. Mobile Phase 1 (9 Endpoints)

Source: `server/routes/mobile.ts` (mounted at `/api/mobile`). All routes except `/login` require `Authorization: Bearer <JWT>` (any active role: `employee`, `manager`, `admin`, `super_admin`).

### 7.1 `POST /api/mobile/login`
- **Who can call**: `public` — works for **ALL active roles** (`employee`, `manager`, `admin`, `super_admin`). Rate-limited (`60 req / 15 min`).
- **Query parameters**: None.
- **Request body** (`application/json`):
  - `identifier` (or alias `phone` / `email`): `string` (required, trimmed, min 3 — matches normalized `user.phone` across formats like `9410460640`, `+919410460640`, `+91 94104-60640`, `09410460640` OR case-insensitive `user.email`)
  - `password`: `string` (required, min 1)
- **Success response (`200 OK`)**:
  ```json
  {
    "token": "<jwt>",
    "user": { "...SanitizedUser..." },
    "config": {
      "attendanceMethod": "location-restricted",
      "attendanceLocation": { "lat": 12.9716, "lng": 77.5946, "radiusMeters": 300 },
      "attendanceLocationId": null,
      "workStartTime": "09:00",
      "workEndTime": "18:00",
      "workDays": [1, 2, 3, 4, 5, 6],
      "trackingEnabled": true,
      "trackingStartTime": "09:00",
      "trackingEndTime": "18:30",
      "trackingMode": "interval",
      "trackingIntervalSeconds": 60,
      "offlineTrackingAllowed": true
    },
    "companyFeatureSwitches": {
      "tracking": true,
      "visits": true,
      "photoProof": true,
      "tasks": true,
      "employeeCanCreateTasks": true,
      "employeeCanAddCustomers": true
    },
    "companyTimezone": "Asia/Kolkata",
    "branch": {
      "_id": "675c1a2b3c4d5e6f7a8b9b01",
      "companyId": "675c1a2b3c4d5e6f7a8b9c00",
      "name": "Bengaluru Central Hub",
      "address": "42 MG Road, Ashok Nagar, Bengaluru 560001",
      "latitude": 12.9716,
      "longitude": 77.5946,
      "radiusMeters": 300,
      "workStartTime": "09:00",
      "workEndTime": "18:00",
      "workDays": [1, 2, 3, 4, 5, 6],
      "timezone": "Asia/Kolkata",
      "createdAt": "2026-12-13T03:00:00.000Z",
      "updatedAt": "2026-12-13T03:00:00.000Z"
    }
  }
  ```
  Nullable fields: `companyFeatureSwitches`, `branch`.
- **Error responses**:
  - `400`: `{"error": "Phone and password are required."}`
  - `401`: `{"error": "Invalid phone or password."}`
  - `403`: `{"error": "Account is <status>."}`
  - `429`: `{"error": "Too many mobile login attempts. Please try again later."}`
  - `500`: `{"error": "Internal server error."}`
- **Side effects**: None. Android should inspect `user.deviceSetupStatus` (`pending` | `active` | `reset-requested`) and `user.deviceId` to route to Device PIN registration or pending-approval screen.

### 7.2 `GET /api/mobile/config`
- **Who can call**: `employee`, `manager`, `admin`, `super_admin`. Header: `Authorization: Bearer <JWT>`.
- **Query parameters**: None.
- **Success response (`200 OK`)**:
  ```json
  {
    "config": { "...UserConfig..." },
    "deviceSetupStatus": "active",
    "deviceId": "AND-ARJUN-01",
    "companyFeatureSwitches": {
      "tracking": true,
      "visits": true,
      "photoProof": true,
      "tasks": true,
      "employeeCanCreateTasks": true,
      "employeeCanAddCustomers": true
    },
    "companyTimezone": "Asia/Kolkata",
    "branch": { "...BranchDoc or null..." }
  }
  ```
  Nullable fields: `deviceId`, `companyFeatureSwitches`, `branch`.
- **Error responses**: `401`, `403`, `500`.
- **Side effects**: None. Call on app resume to refresh server-updated tracking intervals, feature flags, and device approval status.

### 7.3 `POST /api/mobile/device/register`
- **Who can call**: `employee`, `manager`, `admin`, `super_admin`. Header: `Authorization: Bearer <JWT>`.
- **Request body** (`application/json`):
  - `deviceId`: `string` (required, trimmed, min 3, max 128 — e.g. Android `ANDROID_ID` or installation UUID)
  - `devicePin`: `string` (required, regex `/^\d{4,6}$/`)
- **Success response (`200 OK`)** — First-time bind (`user.deviceId === null`) OR same device re-registering (`user.deviceId === deviceId`):
  ```json
  {
    "bound": true,
    "deviceSetupStatus": "active",
    "deviceId": "AND-KABIR-05",
    "user": { "...SanitizedUser (deviceSetupStatus: active, deviceId: AND-KABIR-05)..." }
  }
  ```
- **Error responses**:
  - `400`: `{"error": "Valid deviceId and 4-6 digit devicePin are required."}` or `{"error": "No device PIN configured. Ask your administrator to generate one."}`
  - `401`: `{"error": "Invalid device PIN."}` (or invalid JWT)
  - `403`: Inactive/suspended account
  - `409` (**Different device takeover blocked**):
    ```json
    {
      "bound": false,
      "deviceSetupStatus": "reset-requested",
      "error": "Account is already bound to another device. A device change request has been sent to your administrator for approval."
    }
    ```
  - `500`: `{"error": "Internal server error."}`
- **Side effects**:
  - On `200`: Binds `deviceId`, clears `pendingDeviceId`, sets `deviceSetupStatus: "active"`.
  - On `409`: Sets `pendingDeviceId = deviceId`, `deviceSetupStatus: "reset-requested"`, and sends `device-pin-request` notification to admins + reporting manager.

### 7.4 `POST /api/mobile/attendance/in`
- **Who can call**: `employee`, `manager`, `admin`, `super_admin`. Header: `Authorization: Bearer <JWT>`.
- **Request body** (`application/json`):
  - `planNote`: `string` (optional, trimmed, max 500, default `""`)
  - `time`: `string` (optional ISO-8601 datetime with timezone/Z; defaults to server `new Date().toISOString()`)
  - `location`: `object` (required): `{ "lat": number (-90..90), "lng": number (-180..180), "address"?: string (max 300) }`
  - `batteryLevel`: `number | null` (optional, `0..100`)
- **Success response (`201 Created`)**:
  ```json
  {
    "attendanceDay": {
      "_id": "675c1a2b3c4d5e6f7a8b9a05",
      "companyId": "675c1a2b3c4d5e6f7a8b9c00",
      "userId": "675c1a2b3c4d5e6f7a8b9c15",
      "date": "2026-12-13",
      "planNote": "Whitefield installation visits",
      "inTime": "2026-12-13T03:35:00.000Z",
      "inLocation": { "lat": 12.9698, "lng": 77.75, "address": "Whitefield Depot" },
      "outTime": null,
      "outLocation": null,
      "endNote": "",
      "status": "present",
      "lateByMinutes": 5,
      "earlyByMinutes": 0,
      "totalWorkMinutes": 0,
      "totalDistanceKm": 0,
      "checkinCount": 0,
      "waitingMinutes": 0,
      "locationGapMinutes": 0,
      "mockLocationCount": 0,
      "lastLocationAt": "2026-12-13T03:35:00.000Z",
      "lastLocation": { "lat": 12.9698, "lng": 77.75, "address": "Whitefield Depot" },
      "lastBatteryLevel": 95,
      "createdAt": "2026-12-13T03:35:00.000Z",
      "updatedAt": "2026-12-13T03:35:00.000Z"
    }
  }
  ```
  Nullable fields on `AttendanceDayDoc`: `inTime`, `inLocation`, `outTime`, `outLocation`, `lastLocationAt`, `lastLocation`, `lastBatteryLevel`.
- **Error responses**:
  - `400` (Validation): `{"error": "Invalid attendance IN payload", "details": { "formErrors": [], "fieldErrors": { ... } }}` (also logged server-side with `endpoint`, `userId`, and `fieldErrors`, never secrets)
  - `400` (**Missing geofence coordinates/radius** when `config.attendanceMethod === 'location-restricted'`):
    ```json
    {
      "error": "No valid attendance geofence coordinates/radius configured for your account or branch. Ask your administrator to set a branch/location pin.",
      "code": "MISSING_ATTENDANCE_GEOFENCE"
    }
    ```
  - `400` (**Outside geofence** when `config.attendanceMethod === 'location-restricted'`):
    ```json
    {
      "error": "Outside allowed attendance radius: you are 842m away (allowed: 250m).",
      "code": "OUTSIDE_GEOFENCE",
      "distanceMeters": 842,
      "allowedRadiusMeters": 250
    }
    ```
    Geofence resolution order: `user.config.attendanceLocation` -> `locations[user.config.attendanceLocationId]` -> `branches[user.branchId]`.
  - `401`, `403`
  - `409` (Double IN): `{"error": "Attendance IN already marked for 2026-12-13 at 2026-12-13T03:35:00.000Z. Double IN is not allowed."}`
  - `500`.
- **Side effects**:
  1. Creates (or updates pre-existing leave/empty row for date) `AttendanceDay` with `status: "present"` and server-computed `lateByMinutes`.
  2. Inserts initial `LocationPoint` with `clientPointId: "in-<attendanceDayId>"`, `accuracyMeters: 10`, `speedKmh: 0`, `isMock: false`, `source: "gps"`.
  3. If `lateByMinutes > 0`, creates `attendance` notification for admins + reporting manager.
  4. **Important**: Server does NOT currently block Attendance IN if `deviceSetupStatus !== 'active'` — Android must enforce device-binding gate client-side.

### 7.5 `POST /api/mobile/attendance/out`
- **Who can call**: `employee`, `manager`, `admin`, `super_admin`. Header: `Authorization: Bearer <JWT>`.
- **Request body** (`application/json`):
  - `endNote`: `string` (optional, trimmed, max 500, default `""`)
  - `time`: `string` (optional ISO-8601 datetime; defaults to server now)
  - `location`: `object` (required): `{ "lat": number (-90..90), "lng": number (-180..180), "address"?: string (max 300) }`
  - `batteryLevel`: `number | null` (optional, `0..100`)
- **Success response (`200 OK`)**:
  ```json
  {
    "attendanceDay": { "...updated AttendanceDayDoc with outTime, outLocation, earlyByMinutes, totalWorkMinutes, totalDistanceKm..." },
    "computation": {
      "totalDistanceKm": 19.84,
      "validPointCount": 42,
      "totalPointCount": 42,
      "waitingMinutes": 12,
      "locationGapMinutes": 0,
      "mockLocationCount": 0
    }
  }
  ```
- **Error responses**:
  - `400`: `{"error": "Invalid attendance OUT payload", "details": {...}}` or `{"error": "No active IN attendance found for 2026-12-13."}`
  - `401`, `403`
  - `409`: `{"error": "Attendance OUT already recorded for 2026-12-13."}`
  - `500`.
- **Side effects**: Inserts OUT `LocationPoint` (`clientPointId: "out-<attendanceDayId>"`), computes `earlyByMinutes`, recomputes full day route distance/gaps/waiting/work minutes on `AttendanceDay`.

### 7.6 `POST /api/mobile/visits/checkin`
- **Who can call**: `employee`, `manager`, `admin`, `super_admin`. Header: `Authorization: Bearer <JWT>`.
- **Content-Type**: **`multipart/form-data`** (recommended when sending photo; file field name = **`photo`**, single JPEG/PNG/WebP max `5MB`) OR **`application/json`** (without photo).
- **Request fields** (multipart text parts OR JSON fields):
  - `photo`: file (optional, `image/jpeg | image/jpg | image/png | image/webp`, max `5MB`)
  - `customerId`: `string | null` (optional; validated against company)
  - `locationId`: `string | null` (optional; validated against company)
  - `taskId`: `string | null` (optional)
  - `customerName`: `string` (optional if `customerId` or `locationId` resolves a name; otherwise required, min 2, max 160)
  - `eventType`: `'visit' | 'meeting' | 'campaign' | 'delivery' | 'service' | 'other'` (optional, default `'visit'`)
  - `peopleMetCount`: `integer` (optional, coerced from string in multipart, `0..500`, default `1`)
  - `notes`: `string` (optional, trimmed, max 1000, default `""`)
  - `time`: `string` (optional ISO-8601 datetime; defaults to server now)
  - `requiresApproval`: `boolean | 'true' | 'false'` (optional; `'true'`/`true` sets `approvalStatus: 'pending'`, else `'not-required'`)
  - **Location** (required — pass EITHER `location` JSON string `'{"lat":12.9784,"lng":77.6408,"address":"..."}'` / JSON object, OR flat fields `lat` + `lng` + optional `address`):
    - `location.lat`: `-90..90`, `location.lng`: `-180..180`, `location.address`: optional max 300.
- **Success response (`201 Created`)**:
  ```json
  {
    "visit": {
      "_id": "675c1a2b3c4d5e6f7a8b9v10",
      "companyId": "675c1a2b3c4d5e6f7a8b9c00",
      "userId": "675c1a2b3c4d5e6f7a8b9c15",
      "attendanceDayId": "675c1a2b3c4d5e6f7a8b9a05",
      "customerId": "675c1a2b3c4d5e6f7a8b9cu1",
      "locationId": null,
      "taskId": null,
      "customerName": "Orion Retail Hub",
      "checkinTime": "2026-12-13T05:00:00.000Z",
      "checkinLocation": { "lat": 12.9784, "lng": 77.6408, "address": "Indiranagar" },
      "checkoutTime": null,
      "checkoutLocation": null,
      "eventType": "visit",
      "peopleMetCount": 2,
      "notes": "Quarterly stock check",
      "photoUrl": "/uploads/visit-1765602000000-a1b2c3d4e5f67890.jpg",
      "status": "ongoing",
      "durationMinutes": 0,
      "distanceFromPreviousKm": 5.12,
      "geofenceFlagged": false,
      "geofenceDistanceMeters": 28,
      "approvalStatus": "not-required",
      "approvedBy": null,
      "createdAt": "2026-12-13T05:00:00.000Z",
      "updatedAt": "2026-12-13T05:00:00.000Z"
    }
  }
  ```
  Nullable fields on `VisitDoc`: `customerId`, `locationId`, `taskId`, `checkoutTime`, `checkoutLocation`, `photoUrl`, `geofenceDistanceMeters`, `approvedBy`.
- **Error responses**:
  - `400`: `{"error": "Invalid visit check-in payload", "details": {...}}`, `{"error": "Invalid customerId for this company."}`, `{"error": "Invalid locationId for this company."}`, `{"error": "customerName, customerId, or locationId is required."}`, `{"error": "You must mark attendance IN before checking in to a visit."}`, or Multer size/MIME `400`.
  - `401`, `403`, `500`.
- **Side effects**:
  1. Checks geofence against linked customer (if `latitude`/`longitude` non-null, default radius `150m`) or linked location (default `150m`). Does **NOT** reject out-of-geofence check-ins — sets `geofenceFlagged: true` and `geofenceDistanceMeters`.
  2. Recomputes `AttendanceDay` totals (`checkinCount` incremented).
  3. Notifies admins + reporting manager with `visit-geofence-flag` (if flagged) or `checkin`.

### 7.7 `POST /api/mobile/visits/:id/checkout`
- **Who can call**: `employee`, `manager`, `admin`, `super_admin` (visit owner only). Header: `Authorization: Bearer <JWT>`.
- **Content-Type**: **`multipart/form-data`** (file field = **`photo`**, single JPEG/PNG/WebP max `5MB`) OR **`application/json`**.
- **Request fields** (all optional):
  - `photo`: file (replaces `visit.photoUrl` if uploaded)
  - `eventType`: `'visit' | 'meeting' | 'campaign' | 'delivery' | 'service' | 'other'`
  - `peopleMetCount`: `integer` (`0..500`, coerced)
  - `notes`: `string` (trimmed, max 1000)
  - `time`: `string` (ISO-8601 datetime; defaults to server now)
  - `location` (JSON string/object) OR flat `lat` + `lng` + optional `address` (defaults to `visit.checkinLocation` if omitted)
- **Success response (`200 OK`)**: `{ "visit": VisitDoc (status: "completed", checkoutTime, checkoutLocation, durationMinutes >= 1) }`.
- **Error responses**:
  - `400`: `{"error": "Invalid visit checkout payload", "details": {...}}` or Multer MIME/field error
  - `401`, `403`
  - `404`: `{"error": "Visit not found."}`
  - `409`: `{"error": "Visit has already been checked out."}`
  - `413`: `{"error": "Uploaded file exceeds maximum allowed size (5MB).", "code": "FILE_TOO_LARGE", "maxSizeBytes": 5242880}`
  - `500`.
- **Side effects**:
  1. Marks visit `completed`, computes `durationMinutes` (min `1`), recomputes `AttendanceDay` totals.
  2. Updates linked `customer.lastVisitAt` and increments `customer.totalVisits` by 1.
  3. Sends `checkout` notification to admins + reporting manager.

### 7.8 `POST /api/mobile/locations/batch`
- **Who can call**: `employee`, `manager`, `admin`, `super_admin`. Header: `Authorization: Bearer <JWT>`.
- **Request body** (`application/json`):
  - `points`: `array` (required, **min 1, max 500** items). Each item:
    - `clientPointId`: `string` (required, trimmed, min 1, max 120 — unique per user for idempotency)
    - `timestamp`: `string` (required, ISO-8601 datetime with offset/Z)
    - `latitude`: `number` (required, `-90..90`)
    - `longitude`: `number` (required, `-180..180`)
    - `accuracyMeters`: `number` (optional, `0..50000`, default `12`)
    - `speedKmh`: `number` (optional, `0..500`, default `0`)
    - `batteryLevel`: `number | null` (optional, `0..100`, default `null`)
    - `isMock`: `boolean` (optional, default `false`)
    - `source`: `'gps' | 'network' | 'manual'` (optional, default `'gps'`)
- **Success response (`200 OK`)**:
  ```json
  {
    "accepted": 12,
    "duplicates": 2,
    "mockFlagged": 0,
    "totalDistanceKm": 14.32,
    "locationGapMinutes": 0
  }
  ```
- **Error responses**:
  - `400`: `{"error": "Invalid location batch", "details": {...}}` (e.g. empty array, >500 points, invalid timestamp/coords)
  - `401`, `403`, `500`.
- **Side effects**:
  1. Skips duplicate `clientPointId`s (increments `duplicates`).
  2. **Silently drops** any point whose `timestamp` date has no `AttendanceDay` row for the user.
  3. Recomputes `AttendanceDay` route totals (`totalDistanceKm`, `waitingMinutes`, `locationGapMinutes`, `mockLocationCount`, `lastLocation`, `lastLocationAt`, `lastBatteryLevel`).
  4. Sends `location-gap` notification if `locationGapMinutes` increased.
  5. Sends `mock-location` notification if `newMockCount > 0`.

### 7.9 `GET /api/mobile/me/today`
- **Who can call**: `employee`, `manager`, `admin`, `super_admin`. Header: `Authorization: Bearer <JWT>`.
- **Query parameters**: None (uses today's date in `company.timezone`).
- **Success response (`200 OK`)** — **Case A: Not started today (`status: "not-started"`)**:
  ```json
  {
    "date": "2026-12-13",
    "status": "not-started",
    "elapsedMinutes": 0,
    "totalDistanceKm": 0,
    "visits": [],
    "syncState": { "pointCount": 0, "lastLocationAt": null }
  }
  ```
  *(Note: `attendanceDay` is omitted when `not-started`, and `syncState` only has `pointCount` and `lastLocationAt`.)*
- **Success response (`200 OK`)** — **Case B: Active (`"active"`) or Checked Out (`"checked-out"`)**:
  ```json
  {
    "date": "2026-12-13",
    "status": "active",
    "attendanceDay": { "...AttendanceDayDoc..." },
    "elapsedMinutes": 145,
    "totalDistanceKm": 14.32,
    "visits": [ "...VisitDoc[]..." ],
    "syncState": {
      "pointCount": 24,
      "lastLocationAt": "2026-12-13T06:00:00.000Z",
      "mockLocationCount": 0,
      "locationGapMinutes": 0
    }
  }
  ```
  *(Note: `status` is `'checked-out'` if `day.outTime` is truthy, else `'active'` — even if `day.status === 'leave'` and `inTime === null`! Check `attendanceDay.inTime` on Android if an employee has an approved leave record for today.)*
- **Error responses**: `401`, `403`, `500`.

---

## 8. Mobile Phase 2 (19 Endpoints)

Source: `server/routes/mobilePhase2.ts` (mounted at `/api/mobile`). All 19 routes require `Authorization: Bearer <JWT>` and work for any active authenticated role (`employee`, `manager`, `admin`, `super_admin`), scoped strictly to `req.currentUser` and `req.currentUser.companyId`.

### 8.1 Mobile Tasks (4 Endpoints)

#### 8.1.1 `GET /api/mobile/tasks`
- **Who can call**: `employee`, `manager`, `admin`, `super_admin` (returns tasks where `assignedTo === currentUser._id`). Header: `Authorization: Bearer <JWT>`.
- **Query parameters** (all optional):
  - `date`: `YYYY-MM-DD` (exact match on `dueDate`)
  - `status`: `'pending' | 'in-progress' | 'completed' | 'cancelled'`
  - `priority`: `'low' | 'medium' | 'high'`
- **Success response (`200 OK`)**:
  ```json
  {
    "data": [
      {
        "_id": "675c1a2b3c4d5e6f7a8b9t01",
        "companyId": "675c1a2b3c4d5e6f7a8b9c00",
        "title": "Q4 Stock Audit at Orion Retail",
        "description": "Verify end-cap display and SKU count",
        "taskType": "visit",
        "assignedTo": "675c1a2b3c4d5e6f7a8b9c11",
        "assignedBy": "675c1a2b3c4d5e6f7a8b9c02",
        "customerId": "675c1a2b3c4d5e6f7a8b9cu1",
        "locationId": null,
        "dueDate": "2026-12-13",
        "dueTime": "14:00",
        "reminderMinutesBefore": 30,
        "repeat": "weekly",
        "priority": "high",
        "status": "pending",
        "completedAt": null,
        "completionNote": "",
        "completionPhotoUrl": null,
        "visitId": null,
        "overdueNotifiedDate": null,
        "history": [
          { "at": "2026-12-13T03:10:00.000Z", "actorId": "...", "actorName": "Priya Menon", "action": "created", "note": "..." }
        ],
        "createdAt": "2026-12-13T03:10:00.000Z",
        "updatedAt": "2026-12-13T03:10:00.000Z",
        "customerName": "Orion Retail Hub",
        "locationName": null
      }
    ]
  }
  ```
  Sorted by `dueDate` asc then `dueTime` asc. Nullable fields: `customerId`, `locationId`, `completedAt`, `completionPhotoUrl`, `visitId`, `overdueNotifiedDate`, `customerName`, `locationName`.
- **Error responses**: `401`, `403`, `500`.
- **Side effects**: Lazily triggers `checkAndNotifyOverdueTasks(companyId, timezone)`.

#### 8.1.2 `POST /api/mobile/tasks`
- **Who can call**: `employee`, `manager`, `admin`, `super_admin` (only if `company.featureSwitches.employeeCanCreateTasks !== false`). Header: `Authorization: Bearer <JWT>`.
- **Request body** (`application/json`):
  - `title`: `string` (req, min 2, max 160)
  - `description`: `string` (opt, max 1500, default `""`)
  - `taskType`: `string` (opt, min 2, max 60, default `"visit"`)
  - `customerId`: `string | null` (opt, default `null`)
  - `locationId`: `string | null` (opt, default `null`)
  - `dueDate`: `string` (req, `YYYY-MM-DD`)
  - `dueTime`: `string` (opt, `HH:mm`, default `"17:00"`)
  - `reminderMinutesBefore`: `int` (opt, coerced, `0..1440`, default `30`)
  - `repeat`: `'none' | 'daily' | 'weekly' | 'monthly'` (opt, default `'none'`)
  - `priority`: `'low' | 'medium' | 'high'` (opt, default `'medium'`)
- **Success response (`201 Created`)**: `{ "task": TaskDoc (assignedTo: self, assignedBy: self, status: "pending") }`.
- **Error responses**: `400` (`Invalid task payload`, `Invalid customerId for this company.`, `Invalid locationId for this company.`), `401`, `403` (`Company policy does not allow employees to create tasks.`), `500`.
- **Side effects**: Creates self-assigned task with initial history entry `"Self-created via mobile app"`.

#### 8.1.3 `POST /api/mobile/tasks/:id/start`
- **Who can call**: `employee`, `manager`, `admin`, `super_admin` (task assignee only). Header: `Authorization: Bearer <JWT>`.
- **Request body**: None.
- **Success response (`200 OK`)**: `{ "task": TaskDoc (status: "in-progress") }`.
- **Error responses**: `401`, `403`, `404` (`Task not found.`), `409` (`Cannot start a task that is already <status>.`), `500`.
- **Side effects**: Sets `status: "in-progress"` and appends `"started"` history entry.

#### 8.1.4 `POST /api/mobile/tasks/:id/complete`
- **Who can call**: `employee`, `manager`, `admin`, `super_admin` (task assignee only). Header: `Authorization: Bearer <JWT>`.
- **Content-Type**: **`multipart/form-data`** (file field = **`photo`**, single JPEG/PNG/WebP max `5MB`) OR **`application/json`**.
- **Request fields** (all optional):
  - `photo`: file (saved with prefix `task-...`)
  - `completionNote` OR `note`: `string` (trimmed, max 1500; `completionNote` takes precedence over `note`)
  - `location` (JSON string/object `{ lat, lng, address? }`) OR flat `lat` + `lng` + optional `address`
- **Success response (`200 OK`)**:
  ```json
  {
    "task": { "...completed TaskDoc (status: 'completed', completedAt, completionNote, completionPhotoUrl, visitId)..." },
    "nextOccurrence": { "...newly spawned pending TaskDoc if repeat !== 'none', else null..." },
    "visit": { "...linked VisitDoc created/closed if customerId/locationId & AttendanceDay existed, else null..." }
  }
  ```
  Nullable top-level fields: `nextOccurrence`, `visit`.
- **Error responses**: `400` (Multer size/MIME error), `401`, `403`, `404` (`Task not found.`), `409` (`Task is already completed.` / `Cancelled task cannot be completed.`), `500`.
- **Side effects**:
  1. Marks task `completed`, saves `completionPhotoUrl`.
  2. If `task.customerId` or `task.locationId` is set AND user has clocked IN today:
     - Closes matching ongoing visit (by `taskId` or `customerId`), OR if none is ongoing and `location` was sent, creates a completed `Visit` (`durationMinutes: 15`, geofence-checked against customer if coords exist) and increments `attendanceDay.checkinCount`.
     - If linked to a customer and a visit was created/closed, updates `customer.lastVisitAt` and `customer.totalVisits += 1`.
  3. If `task.repeat !== 'none'`, spawns the next repeating `Task` (`daily` +1d, `weekly` +7d, `monthly` +1mo clamped to month-end).
  4. Sends `task-completed` notification to admins + reporting manager.

---

### 8.2 Mobile Customers & Locations (5 Endpoints)

#### 8.2.1 `GET /api/mobile/customers`
- **Who can call**: `employee`, `manager`, `admin`, `super_admin`. Header: `Authorization: Bearer <JWT>`.
- **Visibility Rule**: Strictly scoped to `companyId` from the verified JWT. Returns **ONLY** active company customers where `assignedTo === currentUser._id` **OR** `assignedTo === null` (unassigned). Customers assigned to other employees are never returned. Sorted newest-first (`createdAt` descending).
- **Query parameters** (all optional):
  - `mine`: `'true' | 'false'` (default `'false'`. When `'true'`, returns strictly customers assigned to the caller (`assignedTo === currentUser._id`), excluding unassigned customers.)
  - `unassigned`: `'true' | 'false'` (default `'false'`. When `'true'`, returns strictly unassigned company customers (`assignedTo === null`).)
  - `search`: `string` (matches `name`, `code`, `contactPerson`, `phone`, `address`)
  - `tag`: `string` (exact case-insensitive match in `tags[]`)
- **Success response (`200 OK`)**: `{ "data": MobileCustomerDoc[] }` where each item extends `CustomerDoc` with:
  - `assignedTo`: `string | null`
  - `assignedUserId`: `string | null` (alias of `assignedTo`)
  - `unassigned`: `boolean` (`true` when `assignedTo === null`)
  - `assignmentStatus`: `'assigned' | 'unassigned'`
- **Error responses**: `401`, `403`, `500`.

#### 8.2.2 `POST /api/mobile/customers`
- **Who can call**: `employee`, `manager`, `admin`, `super_admin` (only if `company.featureSwitches.employeeCanAddCustomers !== false`). Header: `Authorization: Bearer <JWT>`.
- **Request body** (`application/json`):
  - `name`: `string` (req, min 2, max 160)
  - `code`: `string` (opt, max 40; collision-free auto-generated `CUST-010X` if empty)
  - `contactPerson`: `string` (opt, max 120, default `""`)
  - `phone`: `string` (req, min 7, max 24)
  - `email`: `string` (opt, valid email or `""`, default `""`)
  - `address`: `string` (req, min 3, max 300)
  - `latitude`: `number | null` (`-90..90`, default `null`)
  - `longitude`: `number | null` (`-180..180`, default `null`)
  - `radiusMeters`: `number` (`30..5000`, default `150`)
  - `tags`: `string[]` (items max 40, default `[]`)
  - `notes`: `string` (opt, max 1000, default `""`)
  - *(Note: `companyId` is always forced from the verified JWT; any client-sent `companyId` is ignored. The new customer appears in Admin Customers immediately.)*
- **Success response (`201 Created`)**: `{ "customer": MobileCustomerDoc (assignedTo: currentUser._id, assignedUserId: currentUser._id, unassigned: false, assignmentStatus: "assigned", status: "active") }`.
- **Error responses**: `400` (`details.fieldErrors`), `401`, `403` (`Company policy does not allow employees to add customers.`), `409` (`Customer code "CUST-..." already exists.`), `500`.

#### 8.2.3 `POST /api/mobile/customers/:id/claim`
- **Who can call**: `employee`, `manager`, `admin`, `super_admin`. Header: `Authorization: Bearer <JWT>`.
- **Purpose**: Atomically claims an **unassigned** active customer within the caller's company (`findOneAndUpdate` on `{ _id, companyId, status: 'active', assignedTo: null }` in MongoDB). Once claimed, the customer disappears from all other users' `GET /api/mobile/customers` lists and remains in the winner's list with `unassigned: false`.
- **Request body**: None.
- **Success response (`200 OK`)**: `{ "customer": MobileCustomerDoc (assignedTo: currentUser._id, assignedUserId: currentUser._id, unassigned: false, assignmentStatus: "assigned") }`.
- **Error responses**:
  - `401`, `403`
  - `404`: `{"error": "Customer not found."}` (missing, inactive, or belongs to another company)
  - `409` (**Concurrent or already claimed**):
    ```json
    {
      "error": "Customer is already assigned to a user.",
      "code": "ALREADY_ASSIGNED",
      "assignedUserId": "675c1a2b3c4d5e6f7a8b9c11"
    }
    ```
  - `500`.

#### 8.2.4 `GET /api/mobile/customers/:id/history`
- **Who can call**: `employee`, `manager`, `admin`, `super_admin`. Header: `Authorization: Bearer <JWT>`.
- **Success response (`200 OK`)**:
  ```json
  {
    "customer": { "...MobileCustomerDoc..." },
    "visits": [ "...VisitDoc[] sorted newest checkinTime first..." ]
  }
  ```
- **Error responses**: `401`, `403`, `404` (`Customer not found.`), `500`.

#### 8.2.5 `GET /api/mobile/locations`
- **Who can call**: `employee`, `manager`, `admin`, `super_admin`. Header: `Authorization: Bearer <JWT>`.
- **Query parameters**:
  - `all`: `'true' | 'false'` (optional, default `'false'`; when `'false'`, returns active locations with empty `assignedUserIds` OR containing `currentUser._id`).
- **Success response (`200 OK`)**: `{ "data": LocationDoc[] }`.
- **Error responses**: `401`, `403`, `500`.

---

### 8.3 Mobile Leave & Permission (4 Endpoints)

#### 8.3.1 `GET /api/mobile/leave/balance`
- **Who can call**: `employee`, `manager`, `admin`, `super_admin`. Header: `Authorization: Bearer <JWT>`.
- **Query parameters**: `year` (optional integer, defaults to current year).
- **Success response (`200 OK`)**:
  ```json
  {
    "year": 2026,
    "data": [
      {
        "_id": "675c1a2b3c4d5e6f7a8b9lb1",
        "companyId": "675c1a2b3c4d5e6f7a8b9c00",
        "userId": "675c1a2b3c4d5e6f7a8b9c11",
        "leaveTypeId": "675c1a2b3c4d5e6f7a8b9lt1",
        "year": 2026,
        "allotted": 12,
        "used": 1,
        "pending": 1,
        "leaveTypeName": "Casual Leave",
        "leaveTypeCode": "CL",
        "paid": true,
        "halfDayAllowed": true,
        "attachmentRequired": false,
        "available": 10,
        "createdAt": "2026-12-01T06:00:00.000Z",
        "updatedAt": "2026-12-13T06:00:00.000Z"
      }
    ],
    "leaveTypes": [ "...LeaveTypeDoc[]..." ]
  }
  ```
- **Error responses**: `401`, `403`, `500`.
- **Side effects**: Auto-initializes missing `LeaveType` defaults and `LeaveBalance` rows for the requested year.

#### 8.3.2 `POST /api/mobile/leave/apply`
- **Who can call**: `employee`, `manager`, `admin`, `super_admin`. Header: `Authorization: Bearer <JWT>`.
- **Content-Type**: **`multipart/form-data`** (file field = **`attachment`**, single JPEG/PNG/WebP/PDF max `5MB`) OR **`application/json`**.
- **Request fields**:
  - `leaveTypeId`: `string` (req, min 1)
  - `kind`: `'leave' | 'permission'` (opt, default `'leave'`; `'permission'` consumes `0` leave balance days)
  - `fromDate`: `string` (req, `YYYY-MM-DD`)
  - `toDate`: `string` (req, `YYYY-MM-DD`, must be `>= fromDate`)
  - `halfDay`: `'none' | 'first' | 'second'` (opt, default `'none'`; if not `'none'`, requires `leaveType.halfDayAllowed === true` and `fromDate === toDate` -> `daysCount = 0.5`)
  - `permissionFromTime`: `string` (opt, max 10, default `""`, e.g. `"15:00"`)
  - `permissionToTime`: `string` (opt, max 10, default `""`, e.g. `"17:00"`)
  - `reason`: `string` (req, trimmed, min 3, max 1000)
  - `attachment`: file (required if `leaveType.attachmentRequired === true`, else optional)
- **Success response (`201 Created`)**: `{ "request": LeaveRequestDoc (status: "pending") }`.
- **Error responses**:
  - `400` (Validation / rules): `Invalid leave application`, `toDate cannot be earlier than fromDate.`, `Invalid leaveTypeId for this company.`, `Half-day requests are not allowed for <name>.`, `Half-day leave must have the same fromDate and toDate.`, `<name> requires a supporting attachment.`, `No leave balance configured for this leave type.`, or Multer `400`.
  - `400` (**Insufficient balance**):
    ```json
    {
      "error": "Insufficient leave balance: requested 5 day(s), but only 2 day(s) available.",
      "code": "INSUFFICIENT_BALANCE",
      "availableDays": 2,
      "requestedDays": 5
    }
    ```
  - `401`, `403`, `500`.
- **Side effects**: Reserves `daysCount` in `leaveBalances.pending` (for `kind === 'leave'`), saves attachment with prefix `leave-...`, creates `leave-applied` notification for admins + reporting manager.

#### 8.3.3 `GET /api/mobile/leave/mine`
- **Who can call**: `employee`, `manager`, `admin`, `super_admin`. Header: `Authorization: Bearer <JWT>`.
- **Success response (`200 OK`)**: `{ "data": [ { ...LeaveRequestDoc, "leaveTypeName": "Casual Leave", "leaveTypeCode": "CL" } ] }` (sorted newest `createdAt` first).
- **Error responses**: `401`, `403`, `500`.

#### 8.3.4 `POST /api/mobile/leave/:id/cancel`
- **Who can call**: `employee`, `manager`, `admin`, `super_admin` (request owner only). Header: `Authorization: Bearer <JWT>`.
- **Request body**: None.
- **Success response (`200 OK`)**: `{ "request": LeaveRequestDoc (status: "cancelled", decisionNote: "Cancelled by employee") }`.
- **Error responses**: `401`, `403`, `404` (`Leave request not found.`), `409` (`Only pending requests can be cancelled (current: <status>).`), `500`.
- **Side effects**: Releases `daysCount` from `leaveBalances.pending` (if `kind === 'leave'` and `daysCount > 0`).

---

### 8.4 Mobile Reimbursement & KM Claims (3 Endpoints)

#### 8.4.1 `GET /api/mobile/reimbursement/rates`
- **Who can call**: `employee`, `manager`, `admin`, `super_admin`. Header: `Authorization: Bearer <JWT>`.
- **Success response (`200 OK`)**: Direct `ReimbursementSettingsDoc` object (NOT wrapped in `{ settings }`):
  ```json
  {
    "_id": "675c1a2b3c4d5e6f7a8b9rs1",
    "companyId": "675c1a2b3c4d5e6f7a8b9c00",
    "perKmRateByVehicle": { "bike": 6, "car": 12, "bus": 3, "train": 2.5, "flight": 18 },
    "receiptRequired": true,
    "approvalLevels": 1,
    "currency": "INR",
    "createdAt": "2026-12-01T06:00:00.000Z",
    "updatedAt": "2026-12-01T06:00:00.000Z"
  }
  ```
- **Error responses**: `401`, `403`, `500`.

#### 8.4.2 `POST /api/mobile/reimbursement`
- **Who can call**: `employee`, `manager`, `admin`, `super_admin`. Header: `Authorization: Bearer <JWT>`.
- **Content-Type**: **`multipart/form-data`** (file field = **`receipt`**, single JPEG/PNG/WebP/PDF max `5MB`) OR **`application/json`**.
- **Request fields**:
  - `type`: `'travel' | 'food' | 'stay' | 'other'` (req)
  - `vehicleType`: `'bike' | 'car' | 'bus' | 'train' | 'flight' | null` (required when `type === 'travel'` and `distanceKm > 0`; optional otherwise)
  - `date`: `string` (req, `YYYY-MM-DD`)
  - `distanceKm`: `number` (opt, coerced, `0..10000`, default `0`; if `type === 'travel' && distanceKm > 0`, **server ignores client `amount`** and computes `amount = round(distanceKm * ratePerKm, 2)`)
  - `amount`: `number` (opt, coerced, `0..500000`; required and must be `> 0` for non-KM claims)
  - `fromPlace`: `string` (opt, trimmed, max 160, default `""`)
  - `toPlace`: `string` (opt, trimmed, max 160, default `""`)
  - `description`: `string` (opt, trimmed, max 1000, default `""`)
  - `attendanceDayId`: `string | null` (opt, default `null`; if omitted on `travel`, server auto-links `AttendanceDay` matching `date`)
  - `receipt`: file (optional server-side — **note**: server does NOT currently enforce `settings.receiptRequired`; Android should enforce UI validation when `receiptRequired === true`).
- **Success response (`201 Created`)**: `{ "claim": ReimbursementClaimDoc (status: "pending", amount, ratePerKm, trackedDistanceKm, exceedsTrackedFlag) }`.
- **Error responses**:
  - `400`: `Invalid reimbursement claim`, `Invalid attendanceDayId for this employee.`, `vehicleType is required for KM-based travel claims.`, `A positive claim amount is required.`, or Multer `400`.
  - `401`, `403`, `500`.
- **Side effects**:
  1. Server-side KM calculation (`distanceKm * perKmRateByVehicle[vehicleType]`) and variance check (`exceedsTrackedFlag = true` if `distanceKm > trackedDistanceKm * 1.2`, or if `trackedDistanceKm === 0 && distanceKm > 0`).
  2. Saves receipt with prefix `receipt-...`.
  3. Sends `reimbursement-submitted` notification to admins + reporting manager (highlighted if `exceedsTrackedFlag === true`).

#### 8.4.3 `GET /api/mobile/reimbursement/mine`
- **Who can call**: `employee`, `manager`, `admin`, `super_admin`. Header: `Authorization: Bearer <JWT>`.
- **Success response (`200 OK`)**: `{ "data": ReimbursementClaimDoc[] }` (sorted newest `createdAt` first).
- **Error responses**: `401`, `403`, `500`.

---

### 8.5 Mobile Forms (3 Endpoints)

#### 8.5.1 `GET /api/mobile/forms`
- **Who can call**: `employee`, `manager`, `admin`, `super_admin`. Header: `Authorization: Bearer <JWT>`.
- **Success response (`200 OK`)**: `{ "data": FormTemplateDoc[] }` (only `status === 'active'` forms where `assignedRoles` is empty OR includes `currentUser.role`).
- **Error responses**: `401`, `403`, `500`.

#### 8.5.2 `GET /api/mobile/forms/submissions/mine`
- **Who can call**: `employee`, `manager`, `admin`, `super_admin`. Header: `Authorization: Bearer <JWT>`.
- **Success response (`200 OK`)**:
  ```json
  {
    "data": [
      {
        "...FormSubmissionDoc...",
        "formName": "Retail Shelf Audit"
      }
    ]
  }
  ```
  Sorted newest `submittedAt` first.
- **Error responses**: `401`, `403`, `500`.

#### 8.5.3 `POST /api/mobile/forms/:id/submit`
- **Who can call**: `employee`, `manager`, `admin`, `super_admin`. Header: `Authorization: Bearer <JWT>`.
- **Content-Type**: **`multipart/form-data`** (`formFilesUploadMiddleware.any()`, up to **8 files**, each JPEG/PNG/WebP/PDF max `5MB`, where each file's multipart **field name MUST equal `field.id`**) OR **`application/json`**.
- **Request fields**:
  - `answers`: JSON string (in multipart) or JSON object (in `application/json`) mapping `{ "<field.id>": value }`. Alternatively, in multipart/JSON without an `answers` wrapper, flat fields named `<field.id>` are automatically extracted into `answers`.
    - For `photo` / `signature` fields: upload as a multipart file part with field name `<field.id>`, OR pass a base64 data URI string `data:image/(png|jpeg|jpg|webp);base64,...` (max 5MB decoded) inside `answers[field.id]` — server persists it to `/uploads/` and replaces the value with the `/uploads/...` URL.
    - Uploaded files whose fieldname contains `sig` (case-insensitive) get prefix `sig-...`; others get `form-...`.
  - `visitId`: `string | null` (optional; validated to belong to same company)
  - `location` (optional JSON string/object `{ lat, lng, address? }`) OR flat `lat` + `lng` + optional `address`.
- **Success response (`201 Created`)**: `{ "submission": FormSubmissionDoc }`.
- **Error responses**:
  - `400`: `{"error": "answers must be valid JSON."}`, `{"error": "Field \"<label>\" exceeds 5MB limit."}`, `{"error": "Missing required form fields: Store Code, Display Rating (1-5).", "missingFields": ["Store Code", "Display Rating (1-5)"]}`, `{"error": "Invalid visitId for this company."}`, or Multer `400`.
  - `401`, `403`
  - `404`: `{"error": "Active form template not found."}` (also returned if template is `draft`/`archived` or another company's)
  - `500`.
- **Side effects**: Persists uploaded/base64 media to `uploads/`, creates `FormSubmission`, sends `form-submitted` notification to admins + reporting manager.

---

## 9. Manager Endpoints (Cross-Reference & Subtree Scoping)

There are **no separate `/api/manager/*` routes**. A user with `role: "manager"` (or `admin`/`super_admin`) logs in via **`POST /api/mobile/login`** and uses the **exact same Bearer JWT** on both `/api/mobile/*` (for their own attendance/visits/tasks/leave/claims) AND the subtree-scoped admin endpoints below:

| Android Manager Feature | Exact Endpoint | Permission | Subtree Scoping Behavior |
| --- | --- | --- | --- |
| Manager Mobile Login | `POST /api/mobile/login` | Public | Returns JWT with `role: "manager"` |
| Team Live Status / Roster | `GET /api/tracking?date=YYYY-MM-DD` | `tracking:view` | Only active users in manager's `reportingTo` subtree (self + direct + indirect reports) |
| Employee Route, Map, Timeline | `GET /api/tracking/:userId/day?date=YYYY-MM-DD` | `tracking:view` | `404` if `:userId` outside subtree |
| Approve Visit | `POST /api/visits/:id/approve` | `visits:approve` | `403` if visit owner outside subtree |
| Reject Visit | `POST /api/visits/:id/reject` | `visits:approve` | `403` if visit owner outside subtree |
| Team Dashboard Summary | `GET /api/dashboard?date=YYYY-MM-DD` | `dashboard:view` | All Phase 1 & Phase 2 counters scoped to subtree |
| Team Org Hierarchy | `GET /api/users/org-tree` | `orgTree:view` | Rooted at manager's subtree |
| Team Member List / Detail | `GET /api/users`, `GET /api/users/:id` | `users:view` | Subtree only (managers cannot create/edit/delete users -> `403`) |
| Team Tasks & Assignment | `GET/POST /api/tasks`, `GET/PUT /api/tasks/:id`, `POST /api/tasks/:id/cancel` | `tasks:view\|create\|edit` | Subtree assignees only (`DELETE /api/tasks/:id` -> `403`) |
| Team Customers | `GET/POST /api/customers`, `GET/PUT /api/customers/:id`, `GET /api/customers/export.csv`, `POST /api/customers/import-csv` | `customers:view\|create\|edit\|export` | Unassigned + subtree-assigned (`DELETE` -> `403`) |
| Team Locations | `GET /api/locations` | `locations:view` | Company-wide or subtree-assigned locations |
| Team Leave Requests & Approvals | `GET /api/leave/types`, `GET /api/leave/balances`, `GET /api/leave/requests`, `POST /api/leave/requests/:id/approve`, `POST /api/leave/requests/:id/reject` | `leave:view\|approve` | Subtree only (cannot edit leave types/balances -> `403`) |
| Team Reimbursements & Approvals | `GET /api/reimbursements/settings`, `GET /api/reimbursements`, `GET /api/reimbursements/export.csv`, `POST /api/reimbursements/:id/approve`, `POST /api/reimbursements/:id/reject`, `POST /api/reimbursements/:id/mark-paid` | `reimbursements:view\|approve\|export` | Subtree only (`PUT /settings` -> `403`) |
| Team Form Submissions | `GET /api/forms`, `GET /api/forms/:id/submissions`, `GET /api/forms/:id/submissions/export.csv` | `forms:view\|export` | Subtree submissions only |
| Team Reports | `GET /api/reports/attendance`, `GET /api/reports/attendance/export.csv`, `GET /api/reports/templates`, `GET /api/reports/ready/:templateId/preview`, `GET /api/reports/ready/:templateId/export.csv`, `GET/POST /api/reports/subscriptions`, `POST /api/reports/subscriptions/:id/run`, `GET /api/reports/generated` | `reports:view\|create\|export` | Subtree data; own subscriptions/generated reports (`DELETE` -> `403`) |
| Reference Lookups | `GET /api/company`, `GET /api/branches`, `GET /api/departments`, `GET /api/roles` | view | Read-only (`PUT/POST/DELETE` -> `403`) |
| Notifications | `GET /api/notifications`, `POST /api/notifications/:id/read`, `POST /api/notifications/read-all` | `requireAuth` | Own notifications (receives team alerts for late IN, check-ins, geofence flags, gaps, mocks, device resets, leave, claims, forms, completed tasks) |

---

## 10. File / Photo Serving, System Health & Real-Time Events (4 Endpoints)

Source: `server.ts` lines 74–91 and `server/routes/events.ts` (mounted at `/api`).

### 10.1 `GET /uploads/:filename`
- **Who can call**: `public` (**NO `Authorization` header required**).
- **Path parameter**: `filename` — sanitized via `path.basename` and confined strictly inside `UPLOAD_DIR` (`uploads/`). Rejects `..` and hidden dotfiles (`.`).
- **Success response (`200 OK`)**: Raw binary/text file stream with inferred `Content-Type` (`image/jpeg`, `image/png`, `image/webp`, `image/svg+xml`, `application/pdf`, `text/csv`).
- **Error responses**: `404`: `{"error": "File not found."}`.
- **Notes**: Seeded demo visits use `.svg` placeholder images (`/uploads/demo-visit-indiranagar.svg`, `/uploads/demo-visit-koramangala.svg`), while mobile uploads produce `.jpg`, `.png`, `.webp`, or `.pdf`. On Android (Coil/Glide), include SVG decoder support if rendering seeded demo visit photos.

### 10.2 `GET /api/health`
- **Who can call**: `public` (no auth header).
- **Success response (`200 OK`)**:
  ```json
  {
    "status": "ok",
    "service": "FieldTrack API",
    "storageMode": "file",
    "timestamp": "2026-12-13T08:00:00.000Z"
  }
  ```
  `storageMode`: `'mongo'` when `MONGODB_URI` is connected, otherwise `'file'`.

### 10.3 `POST /api/events/ticket`
- **Who can call**: `employee`, `manager`, `admin`, `super_admin`. Auth: `Authorization: Bearer <JWT>` OR `ft_session` HttpOnly cookie.
- **Purpose**: Issues a short-lived (**30 seconds**), **single-use** ticket for SSE clients that cannot pass an `Authorization` header or cookie on `GET /api/events/stream`. Long-lived JWTs are never permitted in URL query strings.
- **Request body**: None.
- **Success response (`200 OK`)**:
  ```json
  {
    "ticket": "a9f8c7...",
    "expiresInSeconds": 30
  }
  ```
- **Error responses**: `401` (missing/expired session), `403` (inactive account).

### 10.4 `GET /api/events/stream` (Server-Sent Events / Real-Time Channel)
- **Who can call**: `employee`, `manager`, `admin`, `super_admin`.
- **Supported Auth Methods** (in order of evaluation):
  1. `?ticket=<single-use-ticket>` obtained from `POST /api/events/ticket` (valid for 30s, consumed on first use).
  2. `Authorization: Bearer <JWT>` header (**recommended for Android OkHttp SSE / EventSource**).
  3. HttpOnly `ft_session` cookie (used automatically by the Web Admin Portal via `new EventSource('/api/events/stream', { withCredentials: true })`).
  - **Forbidden**: Passing `?token=<JWT>` in the query string is explicitly rejected with **`400 Bad Request`** (`{ "error": "...", "code": "TOKEN_IN_URL_FORBIDDEN" }`).
- **Response Headers**:
  - `Content-Type: text/event-stream; charset=utf-8`
  - `Cache-Control: no-cache, no-transform`
  - `Connection: keep-alive`
  - `X-Accel-Buffering: no`
- **Initial Handshake & Heartbeat**:
  - Immediately sends `retry: 3000` followed by a `connected` event:
    ```text
    retry: 3000
    event: connected
    data: {"connected":true,"companyId":"...","userId":"...","role":"employee","heartbeatSeconds":25,"at":"2026-12-15T10:00:00.000Z"}
    ```
  - Sends a comment heartbeat every **25 seconds** to keep Render/proxy connections alive:
    ```text
    : heartbeat 2026-12-15T10:00:25.000Z
    ```
- **Event Wire Format**:
  Each domain event is sent as a standard SSE `message` frame (so `EventSource.onmessage` receives every domain event cleanly) with `id: <eventId>` and JSON `data` containing the envelope:
  ```text
  id: evt-1765792800000-1
  data: {"eventId":"evt-1765792800000-1","type":"customer.created","entity":"customer","id":"675c...","action":"created","at":"2026-12-15T10:00:00.000Z","payload":{"assignedUserId":null,"name":"Metro Retail"}}
  ```
- **Emitted Event Types** (`type` / `entity` / `action`):
  - **Customers (`entity: "customer"`)**: `customer.created`, `customer.imported`, `customer.assigned`, `customer.unassigned`, `customer.claimed`, `customer.updated`, `customer.deleted`
  - **Attendance (`entity: "attendance"`)**: `attendance.in`, `attendance.out`
  - **Visits (`entity: "visit"`)**: `visit.checkin`, `visit.checkout`, `visit.approved`, `visit.rejected`
  - **Tasks (`entity: "task"`)**: `task.created`, `task.assigned`, `task.started`, `task.completed`, `task.updated`, `task.deleted`
  - **Leave (`entity: "leave"`)**: `leave.applied`, `leave.approved`, `leave.rejected`, `leave.cancelled`
  - **Reimbursement (`entity: "reimbursement"`)**: `reimbursement.submitted`, `reimbursement.approved`, `reimbursement.rejected`, `reimbursement.paid`
  - **Locations (`entity: "location"`)**: `location.updated` — **throttled to at most 1 event per 10 seconds per employee** (payload includes `{ userId, lat, lng, accuracy, batteryPercent, speed, isMock, timestamp, totalDistanceKm }`)
  - **Saved Locations (`entity: "saved_location"`)**: `saved_location.created`, `saved_location.updated`, `saved_location.deleted`
  - **Notifications (`entity: "notification"`)**: `notification.created`, `notification.updated`
  - **Users (`entity: "user"`)**: `user.created`, `user.updated`, `user.deleted`
  - **Branches (`entity: "branch"`)**: `branch.created`, `branch.updated`, `branch.deleted`
- **Multi-Tenant & Role Scoping (Strict Server-Side Filtering)**:
  - **Company Isolation**: Events are ONLY delivered to subscribers whose verified JWT `companyId` matches the event's `companyId`.
  - **Admin / Super Admin**: Receives all events in their company (except private notifications addressed to a different user).
  - **Manager**: Receives company-wide events (e.g., unassigned customers, branches, shared saved locations) and events belonging to users inside their `reportingTo` subtree (self + direct/indirect reports). Never receives events for peer managers' subtrees.
  - **Employee**: Receives only their own records/notifications, items assigned to them, and unassigned/shared company pool changes (e.g., unassigned customer created/claimed/unassigned so the claim pool stays live).
- **Recommended Client Reconnect & Fallback Rules (Android & Web)**:
  - Keep a single active SSE connection while signed in (foreground on Android; active tab on web). Close cleanly on logout or `401`.
  - Reconnect with exponential backoff (`1s -> 2s -> 4s -> 8s -> 15s` cap).
  - Upon reconnect, trigger **one** full refetch of the currently visible screen to catch any events missed while offline.
  - Run a lightweight **15-second fallback poll ONLY while the SSE stream is disconnected**; stop polling as soon as SSE reconnects.
- **Error responses**: `400` (`TOKEN_IN_URL_FORBIDDEN`), `401` (`INVALID_TICKET` / `SESSION_EXPIRED`), `403` (inactive account).

---

## 11. README vs. Code Disagreements & Code Quirks

Every difference found between `README.md` and the actual server code, plus important behavioral quirks the Android client must handle:

### 11.1 Direct `README.md` vs. Code Disagreements (Code Wins)
| # | Area | `README.md` Says | Actual Code Implements |
| --- | --- | --- | --- |
| 1 | Admin Reimbursement Paths | `/api/reimbursement/settings`, `/api/reimbursement/claims`, `/api/reimbursement/claims/export.csv`, `/api/reimbursement/claims/:id/approve\|reject\|mark-paid` | **Plural `/api/reimbursements`** (no `/claims` segment): `GET/PUT /api/reimbursements/settings`, `GET /api/reimbursements`, `GET /api/reimbursements/export.csv`, `POST /api/reimbursements/:id/approve\|reject\|mark-paid` (`leaveReimbursement.ts:399-716`). *(Note: Mobile routes DO use singular `/api/mobile/reimbursement*`!)* |
| 2 | Admin Customer History | `GET /api/customers/:id/history` | **Does not exist** — actual admin route is **`GET /api/customers/:id`** (returns `{ customer, visits }`, `tasksCustomersLocations.ts:684`). *(Mobile DOES use `GET /api/mobile/customers/:id/history`.)* |
| 3 | Tasks Bulk Assign Field | `assignedUserIds[]` | **`assignedToIds`** (array of strings, `tasksCustomersLocations.ts:31`). |
| 4 | Admin Leave Balance Update | `PUT /api/leave/balances` | **`PUT /api/leave/balances/:id`** with `{ allotted }` (`leaveReimbursement.ts:150`). |
| 5 | Admin Customers Create Path | `POST / PUT / DELETE /api/customers/:id` | Create is **`POST /api/customers`** (no `:id`), while update/delete are `PUT/DELETE /api/customers/:id`. |

### 11.2 Endpoints Present in Code but Missing / Unlisted in `README.md`
1. `GET /api/health` (`server.ts:84`)
2. `GET /uploads/:filename` (`server.ts:74`)
3. `DELETE /api/tasks/:id` (`tasksCustomersLocations.ts:371`)
4. `GET /api/customers/:id` (`tasksCustomersLocations.ts:684`)
5. `GET /api/mobile/config` (`mobile.ts:174`)
6. `POST /api/mobile/device/register` (`mobile.ts:194`)
7. `POST /api/mobile/attendance/out` (`mobile.ts:399`)
8. `POST /api/mobile/visits/:id/checkout` (`mobile.ts:675`)
9. `POST /api/mobile/locations/batch` (`mobile.ts:806`)
10. `GET /api/mobile/me/today` (`mobile.ts:909`)
11. `POST /api/mobile/tasks` (`mobilePhase2.ts:130`)
12. `POST /api/mobile/customers` (`mobilePhase2.ts`)
13. `POST /api/mobile/customers/:id/claim` (`mobilePhase2.ts`)
14. `GET /api/mobile/locations` (`mobilePhase2.ts`)
15. `POST /api/mobile/leave/:id/cancel` (`mobilePhase2.ts`)
16. `GET /api/mobile/reimbursement/mine` (`mobilePhase2.ts`)
17. `GET /api/mobile/forms/submissions/mine` (`mobilePhase2.ts`)

### 11.3 Important Behavioral Quirks & Existing Code Bugs to Handle on Android
1. **Device Binding Is Not Enforced Server-Side on Attendance/Visits**: `POST /api/mobile/attendance/in` and other mobile endpoints do NOT check `user.deviceSetupStatus === 'active'`. Android must inspect `deviceSetupStatus` from `/api/mobile/login` and `/api/mobile/config` and gate attendance/tracking until `'active'`.
2. **Silent Point Drop in `/api/mobile/locations/batch`**: Points whose `timestamp` falls on a date without an existing `AttendanceDay` row are silently skipped (not counted in `accepted` or `duplicates`, no error returned). Always flush Attendance IN before flushing location points for that date.
3. **`/api/mobile/me/today` Status on Approved Leave Days**: If an approved leave already created an `AttendanceDay` for today (`status: "leave"`, `inTime: null`, `outTime: null`), `GET /api/mobile/me/today` currently returns top-level `status: "active"` because it checks `day.outTime ? 'checked-out' : 'active'`. Android should check `attendanceDay?.inTime != null` before treating the shift as actively clocked IN.
4. **Inconsistent Leave Insufficient-Balance Error Code**: `POST /api/mobile/leave/apply` returns `code: "INSUFFICIENT_BALANCE"` (with `availableDays` & `requestedDays`), whereas `POST /api/leave/requests/:id/approve` returns `code: "INSUFFICIENT_LEAVE_BALANCE"`.
5. **Reimbursement `receiptRequired` Not Enforced Server-Side**: `POST /api/mobile/reimbursement` accepts requests without a `receipt` file even when `ReimbursementSettings.receiptRequired === true`. Android should enforce the receipt attachment client-side based on `GET /api/mobile/reimbursement/rates`.
6. **Customer Visibility & Unassigned Pool (`GET /api/mobile/customers`)**: Default returns assigned-to-me + unassigned customers (never other users' assigned customers), with `unassigned: true` / `assignedUserId: null` on unassigned rows. Pass `?mine=true` for strictly assigned-to-me or `?unassigned=true` for strictly unassigned, and call `POST /api/mobile/customers/:id/claim` to claim atomically (`409 ALREADY_ASSIGNED` if another user claimed it first).
7. **Response Wrapping Inconsistency Between Admin & Mobile**:
   - `GET /api/reimbursements/settings` returns `{ "settings": ReimbursementSettingsDoc }`, whereas `GET /api/mobile/reimbursement/rates` returns `ReimbursementSettingsDoc` directly at the top level.
   - `GET /api/company`, `GET /api/users/:id`, `POST /api/branches`, `POST /api/departments` return the document directly, whereas Phase 2 endpoints wrap objects (`{ task }`, `{ customer }`, `{ location }`, `{ request }`, `{ claim }`, `{ form }`, `{ submission }`).
9. **Duplicate Syntax Artifacts Noted in Pre-Existing Backend Files** (do not affect contract paths, noted for backend hygiene):
   - `server/routes/authCompany.ts:14-15`: duplicate `import { ensureCompanyPhase2Defaults }` line.
   - `server/routes/users.ts:29-30` & `306-330`: duplicate `attendanceLocationId` key in `userConfigSchema` and duplicated location lookup block in `POST /api/users`.
   - `server/routes/users.ts:77`: `devicePin` is in `updateUserSchema` for `PUT /api/users/:id` but ignored in the handler (use `POST /api/users/:id/device-pin`).

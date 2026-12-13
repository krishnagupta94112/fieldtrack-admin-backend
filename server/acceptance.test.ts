import test from 'node:test';
import assert from 'node:assert/strict';

const BASE = process.env.TEST_BASE_URL || 'http://localhost:3000';

// Minimal valid 1x1 PNG buffer for real photo upload verification
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

async function api<T = Record<string, unknown>>(
  path: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
    formData?: FormData;
  } = {}
): Promise<{ status: number; data: T; text: string }> {
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  let reqBody: BodyInit | undefined;
  if (options.formData) {
    reqBody = options.formData;
  } else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    reqBody = JSON.stringify(options.body);
  }
  const res = await fetch(`${BASE}${path}`, {
    method: options.method || (reqBody ? 'POST' : 'GET'),
    headers,
    body: reqBody,
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data: data as T, text };
}

test('FieldTrack Phase 1 — Full 8-Point Acceptance Suite against live server', async (t) => {
  let demoAdminToken = '';
  let demoManagerToken = '';
  let demoEmployeeToken = '';
  let demoArjunId = '';
  let demoMeeraId = '';
  let demoTodayDate = '';

  let compBAdminToken = '';
  let compBBranchId = '';
  let compBDeptId = '';
  let compBManagerId = '';
  let compBEmployeeId = '';
  let compBEmployeePin = '';
  let compBEmployeeToken = '';
  let compBVisitId = '';

  await t.test('1. Health check & Demo Super Admin login + seeded Dashboard numbers', async () => {
    const health = await api<{ status: string }>('/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.status, 'ok');

    const login = await api<{ token: string; user: { role: string; email: string } }>('/api/auth/login', {
      body: { email: 'admin@fieldtrack.demo', password: 'FieldTrack@2026' },
    });
    assert.equal(login.status, 200);
    assert.ok(login.data.token);
    assert.equal(login.data.user.role, 'super_admin');
    demoAdminToken = login.data.token;

    const dash = await api<{
      date: string;
      attendance: { present: number; absent: number; total: number };
      visits: { total: number; completed: number; ongoing: number };
      totalDistanceKm: number;
      organisation: { users: number; branches: number; departments: number };
      trend: Array<{ date: string; present: number; visits: number }>;
    }>('/api/dashboard', { token: demoAdminToken });

    assert.equal(dash.status, 200);
    demoTodayDate = dash.data.date;
    assert.equal(dash.data.organisation.users, 8);
    assert.equal(dash.data.organisation.branches, 2);
    assert.equal(dash.data.organisation.departments, 2);
    assert.ok(dash.data.attendance.present >= 5, `Expected >= 5 present, got ${dash.data.attendance.present}`);
    assert.ok(dash.data.attendance.absent >= 1, `Expected >= 1 absent, got ${dash.data.attendance.absent}`);
    assert.ok(dash.data.visits.total >= 5, `Expected >= 5 visits, got ${dash.data.visits.total}`);
    assert.equal(dash.data.trend.length, 10);
  });

  await t.test('2. Register Company B, add Branch + Department + Manager + Employee + Bulk-Config', async () => {
    const uniqueSuffix = Date.now().toString().slice(-6);
    const reg = await api<{ token: string; company: { _id: string }; user: { _id: string } }>(
      '/api/auth/register-company',
      {
        body: {
          companyName: `Beta Logistics ${uniqueSuffix}`,
          timezone: 'Asia/Kolkata',
          adminName: 'Rohan Mehta',
          email: `rohan.${uniqueSuffix}@beta.test`,
          phone: `+919800${uniqueSuffix}`,
          password: 'BetaPassword@2026',
        },
      }
    );
    assert.equal(reg.status, 201, `register-company failed: ${reg.text}`);
    compBAdminToken = reg.data.token;

    const branch = await api<{ _id: string; name: string }>('/api/branches', {
      token: compBAdminToken,
      body: {
        name: 'Mumbai Hub',
        address: 'BKC, Mumbai 400051',
        latitude: 19.0653,
        longitude: 72.8687,
        radiusMeters: 200,
        workStartTime: '09:00',
        workEndTime: '18:00',
        workDays: [1, 2, 3, 4, 5, 6],
        timezone: 'Asia/Kolkata',
      },
    });
    assert.equal(branch.status, 201, `create branch failed: ${branch.text}`);
    compBBranchId = branch.data._id;

    const dept = await api<{ _id: string; name: string }>('/api/departments', {
      token: compBAdminToken,
      body: { name: 'Last-Mile Delivery', description: 'Field delivery riders' },
    });
    assert.equal(dept.status, 201, `create dept failed: ${dept.text}`);
    compBDeptId = dept.data._id;

    const mgr = await api<{ user: { _id: string } }>('/api/users', {
      token: compBAdminToken,
      body: {
        name: 'Neha Kulkarni',
        email: `neha.${uniqueSuffix}@beta.test`,
        phone: `+919811${uniqueSuffix}`,
        password: 'BetaPassword@2026',
        role: 'manager',
        branchId: compBBranchId,
        departmentId: compBDeptId,
        employeeCode: 'BL-M01',
        jobTitle: 'Operations Manager',
      },
    });
    assert.equal(mgr.status, 201, `create manager failed: ${mgr.text}`);
    compBManagerId = mgr.data.user._id;

    const emp = await api<{ user: { _id: string } }>('/api/users', {
      token: compBAdminToken,
      body: {
        name: 'Karan Desai',
        email: `karan.${uniqueSuffix}@beta.test`,
        phone: `+919822${uniqueSuffix}`,
        password: 'BetaPassword@2026',
        role: 'employee',
        reportingTo: compBManagerId,
        branchId: compBBranchId,
        departmentId: compBDeptId,
        employeeCode: 'BL-E01',
        jobTitle: 'Field Rider',
        config: {
          attendanceMethod: 'location-restricted',
          attendanceLocation: { lat: 19.0653, lng: 72.8687, radiusMeters: 200 },
          workStartTime: '09:00',
          workEndTime: '18:00',
          workDays: [1, 2, 3, 4, 5, 6],
          trackingEnabled: true,
          trackingMode: 'interval',
          trackingIntervalSeconds: 60,
        },
      },
    });
    assert.equal(emp.status, 201, `create employee failed: ${emp.text}`);
    compBEmployeeId = emp.data.user._id;

    // Generate explicit 4-digit PIN
    const pinRes = await api<{ pin: string }>(`/api/users/${compBEmployeeId}/device-pin`, {
      token: compBAdminToken,
      body: { pin: '4321' },
    });
    assert.equal(pinRes.status, 200);
    compBEmployeePin = pinRes.data.pin;
    assert.equal(compBEmployeePin, '4321');

    // Bulk-config update tracking interval to 45s on selected users
    const bulk = await api<{ updatedCount: number }>('/api/users/bulk-config', {
      token: compBAdminToken,
      body: {
        userIds: [compBEmployeeId],
        config: { trackingIntervalSeconds: 45, trackingEnabled: true },
      },
    });
    assert.equal(bulk.status, 200, `bulk-config failed: ${bulk.text}`);
    assert.equal(bulk.data.updatedCount, 1);

    // Verify mobile login works for new employee
    const mLogin = await api<{ token: string }>('/api/mobile/login', {
      body: { phone: `karan.${uniqueSuffix}@beta.test`, password: 'BetaPassword@2026' },
    });
    assert.equal(mLogin.status, 200, `mobile login failed: ${mLogin.text}`);
    compBEmployeeToken = mLogin.data.token;
  });

  await t.test('3. Mobile APIs: Device Binding (2nd device blocked -> admin approve), Geofenced IN/OUT, Idempotent Batch GPS, Visit + Photo Upload', async () => {
    // 3a. Bind first device with PIN
    const reg1 = await api<{ bound: boolean; deviceSetupStatus: string }>('/api/mobile/device/register', {
      token: compBEmployeeToken,
      body: { deviceId: 'ANDROID-PIXEL-01', devicePin: compBEmployeePin },
    });
    assert.equal(reg1.status, 200, `device register 1 failed: ${reg1.text}`);
    assert.equal(reg1.data.bound, true);
    assert.equal(reg1.data.deviceSetupStatus, 'active');

    // 3b. Attempt second device -> MUST fail with 409 reset-requested & alert admin
    const reg2 = await api<{ bound: boolean; deviceSetupStatus: string }>('/api/mobile/device/register', {
      token: compBEmployeeToken,
      body: { deviceId: 'ANDROID-PIXEL-02', devicePin: compBEmployeePin },
    });
    assert.equal(reg2.status, 409);
    assert.equal(reg2.data.bound, false);
    assert.equal(reg2.data.deviceSetupStatus, 'reset-requested');

    const adminNotifs = await api<{ data: Array<{ type: string }> }>('/api/notifications', {
      token: compBAdminToken,
    });
    assert.ok(
      adminNotifs.data.data.some((n) => n.type === 'device-pin-request'),
      'Admin must receive device-pin-request notification on second device attempt'
    );

    // 3c. Admin approves device change -> promotes ANDROID-PIXEL-02 to active
    const approveRes = await api<{ approved: boolean; user: { deviceId: string; deviceSetupStatus: string } }>(
      `/api/users/${compBEmployeeId}/approve-device`,
      { token: compBAdminToken, body: {} }
    );
    assert.equal(approveRes.status, 200, `approve-device failed: ${approveRes.text}`);
    assert.equal(approveRes.data.approved, true);
    assert.equal(approveRes.data.user.deviceId, 'ANDROID-PIXEL-02');
    assert.equal(approveRes.data.user.deviceSetupStatus, 'active');

    // 3d. Attendance IN OUTSIDE geofence (~6.8km away) -> MUST REJECT with distance reason
    // Use daytime Asia/Kolkata timestamps on demoTodayDate so tests work at any hour without midnight wrap
    const dayBaseMs = new Date(`${demoTodayDate}T09:00:00+05:30`).getTime();
    const inTime = new Date(dayBaseMs).toISOString();
    const outOfFence = await api<{ distanceMeters: number; error: string }>(
      '/api/mobile/attendance/in',
      {
        token: compBEmployeeToken,
        body: {
          planNote: 'Start morning route',
          time: inTime,
          location: { lat: 19.12, lng: 72.9, address: 'Far away' },
          batteryLevel: 95,
        },
      }
    );
    assert.ok(outOfFence.status === 400 || outOfFence.status === 403, `Expected 400/403, got ${outOfFence.status}`);
    assert.ok(outOfFence.data.distanceMeters > 200, `Expected distanceMeters > 200, got ${outOfFence.text}`);

    // 3e. Attendance IN INSIDE geofence -> SUCCEEDS
    const inOk = await api<{ attendanceDay: { _id: string; status: string } }>('/api/mobile/attendance/in', {
      token: compBEmployeeToken,
      body: {
        planNote: 'Cover BKC + Bandra clients',
        time: inTime,
        location: { lat: 19.0655, lng: 72.8689, address: 'Mumbai Hub Gate' },
        batteryLevel: 94,
      },
    });
    assert.equal(inOk.status, 201, `attendance IN failed: ${inOk.text}`);
    assert.equal(inOk.data.attendanceDay.status, 'present');

    // 3f. Double Attendance IN -> MUST REJECT
    const doubleIn = await api<{ error: string }>('/api/mobile/attendance/in', {
      token: compBEmployeeToken,
      body: {
        planNote: 'Duplicate check in',
        time: new Date(dayBaseMs + 5 * 60_000).toISOString(),
        location: { lat: 19.0655, lng: 72.8689 },
      },
    });
    assert.equal(doubleIn.status, 409);

    // 3g. Batch GPS upload with realistic points + 1 >15m gap + 1 mock point
    const batchPoints = [
      {
        clientPointId: 'pt-01',
        timestamp: new Date(dayBaseMs + 10 * 60_000).toISOString(),
        latitude: 19.066,
        longitude: 72.869,
        accuracyMeters: 10,
        speedKmh: 22,
        batteryLevel: 92,
        isMock: false,
      },
      {
        clientPointId: 'pt-02',
        timestamp: new Date(dayBaseMs + 20 * 60_000).toISOString(),
        latitude: 19.072,
        longitude: 72.874,
        accuracyMeters: 12,
        speedKmh: 25,
        batteryLevel: 90,
        isMock: false,
      },
      // 25 minute GPS gap -> pt-03
      {
        clientPointId: 'pt-03',
        timestamp: new Date(dayBaseMs + 45 * 60_000).toISOString(),
        latitude: 19.08,
        longitude: 72.88,
        accuracyMeters: 15,
        speedKmh: 18,
        batteryLevel: 86,
        isMock: false,
      },
      // Mock GPS point (far jump - must be flagged & excluded from distance!)
      {
        clientPointId: 'pt-04-mock',
        timestamp: new Date(dayBaseMs + 50 * 60_000).toISOString(),
        latitude: 19.15,
        longitude: 72.95,
        accuracyMeters: 5,
        speedKmh: 120,
        batteryLevel: 85,
        isMock: true,
      },
      {
        clientPointId: 'pt-05',
        timestamp: new Date(dayBaseMs + 55 * 60_000).toISOString(),
        latitude: 19.084,
        longitude: 72.884,
        accuracyMeters: 9,
        speedKmh: 12,
        batteryLevel: 84,
        isMock: false,
      },
    ];

    const batch1 = await api<{
      accepted: number;
      duplicates: number;
      mockFlagged: number;
      totalDistanceKm: number;
      locationGapMinutes: number;
    }>('/api/mobile/locations/batch', { token: compBEmployeeToken, body: { points: batchPoints } });
    assert.equal(batch1.status, 200, `batch1 failed: ${batch1.text}`);
    assert.equal(batch1.data.accepted, 5);
    assert.equal(batch1.data.duplicates, 0);
    assert.equal(batch1.data.mockFlagged, 1);
    assert.ok(batch1.data.locationGapMinutes >= 20, `Expected gap >= 20m, got ${batch1.data.locationGapMinutes}`);
    // Distance should exclude mock jump (pt1->pt2 ~0.85km, gap skipped, pt3->pt5 ~0.6km => < 2.5km total)
    assert.ok(batch1.data.totalDistanceKm > 0.5 && batch1.data.totalDistanceKm < 3.0);

    // Re-send exact same batch -> MUST deduplicate 100% (0 accepted, 5 duplicates)
    const batch2 = await api<{ accepted: number; duplicates: number }>('/api/mobile/locations/batch', {
      token: compBEmployeeToken,
      body: { points: batchPoints },
    });
    assert.equal(batch2.status, 200);
    assert.equal(batch2.data.accepted, 0);
    assert.equal(batch2.data.duplicates, 5);

    // 3h. Visit Check-in with multipart PNG photo upload
    const checkinForm = new FormData();
    checkinForm.append('customerName', 'Horizon Retail BKC');
    checkinForm.append('eventType', 'visit');
    checkinForm.append('peopleMetCount', '2');
    checkinForm.append('notes', 'Reviewed monthly stocking plan');
    checkinForm.append('lat', '19.0842');
    checkinForm.append('lng', '72.8841');
    checkinForm.append('time', new Date(dayBaseMs + 60 * 60_000).toISOString());
    checkinForm.append('photo', new Blob([TINY_PNG], { type: 'image/png' }), 'storefront.png');

    const checkinRes = await api<{ visit: { _id: string; photoUrl: string | null; status: string } }>(
      '/api/mobile/visits/checkin',
      { token: compBEmployeeToken, formData: checkinForm }
    );
    assert.equal(checkinRes.status, 201, `visit checkin failed: ${checkinRes.text}`);
    compBVisitId = checkinRes.data.visit._id;
    assert.equal(checkinRes.data.visit.status, 'ongoing');
    assert.ok(checkinRes.data.visit.photoUrl?.startsWith('/uploads/'));

    // Verify uploaded photo is served
    const photoFetch = await fetch(`${BASE}${checkinRes.data.visit.photoUrl}`);
    assert.equal(photoFetch.status, 200);
    assert.equal(photoFetch.headers.get('content-type'), 'image/png');

    // 3i. Visit Check-out
    const checkoutRes = await api<{ visit: { status: string; durationMinutes: number } }>(
      `/api/mobile/visits/${compBVisitId}/checkout`,
      {
        token: compBEmployeeToken,
        body: {
          lat: 19.0843,
          lng: 72.8842,
          notes: 'Order confirmed for 40 cartons',
          time: new Date(dayBaseMs + 80 * 60_000).toISOString(),
        },
      }
    );
    assert.equal(checkoutRes.status, 200, `visit checkout failed: ${checkoutRes.text}`);
    assert.equal(checkoutRes.data.visit.status, 'completed');
    assert.ok(checkoutRes.data.visit.durationMinutes >= 19);

    // 3j. Attendance OUT
    const outRes = await api<{
      attendanceDay: { totalDistanceKm: number; totalWorkMinutes: number; outTime: string };
    }>('/api/mobile/attendance/out', {
      token: compBEmployeeToken,
      body: {
        endNote: 'Shift complete',
        time: new Date(dayBaseMs + 95 * 60_000).toISOString(),
        location: { lat: 19.0654, lng: 72.8688, address: 'Mumbai Hub' },
        batteryLevel: 79,
      },
    });
    assert.equal(outRes.status, 200, `attendance OUT failed: ${outRes.text}`);
    assert.ok(outRes.data.attendanceDay.outTime);
    assert.ok(outRes.data.attendanceDay.totalDistanceKm > 0.5);
    assert.ok(outRes.data.attendanceDay.totalWorkMinutes >= 85);

    // 3k. /me/today & /config
    const todayMe = await api<{ status: string; visits: unknown[] }>('/api/mobile/me/today', {
      token: compBEmployeeToken,
    });
    assert.equal(todayMe.status, 200);
    assert.equal(todayMe.data.status, 'checked-out');
    assert.equal(todayMe.data.visits.length, 1);

    const cfg = await api<{ config: { trackingIntervalSeconds: number } }>('/api/mobile/config', {
      token: compBEmployeeToken,
    });
    assert.equal(cfg.status, 200);
    assert.equal(cfg.data.config.trackingIntervalSeconds, 45);
  });

  await t.test('4. Company B Dashboard matches newly created mobile attendance + visits', async () => {
    const dash = await api<{
      attendance: { present: number };
      visits: { total: number; completed: number };
      recentNotifications: Array<{ type: string }>;
    }>('/api/dashboard', { token: compBAdminToken });
    assert.equal(dash.status, 200);
    assert.equal(dash.data.attendance.present, 1);
    assert.equal(dash.data.visits.total, 1);
    assert.equal(dash.data.visits.completed, 1);
    assert.ok(dash.data.recentNotifications.some((n) => n.type === 'mock-location'));
  });

  await t.test('5. Tracking Day API returns solid/dashed route segments, timeline, photo, gap & mock flags', async () => {
    const list = await api<{ data: Array<{ userId: string; name: string }> }>(
      `/api/tracking?date=${demoTodayDate}`,
      { token: demoAdminToken }
    );
    assert.equal(list.status, 200);
    const arjun = list.data.data.find((e) => e.name.includes('Arjun'));
    const meera = list.data.data.find((e) => e.name.includes('Meera'));
    assert.ok(arjun && meera, 'Arjun and Meera found in tracking list');
    demoArjunId = arjun.userId;
    demoMeeraId = meera.userId;

    const arjunDay = await api<{
      segments: Array<{ type: 'solid' | 'gap'; points: unknown[] }>;
      gaps: Array<{ durationMinutes: number }>;
      waitingClusters: Array<{ durationMinutes: number }>;
      visits: Array<{ photoUrl: string | null }>;
      timeline: Array<{ kind: string }>;
    }>(`/api/tracking/${demoArjunId}/day?date=${demoTodayDate}`, { token: demoAdminToken });

    assert.equal(arjunDay.status, 200);
    assert.ok(arjunDay.data.segments.some((s) => s.type === 'solid'), 'Has solid GPS segments');
    assert.ok(arjunDay.data.segments.some((s) => s.type === 'gap'), 'Has dashed GPS gap segment');
    assert.ok(arjunDay.data.gaps.length >= 1, 'Arjun >15m gap detected');
    assert.ok(arjunDay.data.waitingClusters.length >= 1, 'Arjun >10m waiting cluster detected');
    assert.ok(arjunDay.data.visits.some((v) => v.photoUrl), 'Arjun visit has photoUrl');
    assert.ok(arjunDay.data.timeline.length >= 5, 'Chronological timeline populated');

    const meeraDay = await api<{
      summary: { mockLocationCount: number };
      points: Array<{ isMock: boolean }>;
    }>(`/api/tracking/${demoMeeraId}/day?date=${demoTodayDate}`, { token: demoAdminToken });
    assert.equal(meeraDay.status, 200);
    assert.ok(meeraDay.data.summary.mockLocationCount >= 1);
    assert.ok(meeraDay.data.points.some((p) => p.isMock));
  });

  await t.test('6. Monthly Attendance Report & CSV Export match attendance data', async () => {
    const [yearStr, monthStr] = demoTodayDate.split('-');
    const rep = await api<{
      month: number;
      year: number;
      rows: Array<{ name: string; totals: { present: number; absent: number } }>;
    }>(`/api/reports/attendance?month=${Number(monthStr)}&year=${Number(yearStr)}`, {
      token: demoAdminToken,
    });
    assert.equal(rep.status, 200);
    assert.equal(rep.data.month, Number(monthStr));
    assert.equal(rep.data.year, Number(yearStr));
    // Excludes super_admin -> 2 managers + 5 field employees = 7 rows
    assert.equal(rep.data.rows.length, 7);

    const csv = await api<string>(
      `/api/reports/attendance/export.csv?month=${Number(monthStr)}&year=${Number(yearStr)}`,
      { token: demoAdminToken }
    );
    assert.equal(csv.status, 200);
    assert.ok(csv.text.includes('Arjun Nair'));
    assert.ok(csv.text.includes('Employee Code'));
  });

  await t.test('7. RBAC Scoping (Manager subtree only, Employee blocked) & Multi-Tenant Isolation', async () => {
    // Manager login (Priya manages 3 sales reps: Arjun, Meera, Sneha)
    const mgrLogin = await api<{ token: string }>('/api/auth/login', {
      body: { email: 'priya.manager@fieldtrack.demo', password: 'FieldTrack@2026' },
    });
    assert.equal(mgrLogin.status, 200);
    demoManagerToken = mgrLogin.data.token;

    const mgrUsers = await api<{ data: Array<{ email: string }> }>('/api/users', {
      token: demoManagerToken,
    });
    assert.equal(mgrUsers.status, 200);
    const emails = mgrUsers.data.data.map((u) => u.email);
    assert.ok(emails.includes('arjun.field@fieldtrack.demo'), 'Priya sees her report Arjun');
    assert.ok(!emails.includes('kabir.field@fieldtrack.demo'), 'Priya must NOT see Vikram report Kabir');
    assert.ok(!emails.includes('vikram.manager@fieldtrack.demo'), 'Priya must NOT see peer manager Vikram');

    // Employee token blocked from admin endpoints (403)
    const empLogin = await api<{ token: string }>('/api/mobile/login', {
      body: { phone: 'arjun.field@fieldtrack.demo', password: 'FieldTrack@2026' },
    });
    assert.equal(empLogin.status, 200);
    demoEmployeeToken = empLogin.data.token;

    const empDash = await api('/api/dashboard', { token: demoEmployeeToken });
    assert.equal(empDash.status, 403);
    const empUsers = await api('/api/users', { token: demoEmployeeToken });
    assert.equal(empUsers.status, 403);

    // Multi-tenancy: Company B Admin CANNOT view Company A's user or tracking
    const crossUser = await api(`/api/users/${demoArjunId}`, { token: compBAdminToken });
    assert.ok(crossUser.status === 404 || crossUser.status === 403);

    const crossTracking = await api(`/api/tracking/${demoArjunId}/day?date=${demoTodayDate}`, {
      token: compBAdminToken,
    });
    assert.ok(crossTracking.status === 404 || crossTracking.status === 403);

    // Company A Admin never sees Company B's Karan Desai
    const compAUsers = await api<{ data: Array<{ name: string }> }>('/api/users', {
      token: demoAdminToken,
    });
    assert.ok(!compAUsers.data.data.some((u) => u.name === 'Karan Desai'));
  });
});

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { mobileRouter } from './routes/mobile';
import { db } from './db/store';
import { signAuthToken } from './middleware/auth';

const BASE = process.env.TEST_BASE_URL || 'http://localhost:3000';

async function api<T = Record<string, unknown>>(
  baseUrl: string,
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {}
): Promise<{ status: number; data: T; text: string }> {
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  let reqBody: BodyInit | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    reqBody = JSON.stringify(options.body);
  }
  const res = await fetch(`${baseUrl}${path}`, {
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

test('Attendance IN/OUT, Visit Check-in/out & Location Batch — Offset Datetime & Geofence Acceptance Suite', async (t) => {
  const suffix = `${Date.now().toString().slice(-6)}`;
  const adminEmail = `offset.admin.${suffix}@test.local`;
  const adminPhone = `9822${suffix.padStart(6, '0').slice(-6)}`;
  const empPhone = `9833${suffix.padStart(6, '0').slice(-6)}`;
  const noGeoPhone = `9844${suffix.padStart(6, '0').slice(-6)}`;

  let adminToken = '';
  let branchId = '';
  let empToken = '';
  let noGeoToken = '';
  let visitId = '';

  const branchLat = 12.9716;
  const branchLng = 77.5946;
  const branchRadius = 150;

  await t.test('Setup isolated company, Default Branch with geofence, and location-restricted employees', async () => {
    const reg = await api<{ token: string }>(BASE, '/api/auth/register-company', {
      body: {
        companyName: `Offset Test Co ${suffix}`,
        timezone: 'Asia/Kolkata',
        adminName: 'Offset Admin',
        email: adminEmail,
        phone: adminPhone,
        password: 'Password@123',
      },
    });
    assert.equal(reg.status, 201, `Company registration failed: ${reg.text}`);
    adminToken = reg.data.token;

    const br = await api<{ _id: string }>(BASE, '/api/branches', {
      token: adminToken,
      body: {
        name: 'Default Branch',
        address: 'MG Road, Bengaluru',
        latitude: branchLat,
        longitude: branchLng,
        radiusMeters: branchRadius,
        workStartTime: '09:00',
        workEndTime: '18:00',
      },
    });
    assert.equal(br.status, 201, `Branch create failed: ${br.text}`);
    branchId = br.data._id;

    // Create location-restricted employee assigned to Default Branch (mirrors FT-109)
    const createEmp = await api<{ user: { _id: string } }>(BASE, '/api/users', {
      token: adminToken,
      body: {
        firstName: 'Krishna',
        lastName: 'Gupta',
        phone: empPhone,
        password: 'Password@123',
        role: 'employee',
        employeeCode: `FT-109-${suffix}`,
        branchId,
        config: {
          attendanceMethod: 'location-restricted',
          workStartTime: '09:00',
          workEndTime: '18:00',
        },
      },
    });
    assert.equal(createEmp.status, 201, `Employee create failed: ${createEmp.text}`);

    const empLogin = await api<{ token: string }>(BASE, '/api/mobile/login', {
      body: { phone: empPhone, password: 'Password@123' },
    });
    assert.equal(empLogin.status, 200, `Employee mobile login failed: ${empLogin.text}`);
    empToken = empLogin.data.token;

    // Create location-restricted employee WITHOUT any branch or attendanceLocation
    const createNoGeo = await api<{ user: { _id: string } }>(BASE, '/api/users', {
      token: adminToken,
      body: {
        firstName: 'Unassigned',
        lastName: 'Staff',
        phone: noGeoPhone,
        password: 'Password@123',
        role: 'employee',
        employeeCode: `FT-NOGEO-${suffix}`,
        config: {
          attendanceMethod: 'location-restricted',
          attendanceLocation: null,
          workStartTime: '09:00',
          workEndTime: '18:00',
        },
      },
    });
    assert.equal(createNoGeo.status, 201, `No-geofence employee create failed: ${createNoGeo.text}`);

    const noGeoLogin = await api<{ token: string }>(BASE, '/api/mobile/login', {
      body: { phone: noGeoPhone, password: 'Password@123' },
    });
    assert.equal(noGeoLogin.status, 200);
    noGeoToken = noGeoLogin.data.token;
  });

  await t.test('1. Attendance IN outside geofence with +05:30 time passes validation and returns OUTSIDE_GEOFENCE with distance & radius', async () => {
    const res = await api<{
      error: string;
      code: string;
      distanceMeters: number;
      allowedRadiusMeters: number;
    }>(BASE, '/api/mobile/attendance/in', {
      token: empToken,
      body: {
        planNote: 'Field beat start',
        time: '2026-12-15T15:31:00+05:30',
        location: { lat: 12.9900, lng: 77.6100 }, // ~2.6km away
      },
    });
    assert.equal(res.status, 400);
    assert.equal(res.data.code, 'OUTSIDE_GEOFENCE', `Expected OUTSIDE_GEOFENCE, got: ${res.text}`);
    assert.ok(res.data.distanceMeters > branchRadius, `Expected distanceMeters > ${branchRadius}`);
    assert.equal(res.data.allowedRadiusMeters, branchRadius);
    assert.notEqual(res.data.error, 'Invalid attendance IN payload');
  });

  await t.test('2. Attendance IN with missing branch/location geofence reports MISSING_ATTENDANCE_GEOFENCE clearly', async () => {
    const res = await api<{ error: string; code: string }>(BASE, '/api/mobile/attendance/in', {
      token: noGeoToken,
      body: {
        planNote: 'Missing geofence test',
        time: '2026-12-15T15:31:00+05:30',
        location: { lat: branchLat, lng: branchLng },
      },
    });
    assert.equal(res.status, 400);
    assert.equal(res.data.code, 'MISSING_ATTENDANCE_GEOFENCE', `Got: ${res.text}`);
    assert.notEqual(res.data.error, 'Invalid attendance IN payload');
  });

  await t.test('3. Attendance IN with +05:30 offset time inside geofence succeeds (201)', async () => {
    const res = await api<{ attendanceDay: { _id: string; date: string; inTime: string } }>(
      BASE,
      '/api/mobile/attendance/in',
      {
        token: empToken,
        body: {
          planNote: 'On-site clock in',
          time: '2026-12-15T15:31:00+05:30',
          location: { lat: branchLat, lng: branchLng, address: 'Default Branch' },
          batteryLevel: 88,
        },
      }
    );
    assert.equal(res.status, 201, `Attendance IN (+05:30) failed: ${res.text}`);
    assert.equal(res.data.attendanceDay.date, '2026-12-15');
    assert.equal(res.data.attendanceDay.inTime, '2026-12-15T15:31:00+05:30');
  });

  await t.test('4. Attendance IN with UTC Z timestamp on next day succeeds (201)', async () => {
    const res = await api<{ attendanceDay: { _id: string; date: string; inTime: string } }>(
      BASE,
      '/api/mobile/attendance/in',
      {
        token: empToken,
        body: {
          planNote: 'UTC Z clock in',
          time: '2026-12-16T04:00:00Z',
          location: { lat: branchLat, lng: branchLng },
        },
      }
    );
    assert.equal(res.status, 201, `Attendance IN (UTC Z) failed: ${res.text}`);
    assert.equal(res.data.attendanceDay.date, '2026-12-16');
    assert.equal(res.data.attendanceDay.inTime, '2026-12-16T04:00:00Z');
  });

  await t.test('5. Invalid time returns 400 with details.fieldErrors.time', async () => {
    const res = await api<{
      error: string;
      details: { fieldErrors: Record<string, string[]> };
    }>(BASE, '/api/mobile/attendance/in', {
      token: empToken,
      body: {
        planNote: 'Invalid time',
        time: '2026-12-15 15:31:00',
        location: { lat: branchLat, lng: branchLng },
      },
    });
    assert.equal(res.status, 400);
    assert.equal(res.data.error, 'Invalid attendance IN payload');
    assert.ok(
      Array.isArray(res.data.details?.fieldErrors?.time) &&
        res.data.details.fieldErrors.time.length > 0,
      `Expected details.fieldErrors.time, got: ${res.text}`
    );
  });

  await t.test('6. Visit check-in, visit checkout, location batch, and Attendance OUT all accept +05:30 timestamps', async () => {
    const checkin = await api<{ visit: { _id: string; checkinTime: string } }>(
      BASE,
      '/api/mobile/visits/checkin',
      {
        token: empToken,
        body: {
          customerName: 'Metro Distributors',
          eventType: 'visit',
          time: '2026-12-15T16:00:00+05:30',
          location: { lat: 12.972, lng: 77.595 },
        },
      }
    );
    assert.equal(checkin.status, 201, `Visit check-in (+05:30) failed: ${checkin.text}`);
    visitId = checkin.data.visit._id;

    const checkout = await api<{ visit: { _id: string; status: string } }>(
      BASE,
      `/api/mobile/visits/${visitId}/checkout`,
      {
        token: empToken,
        body: {
          notes: 'Completed meeting',
          peopleMetCount: 2,
          time: '2026-12-15T16:30:00+05:30',
          location: { lat: 12.9721, lng: 77.5951 },
        },
      }
    );
    assert.equal(checkout.status, 200, `Visit checkout (+05:30) failed: ${checkout.text}`);
    assert.equal(checkout.data.visit.status, 'completed');

    const batch = await api<{ accepted: number }>(BASE, '/api/mobile/locations/batch', {
      token: empToken,
      body: {
        points: [
          {
            clientPointId: `pt-offset-${suffix}-1`,
            timestamp: '2026-12-15T16:05:00+05:30',
            latitude: 12.9722,
            longitude: 77.5952,
          },
          {
            clientPointId: `pt-utc-${suffix}-2`,
            timestamp: '2026-12-15T10:45:00Z',
            latitude: 12.9725,
            longitude: 77.5955,
          },
        ],
      },
    });
    assert.equal(batch.status, 200, `Location batch (+05:30 & Z) failed: ${batch.text}`);
    assert.equal(batch.data.accepted, 2);

    const out = await api<{ attendanceDay: { outTime: string } }>(
      BASE,
      '/api/mobile/attendance/out',
      {
        token: empToken,
        body: {
          endNote: 'Shift complete',
          time: '2026-12-15T18:05:00+05:30',
          location: { lat: branchLat, lng: branchLng },
        },
      }
    );
    assert.equal(out.status, 200, `Attendance OUT (+05:30) failed: ${out.text}`);
    assert.equal(out.data.attendanceDay.outTime, '2026-12-15T18:05:00+05:30');
  });
});

test('Server-side validation rejection logging emits endpoint, userId, and fieldErrors without secrets', async () => {
  await db.connect();
  const anyUser = await db.findOne('users', (u) => u.status === 'active');
  assert.ok(anyUser, 'Expected at least one active user in store');

  const token = signAuthToken({
    userId: anyUser._id,
    companyId: anyUser.companyId,
    role: anyUser.role,
  });

  const app = express();
  app.use(express.json());
  app.use('/api/mobile', mobileRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const loggedWarnings: string[] = [];
  const originalWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    loggedWarnings.push(args.map((a) => String(a)).join(' '));
  };

  try {
    const res = await api<{
      error: string;
      details: { fieldErrors: Record<string, string[]> };
    }>(baseUrl, '/api/mobile/attendance/in', {
      token,
      body: {
        time: 'bad-timestamp',
        location: { lat: 12.9716, lng: 77.5946 },
      },
    });
    assert.equal(res.status, 400);
    assert.ok(res.data.details.fieldErrors.time?.length > 0);

    const logLine = loggedWarnings.find((l) => l.includes('[FieldTrack][ValidationRejected]'));
    assert.ok(logLine, `Expected server log entry, captured: ${JSON.stringify(loggedWarnings)}`);
    assert.ok(logLine.includes('POST /api/mobile/attendance/in'));
    assert.ok(logLine.includes(anyUser._id));
    assert.ok(logLine.includes('"time"'));
    assert.equal(logLine.includes(token), false, 'Server log must never contain auth token');
  } finally {
    console.warn = originalWarn;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

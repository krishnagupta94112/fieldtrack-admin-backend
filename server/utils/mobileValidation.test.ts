import test from 'node:test';
import assert from 'node:assert/strict';
import {
  attendanceInSchema,
  attendanceOutSchema,
  isoOffsetDateTimeSchema,
  locationBatchSchema,
  logMobileValidationRejection,
  resolveEffectiveGeofence,
  visitCheckinSchema,
  visitCheckoutSchema,
} from './mobileValidation';

test('isoOffsetDateTimeSchema accepts +05:30 offset, negative offsets, fractional seconds, and UTC Z', () => {
  assert.equal(isoOffsetDateTimeSchema.safeParse('2026-12-15T15:31:00+05:30').success, true);
  assert.equal(isoOffsetDateTimeSchema.safeParse('2026-12-15T15:31:00.250+05:30').success, true);
  assert.equal(isoOffsetDateTimeSchema.safeParse('2026-12-15T02:01:00-08:00').success, true);
  assert.equal(isoOffsetDateTimeSchema.safeParse('2026-12-15T10:01:00Z').success, true);
  assert.equal(isoOffsetDateTimeSchema.safeParse('2026-12-15T10:01:00.500Z').success, true);
});

test('isoOffsetDateTimeSchema rejects malformed timestamps and timestamps missing timezone/offset', () => {
  const bad1 = isoOffsetDateTimeSchema.safeParse('not-a-timestamp');
  assert.equal(bad1.success, false);

  const bad2 = isoOffsetDateTimeSchema.safeParse('2026-12-15T15:31:00');
  assert.equal(bad2.success, false);

  const bad3 = isoOffsetDateTimeSchema.safeParse('2026-12-15');
  assert.equal(bad3.success, false);
});

test('attendanceInSchema accepts +05:30 and Z timestamps and reports fieldErrors.time on invalid time', () => {
  const offsetRes = attendanceInSchema.safeParse({
    planNote: 'Starting morning beat',
    time: '2026-12-15T15:31:00+05:30',
    location: { lat: 12.9716, lng: 77.5946 },
  });
  assert.equal(offsetRes.success, true);

  const utcRes = attendanceInSchema.safeParse({
    planNote: 'Starting morning beat',
    time: '2026-12-15T10:01:00Z',
    location: { lat: 12.9716, lng: 77.5946 },
  });
  assert.equal(utcRes.success, true);

  const invalidRes = attendanceInSchema.safeParse({
    planNote: 'Bad time test',
    time: '2026/12/15 15:31',
    location: { lat: 12.9716, lng: 77.5946 },
  });
  assert.equal(invalidRes.success, false);
  if (!invalidRes.success) {
    const flat = invalidRes.error.flatten();
    assert.ok(Array.isArray(flat.fieldErrors.time) && flat.fieldErrors.time.length > 0);
  }
});

test('attendanceOutSchema, visitCheckinSchema, visitCheckoutSchema, and locationBatchSchema accept +05:30 and UTC Z', () => {
  assert.equal(
    attendanceOutSchema.safeParse({
      endNote: 'Day complete',
      time: '2026-12-15T18:05:00+05:30',
      location: { lat: 12.9716, lng: 77.5946 },
    }).success,
    true
  );

  assert.equal(
    visitCheckinSchema.safeParse({
      customerName: 'Apex Retail',
      time: '2026-12-15T16:10:00+05:30',
      location: { lat: 12.972, lng: 77.595 },
    }).success,
    true
  );

  assert.equal(
    visitCheckoutSchema.safeParse({
      notes: 'Order collected',
      time: '2026-12-15T16:40:00+05:30',
      location: { lat: 12.972, lng: 77.595 },
    }).success,
    true
  );

  assert.equal(
    locationBatchSchema.safeParse({
      points: [
        {
          clientPointId: 'pt-ist-1',
          timestamp: '2026-12-15T15:35:00+05:30',
          latitude: 12.972,
          longitude: 77.595,
        },
        {
          clientPointId: 'pt-utc-2',
          timestamp: '2026-12-15T10:10:00Z',
          latitude: 12.973,
          longitude: 77.596,
        },
      ],
    }).success,
    true
  );
});

test('logMobileValidationRejection emits endpoint, userId, and fieldErrors without secrets', () => {
  const captured: string[] = [];
  const line = logMobileValidationRejection({
    endpoint: 'POST /api/mobile/attendance/in',
    userId: 'user-ft-109',
    details: { formErrors: [], fieldErrors: { time: ['Invalid ISO datetime'] } },
    logger: (msg) => captured.push(msg),
  });

  assert.equal(captured.length, 1);
  assert.equal(captured[0], line);
  assert.match(line, /POST \/api\/mobile\/attendance\/in/);
  assert.match(line, /user-ft-109/);
  assert.match(line, /"time":\["Invalid ISO datetime"\]/);
  assert.equal(line.includes('Bearer'), false);
});

test('resolveEffectiveGeofence checks precedence and detects missing or invalid coordinates', () => {
  const fromBranch = resolveEffectiveGeofence({
    userAttendanceLocation: null,
    savedLocation: null,
    workLocation: null,
    branch: { latitude: 12.9716, longitude: 77.5946, radiusMeters: 150 },
  });
  assert.equal(fromBranch.source, 'branch');
  assert.deepEqual(fromBranch.geofence, { lat: 12.9716, lng: 77.5946, radiusMeters: 150 });

  const fromWorkLoc = resolveEffectiveGeofence({
    userAttendanceLocation: null,
    savedLocation: null,
    workLocation: { latitude: 19.076, longitude: 72.8777, radiusMeters: 200 },
    branch: { latitude: 12.9716, longitude: 77.5946, radiusMeters: 150 },
  });
  assert.equal(fromWorkLoc.source, 'work-location');
  assert.deepEqual(fromWorkLoc.geofence, { lat: 19.076, lng: 72.8777, radiusMeters: 200 });

  const missing = resolveEffectiveGeofence({
    userAttendanceLocation: null,
    savedLocation: null,
    workLocation: null,
    branch: null,
  });
  assert.equal(missing.geofence, null);
  assert.equal(missing.source, null);

  const corrupted = resolveEffectiveGeofence({
    userAttendanceLocation: null,
    savedLocation: null,
    workLocation: null,
    branch: { latitude: Number.NaN, longitude: 77.5946, radiusMeters: 0 },
  });
  assert.equal(corrupted.geofence, null);
  assert.equal(corrupted.source, null);
});

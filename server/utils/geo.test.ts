import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeLocationStream,
  computeEarlyByMinutes,
  computeLateByMinutes,
  formatDateInTimezone,
  haversineDistanceKm,
  isWithinGeofence,
} from './geo';
import type { LocationPointDoc, VisitDoc } from '../types';

function makePoint(
  idx: number,
  isoTime: string,
  lat: number,
  lng: number,
  overrides: Partial<LocationPointDoc> = {}
): LocationPointDoc {
  return {
    _id: `pt-${idx}`,
    companyId: 'c1',
    userId: 'u1',
    attendanceDayId: 'd1',
    timestamp: isoTime,
    latitude: lat,
    longitude: lng,
    accuracyMeters: 10,
    speedKmh: 20,
    batteryLevel: 85,
    isMock: false,
    source: 'gps',
    clientPointId: `client-${idx}`,
    createdAt: isoTime,
    ...overrides,
  };
}

test('haversineDistanceKm calculates realistic distance accurately', () => {
  // Bengaluru MG Road to Koramangala (~4.7 km)
  const km = haversineDistanceKm(12.9756, 77.6066, 12.9352, 77.6245);
  assert.ok(km > 4.5 && km < 5.2, `Expected ~4.9km, got ${km}`);
});

test('isWithinGeofence enforces radius strictly', () => {
  const branch = { lat: 12.9716, lng: 77.5946 };
  const inside = isWithinGeofence({ lat: 12.972, lng: 77.595 }, branch, 200);
  assert.equal(inside.within, true);
  assert.ok(inside.distanceMeters <= 200);

  const outside = isWithinGeofence({ lat: 12.98, lng: 77.61 }, branch, 200);
  assert.equal(outside.within, false);
  assert.ok(outside.distanceMeters > 1000);
});

test('analyzeLocationStream detects >15m GPS gaps and never invents distance across them', () => {
  const points: LocationPointDoc[] = [
    makePoint(1, '2026-12-13T03:30:00.000Z', 12.9716, 77.5946),
    makePoint(2, '2026-12-13T03:35:00.000Z', 12.9756, 77.6006), // ~0.79 km
    // 25 minute GPS gap -> jumps 4 km away
    makePoint(3, '2026-12-13T04:00:00.000Z', 12.9352, 77.6245),
    makePoint(4, '2026-12-13T04:05:00.000Z', 12.9302, 77.6285), // ~0.7 km
  ];

  const analysis = analyzeLocationStream(points, [], { trackingEnabled: true });
  assert.equal(analysis.gaps.length, 1);
  assert.equal(analysis.locationGapMinutes, 25);
  assert.equal(analysis.segments.length, 3); // solid, gap, solid
  assert.equal(analysis.segments[1].type, 'gap');
  // Distance should only include segment 1 (~0.79km) + segment 2 (~0.70km) ≈ 1.49km, NOT the 4.5km gap
  assert.ok(
    analysis.totalDistanceKm > 1.2 && analysis.totalDistanceKm < 1.8,
    `Expected ~1.49km without gap distance, got ${analysis.totalDistanceKm}`
  );
});

test('analyzeLocationStream detects >10m waiting clusters outside visits and flags mock points', () => {
  const points: LocationPointDoc[] = [
    makePoint(1, '2026-12-13T04:00:00.000Z', 12.9716, 77.5946, { speedKmh: 0 }),
    makePoint(2, '2026-12-13T04:06:00.000Z', 12.97165, 77.59462, { speedKmh: 0 }),
    makePoint(3, '2026-12-13T04:14:00.000Z', 12.97162, 77.59461, { speedKmh: 0 }),
    // Mock point should be flagged and excluded from valid distance
    makePoint(4, '2026-12-13T04:15:00.000Z', 13.5, 78.1, { isMock: true }),
    makePoint(5, '2026-12-13T04:20:00.000Z', 12.98, 77.605, { speedKmh: 28 }),
  ];

  const visits: VisitDoc[] = [];
  const analysis = analyzeLocationStream(points, visits, { trackingEnabled: true });
  assert.equal(analysis.mockLocationCount, 1);
  assert.equal(analysis.waitingClusters.length, 1);
  assert.equal(analysis.waitingMinutes, 14);
  assert.equal(analysis.validPointCount, 4);
  // Ensure mock jump (70+ km) did not pollute totalDistanceKm
  assert.ok(analysis.totalDistanceKm < 3, `Mock point polluted distance: ${analysis.totalDistanceKm}`);
});

test('timezone date formatting and late/early calculations work in Asia/Kolkata', () => {
  // 2026-12-13T03:45:00Z = 09:15 IST (15 min late for 09:00 start)
  assert.equal(formatDateInTimezone('2026-12-13T03:45:00.000Z', 'Asia/Kolkata'), '2026-12-13');
  assert.equal(computeLateByMinutes('2026-12-13T03:45:00.000Z', '09:00', 'Asia/Kolkata'), 15);
  // 2026-12-13T12:10:00Z = 17:40 IST (20 min early for 18:00 end)
  assert.equal(computeEarlyByMinutes('2026-12-13T12:10:00.000Z', '18:00', 'Asia/Kolkata'), 20);
});

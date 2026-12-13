import type { LocationPointDoc, VisitDoc } from '../types';

const EARTH_RADIUS_KM = 6371;
export const LOCATION_GAP_THRESHOLD_MINUTES = 15;
export const WAITING_CLUSTER_THRESHOLD_MINUTES = 10;
export const WAITING_RADIUS_METERS = 65;

export function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  return haversineDistanceKm(lat1, lng1, lat2, lng2) * 1000;
}

export function isWithinGeofence(
  point: { lat: number; lng: number },
  center: { lat: number; lng: number },
  radiusMeters: number
): { within: boolean; distanceMeters: number } {
  const distanceMeters = Math.round(
    haversineDistanceMeters(point.lat, point.lng, center.lat, center.lng)
  );
  return {
    within: distanceMeters <= radiusMeters,
    distanceMeters,
  };
}

/**
 * Format an ISO timestamp or Date to YYYY-MM-DD in a specific IANA timezone.
 */
export function formatDateInTimezone(dateInput: Date | string, timezone: string): string {
  const date = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone || 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

/**
 * Returns minutes since midnight (0..1439) for a timestamp in the target IANA timezone.
 */
export function getMinutesOfDayInTimezone(dateInput: Date | string, timezone: string): number {
  const date = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone || 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') % 24;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  return hour * 60 + minute;
}

export function parseHHMM(hhmm: string): number {
  const [h, m] = hhmm.split(':').map((n) => Number(n));
  if (Number.isNaN(h) || Number.isNaN(m)) return 0;
  return h * 60 + m;
}

export function computeLateByMinutes(
  inTimeIso: string,
  workStartTime: string,
  timezone: string
): number {
  const actual = getMinutesOfDayInTimezone(inTimeIso, timezone);
  const expected = parseHHMM(workStartTime);
  return Math.max(0, actual - expected);
}

export function computeEarlyByMinutes(
  outTimeIso: string,
  workEndTime: string,
  timezone: string
): number {
  const actual = getMinutesOfDayInTimezone(outTimeIso, timezone);
  const expected = parseHHMM(workEndTime);
  return Math.max(0, expected - actual);
}

export interface RouteSegment {
  type: 'solid' | 'gap';
  points: Array<{ lat: number; lng: number; timestamp: string; isMock: boolean; speedKmh: number }>;
  durationMinutes?: number;
  distanceKm?: number;
}

export interface LocationGapEvent {
  startTime: string;
  endTime: string;
  durationMinutes: number;
  from: { lat: number; lng: number };
  to: { lat: number; lng: number };
}

export interface WaitingClusterEvent {
  startTime: string;
  endTime: string;
  durationMinutes: number;
  location: { lat: number; lng: number };
  pointCount: number;
}

export interface AnalyzedLocationStream {
  totalDistanceKm: number;
  validPointCount: number;
  totalPointCount: number;
  mockLocationCount: number;
  locationGapMinutes: number;
  waitingMinutes: number;
  gaps: LocationGapEvent[];
  waitingClusters: WaitingClusterEvent[];
  segments: RouteSegment[];
  mockPoints: LocationPointDoc[];
  lastPoint: LocationPointDoc | null;
}

function isTimestampDuringVisit(tsMs: number, visits: VisitDoc[]): boolean {
  for (const v of visits) {
    const start = new Date(v.checkinTime).getTime();
    const end = v.checkoutTime ? new Date(v.checkoutTime).getTime() : start + 30 * 60 * 1000;
    if (tsMs >= start - 60_000 && tsMs <= end + 60_000) {
      return true;
    }
  }
  return false;
}

/**
 * Pure server-side telemetry computation:
 * - Never invents distance across GPS gaps (>15m) or mock-location points.
 * - Separates continuous solid GPS segments from dashed gap segments.
 * - Detects stationary waiting clusters (>10m within 65m) outside customer visits.
 * - Flags every mock point explicitly.
 */
export function analyzeLocationStream(
  rawPoints: LocationPointDoc[],
  visits: VisitDoc[],
  options: {
    trackingEnabled: boolean;
    inTime?: string | null;
    outTime?: string | null;
  }
): AnalyzedLocationStream {
  const sorted = [...rawPoints].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );

  const mockPoints = sorted.filter((p) => p.isMock);
  const genuinePoints = sorted.filter((p) => !p.isMock);
  const gaps: LocationGapEvent[] = [];
  const segments: RouteSegment[] = [];

  let totalDistanceKm = 0;
  let locationGapMinutes = 0;

  if (genuinePoints.length > 0) {
    let currentSolid: RouteSegment = {
      type: 'solid',
      points: [
        {
          lat: genuinePoints[0].latitude,
          lng: genuinePoints[0].longitude,
          timestamp: genuinePoints[0].timestamp,
          isMock: false,
          speedKmh: genuinePoints[0].speedKmh,
        },
      ],
      distanceKm: 0,
    };

    for (let i = 1; i < genuinePoints.length; i++) {
      const prev = genuinePoints[i - 1];
      const curr = genuinePoints[i];
      const deltaMinutes =
        (new Date(curr.timestamp).getTime() - new Date(prev.timestamp).getTime()) / 60_000;

      if (options.trackingEnabled && deltaMinutes > LOCATION_GAP_THRESHOLD_MINUTES) {
        // Close current solid segment
        segments.push(currentSolid);
        const gapDuration = Math.round(deltaMinutes);
        locationGapMinutes += gapDuration;
        gaps.push({
          startTime: prev.timestamp,
          endTime: curr.timestamp,
          durationMinutes: gapDuration,
          from: { lat: prev.latitude, lng: prev.longitude },
          to: { lat: curr.latitude, lng: curr.longitude },
        });
        // Explicit dashed gap segment — distance is NOT invented across this gap
        segments.push({
          type: 'gap',
          durationMinutes: gapDuration,
          points: [
            {
              lat: prev.latitude,
              lng: prev.longitude,
              timestamp: prev.timestamp,
              isMock: false,
              speedKmh: prev.speedKmh,
            },
            {
              lat: curr.latitude,
              lng: curr.longitude,
              timestamp: curr.timestamp,
              isMock: false,
              speedKmh: curr.speedKmh,
            },
          ],
        });
        // Start a fresh solid segment from curr
        currentSolid = {
          type: 'solid',
          points: [
            {
              lat: curr.latitude,
              lng: curr.longitude,
              timestamp: curr.timestamp,
              isMock: false,
              speedKmh: curr.speedKmh,
            },
          ],
          distanceKm: 0,
        };
      } else {
        const segDist = haversineDistanceKm(
          prev.latitude,
          prev.longitude,
          curr.latitude,
          curr.longitude
        );
        // Ignore tiny GPS jitter (< 8 meters) when speed is ~0
        const effectiveDist = segDist < 0.008 && curr.speedKmh < 1 ? 0 : segDist;
        totalDistanceKm += effectiveDist;
        currentSolid.distanceKm = (currentSolid.distanceKm ?? 0) + effectiveDist;
        currentSolid.points.push({
          lat: curr.latitude,
          lng: curr.longitude,
          timestamp: curr.timestamp,
          isMock: false,
          speedKmh: curr.speedKmh,
        });
      }
    }
    segments.push(currentSolid);
  }

  // Stationary waiting cluster detection (> 10 minutes within WAITING_RADIUS_METERS, outside visits)
  const waitingClusters: WaitingClusterEvent[] = [];
  let waitingMinutes = 0;

  let clusterStartIdx = 0;
  while (clusterStartIdx < genuinePoints.length) {
    const anchor = genuinePoints[clusterStartIdx];
    let endIdx = clusterStartIdx;

    while (endIdx + 1 < genuinePoints.length) {
      const next = genuinePoints[endIdx + 1];
      const gapFromPrev =
        (new Date(next.timestamp).getTime() -
          new Date(genuinePoints[endIdx].timestamp).getTime()) /
        60_000;
      if (gapFromPrev > LOCATION_GAP_THRESHOLD_MINUTES) break;

      const distMeters = haversineDistanceMeters(
        anchor.latitude,
        anchor.longitude,
        next.latitude,
        next.longitude
      );
      if (distMeters <= WAITING_RADIUS_METERS) {
        endIdx++;
      } else {
        break;
      }
    }

    if (endIdx > clusterStartIdx) {
      const startMs = new Date(genuinePoints[clusterStartIdx].timestamp).getTime();
      const endMs = new Date(genuinePoints[endIdx].timestamp).getTime();
      const durationMin = Math.round((endMs - startMs) / 60_000);
      const midMs = (startMs + endMs) / 2;

      if (
        durationMin > WAITING_CLUSTER_THRESHOLD_MINUTES &&
        !isTimestampDuringVisit(midMs, visits)
      ) {
        waitingMinutes += durationMin;
        waitingClusters.push({
          startTime: genuinePoints[clusterStartIdx].timestamp,
          endTime: genuinePoints[endIdx].timestamp,
          durationMinutes: durationMin,
          location: { lat: anchor.latitude, lng: anchor.longitude },
          pointCount: endIdx - clusterStartIdx + 1,
        });
      }
      clusterStartIdx = endIdx + 1;
    } else {
      clusterStartIdx++;
    }
  }

  const lastPoint = sorted.length > 0 ? sorted[sorted.length - 1] : null;

  return {
    totalDistanceKm: Math.round(totalDistanceKm * 100) / 100,
    validPointCount: genuinePoints.length,
    totalPointCount: sorted.length,
    mockLocationCount: mockPoints.length,
    locationGapMinutes,
    waitingMinutes,
    gaps,
    waitingClusters,
    segments,
    mockPoints,
    lastPoint,
  };
}

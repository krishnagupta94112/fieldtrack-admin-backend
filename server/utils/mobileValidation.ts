import { z } from 'zod';
import type { AttendanceLocationConfig, BranchDoc, LocationDoc } from '../types';

/**
 * Accepts ISO-8601 datetime strings with either UTC "Z" or explicit numeric timezone
 * offsets (e.g. "2026-12-15T15:31:00+05:30", "2026-12-15T10:01:00Z").
 * Rejects timestamps without timezone/offset or malformed date strings.
 */
export const isoOffsetDateTimeSchema = z.iso.datetime({ offset: true });

export const mobileLocationObjectSchema = z.object({
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  address: z.string().max(300).optional(),
});

export const attendanceInSchema = z.object({
  planNote: z.string().trim().max(500).optional().default(''),
  time: isoOffsetDateTimeSchema.optional(),
  location: mobileLocationObjectSchema,
  batteryLevel: z.number().min(0).max(100).nullable().optional(),
});

export const attendanceOutSchema = z.object({
  endNote: z.string().trim().max(500).optional().default(''),
  time: isoOffsetDateTimeSchema.optional(),
  location: mobileLocationObjectSchema,
  batteryLevel: z.number().min(0).max(100).nullable().optional(),
});

export const visitCheckinSchema = z.object({
  customerId: z.string().nullable().optional(),
  locationId: z.string().nullable().optional(),
  taskId: z.string().nullable().optional(),
  customerName: z.string().trim().min(2).max(160).optional(),
  eventType: z
    .enum(['visit', 'meeting', 'campaign', 'delivery', 'service', 'other'])
    .optional()
    .default('visit'),
  peopleMetCount: z.coerce.number().int().min(0).max(500).optional().default(1),
  notes: z.string().trim().max(1000).optional().default(''),
  time: isoOffsetDateTimeSchema.optional(),
  requiresApproval: z.union([z.boolean(), z.string()]).optional(),
  location: mobileLocationObjectSchema,
});

export const visitCheckoutSchema = z.object({
  eventType: z
    .enum(['visit', 'meeting', 'campaign', 'delivery', 'service', 'other'])
    .optional(),
  peopleMetCount: z.coerce.number().int().min(0).max(500).optional(),
  notes: z.string().trim().max(1000).optional(),
  time: isoOffsetDateTimeSchema.optional(),
  location: mobileLocationObjectSchema.nullable().optional(),
});

export const locationBatchSchema = z.object({
  points: z
    .array(
      z.object({
        clientPointId: z.string().trim().min(1).max(120),
        timestamp: isoOffsetDateTimeSchema,
        latitude: z.number().finite().min(-90).max(90),
        longitude: z.number().finite().min(-180).max(180),
        accuracyMeters: z.number().min(0).max(50000).optional().default(12),
        speedKmh: z.number().min(0).max(500).optional().default(0),
        batteryLevel: z.number().min(0).max(100).nullable().optional().default(null),
        isMock: z.boolean().optional().default(false),
        source: z.enum(['gps', 'network', 'manual']).optional().default('gps'),
      })
    )
    .min(1)
    .max(500),
});

export interface FlattenedValidationDetails {
  formErrors: string[];
  fieldErrors: Record<string, string[] | undefined>;
}

/**
 * Logs mobile validation rejections to server stdout/stderr (visible in Render logs)
 * with strictly non-sensitive metadata: endpoint, userId, and Zod fieldErrors/formErrors.
 * Never logs Authorization headers, JWTs, passwords, or raw request payloads.
 */
export function logMobileValidationRejection(params: {
  endpoint: string;
  userId: string | null | undefined;
  details: FlattenedValidationDetails;
  logger?: (message: string) => void;
}): string {
  const entry = {
    endpoint: params.endpoint,
    userId: params.userId ?? 'anonymous',
    fieldErrors: params.details.fieldErrors,
    formErrors: params.details.formErrors,
  };
  const line = `[FieldTrack][ValidationRejected] ${JSON.stringify(entry)}`;
  (params.logger ?? console.warn)(line);
  return line;
}

export function isValidGeofence(
  candidate: { lat?: unknown; lng?: unknown; radiusMeters?: unknown } | null | undefined
): candidate is AttendanceLocationConfig {
  if (!candidate) return false;
  const { lat, lng, radiusMeters } = candidate;
  return (
    typeof lat === 'number' &&
    Number.isFinite(lat) &&
    lat >= -90 &&
    lat <= 90 &&
    typeof lng === 'number' &&
    Number.isFinite(lng) &&
    lng >= -180 &&
    lng <= 180 &&
    typeof radiusMeters === 'number' &&
    Number.isFinite(radiusMeters) &&
    radiusMeters > 0
  );
}

export type GeofenceSource = 'user-config' | 'saved-location' | 'work-location' | 'branch';

export function resolveEffectiveGeofence(params: {
  userAttendanceLocation?: AttendanceLocationConfig | null;
  savedLocation?: Pick<LocationDoc, 'latitude' | 'longitude' | 'radiusMeters'> | null;
  workLocation?:
    | Pick<LocationDoc, 'latitude' | 'longitude' | 'radiusMeters'>
    | Pick<BranchDoc, 'latitude' | 'longitude' | 'radiusMeters'>
    | null;
  branch?: Pick<BranchDoc, 'latitude' | 'longitude' | 'radiusMeters'> | null;
}): { geofence: AttendanceLocationConfig | null; source: GeofenceSource | null } {
  if (isValidGeofence(params.userAttendanceLocation)) {
    return {
      geofence: {
        lat: params.userAttendanceLocation.lat,
        lng: params.userAttendanceLocation.lng,
        radiusMeters: params.userAttendanceLocation.radiusMeters,
      },
      source: 'user-config',
    };
  }

  if (params.savedLocation) {
    const candidate = {
      lat: params.savedLocation.latitude,
      lng: params.savedLocation.longitude,
      radiusMeters: params.savedLocation.radiusMeters,
    };
    if (isValidGeofence(candidate)) {
      return { geofence: candidate, source: 'saved-location' };
    }
  }

  if (params.workLocation) {
    const candidate = {
      lat: params.workLocation.latitude,
      lng: params.workLocation.longitude,
      radiusMeters: params.workLocation.radiusMeters,
    };
    if (isValidGeofence(candidate)) {
      return { geofence: candidate, source: 'work-location' };
    }
  }

  if (params.branch) {
    const candidate = {
      lat: params.branch.latitude,
      lng: params.branch.longitude,
      radiusMeters: params.branch.radiusMeters,
    };
    if (isValidGeofence(candidate)) {
      return { geofence: candidate, source: 'branch' };
    }
  }

  return { geofence: null, source: null };
}

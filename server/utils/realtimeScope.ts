import type { AuthContextPayload, UserDoc } from '../types';
import { getAccessibleUserIds } from './permissions';

export type RealtimeEntity =
  | 'customer'
  | 'attendance'
  | 'visit'
  | 'task'
  | 'leave'
  | 'reimbursement'
  | 'location'
  | 'notification'
  | 'user'
  | 'branch'
  | 'saved_location';

export interface RealtimeEventMessage {
  eventId: string;
  type: string;
  entity: RealtimeEntity;
  id: string;
  action: string;
  at: string;
  payload: Record<string, unknown>;
}

export interface EventAudience {
  companyId: string;
  /** Subject user IDs whose record changed (checked against manager subtree & employee self). */
  subjectUserIds?: string[];
  /** Direct recipient user IDs (required for personal notifications; also used for previous/new assignees). */
  recipientUserIds?: string[];
  /** Visible to every active user in the company (e.g. unassigned customer pool, branch/location changes). */
  companyWide?: boolean;
  /** Restrict to admins & managers with subtree visibility (excludes employees). */
  adminsAndManagersOnly?: boolean;
}

export const LOCATION_EVENT_THROTTLE_MS = 10_000;

/**
 * Pure multi-tenant + RBAC + manager-subtree access check for real-time events.
 * Guarantees:
 * 1. Cross-company events are ALWAYS blocked.
 * 2. Personal notifications are ONLY delivered to their intended recipientUserIds.
 * 3. Managers only see company-wide events, direct events, or events whose subjectUserIds
 *    intersect their reporting subtree (never peer teams).
 * 4. Employees only see company-wide (non-admin-only) events or events directly concerning themselves.
 */
export function canSubscriberReceiveEvent(
  subscriber: AuthContextPayload,
  entity: RealtimeEntity,
  audience: EventAudience,
  companyUsers: Array<Pick<UserDoc, '_id' | 'companyId' | 'reportingTo'>>
): boolean {
  // Hard multi-tenant boundary
  if (!subscriber.companyId || subscriber.companyId !== audience.companyId) {
    return false;
  }

  const recipients = audience.recipientUserIds ?? [];
  const subjects = audience.subjectUserIds ?? [];

  // Notifications are strictly per-recipient
  if (entity === 'notification') {
    return recipients.includes(subscriber.userId);
  }

  if (subscriber.role === 'super_admin' || subscriber.role === 'admin') {
    return true;
  }

  if (subscriber.role === 'manager') {
    if (audience.companyWide) return true;
    if (recipients.includes(subscriber.userId)) return true;
    if (subjects.length === 0) return false;

    const accessible = getAccessibleUserIds(subscriber, companyUsers);
    return subjects.some((uid) => accessible.has(uid));
  }

  // employee role
  if (audience.adminsAndManagersOnly) {
    return false;
  }
  if (audience.companyWide) {
    return true;
  }
  return recipients.includes(subscriber.userId) || subjects.includes(subscriber.userId);
}

/**
 * Returns true if enough time has elapsed to emit another location update for a user.
 */
export function shouldEmitThrottledLocation(
  lastEmittedAtMs: number | undefined,
  nowMs: number,
  throttleMs: number = LOCATION_EVENT_THROTTLE_MS
): boolean {
  if (lastEmittedAtMs === undefined) return true;
  return nowMs - lastEmittedAtMs >= throttleMs;
}

/**
 * Parses JWT expiry expressions like '24h', '7d', '30m', '3600' into seconds
 * so the HttpOnly session cookie Max-Age matches the JWT lifetime.
 */
export function parseJwtExpirySeconds(raw: string | undefined, fallbackSeconds = 86_400): number {
  if (!raw) return fallbackSeconds;
  const trimmed = raw.trim().toLowerCase();
  if (/^\d+$/.test(trimmed)) {
    const n = Number(trimmed);
    return n > 0 ? n : fallbackSeconds;
  }
  const match = /^(\d+)\s*(s|m|h|d)$/.exec(trimmed);
  if (!match) return fallbackSeconds;
  const val = Number(match[1]);
  const unit = match[2];
  if (val <= 0) return fallbackSeconds;
  switch (unit) {
    case 's':
      return val;
    case 'm':
      return val * 60;
    case 'h':
      return val * 3600;
    case 'd':
      return val * 86_400;
    default:
      return fallbackSeconds;
  }
}

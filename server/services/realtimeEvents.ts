import crypto from 'node:crypto';
import type { Response } from 'express';
import { db } from '../db/store';
import type { AuthContextPayload } from '../types';
import {
  canSubscriberReceiveEvent,
  LOCATION_EVENT_THROTTLE_MS,
  shouldEmitThrottledLocation,
  type EventAudience,
  type RealtimeEntity,
  type RealtimeEventMessage,
} from '../utils/realtimeScope';

interface SseClient {
  id: string;
  auth: AuthContextPayload;
  res: Response;
  connectedAt: number;
}

interface StreamTicket {
  auth: AuthContextPayload;
  expiresAt: number;
}

const HEARTBEAT_INTERVAL_MS = 25_000;
const TICKET_TTL_MS = 30_000;

class RealtimeEventHub {
  private clientsByCompany = new Map<string, Set<SseClient>>();
  private tickets = new Map<string, StreamTicket>();
  private lastLocationEmitByUser = new Map<string, number>();
  private seq = 0;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  public startHeartbeat(): void {
    if (this.heartbeatTimer) return;
    this.heartbeatTimer = setInterval(() => {
      const now = Date.now();
      const beat = `: heartbeat ${new Date(now).toISOString()}\n\n`;

      for (const [companyId, clients] of this.clientsByCompany.entries()) {
        for (const client of Array.from(clients)) {
          try {
            if (client.res.writableEnded || client.res.destroyed) {
              clients.delete(client);
              continue;
            }
            client.res.write(beat);
          } catch {
            clients.delete(client);
          }
        }
        if (clients.size === 0) {
          this.clientsByCompany.delete(companyId);
        }
      }

      // Prune expired unused tickets
      for (const [key, ticket] of this.tickets.entries()) {
        if (ticket.expiresAt <= now) {
          this.tickets.delete(key);
        }
      }
    }, HEARTBEAT_INTERVAL_MS);
    this.heartbeatTimer.unref?.();
  }

  public issueTicket(auth: AuthContextPayload): { ticket: string; expiresInSeconds: number } {
    this.startHeartbeat();
    const ticket = crypto.randomBytes(24).toString('base64url');
    this.tickets.set(ticket, {
      auth: { ...auth },
      expiresAt: Date.now() + TICKET_TTL_MS,
    });
    return { ticket, expiresInSeconds: Math.round(TICKET_TTL_MS / 1000) };
  }

  public consumeTicket(ticket: string): AuthContextPayload | null {
    const trimmed = ticket.trim();
    if (!trimmed) return null;
    const record = this.tickets.get(trimmed);
    if (!record) return null;
    // Always single-use: delete immediately on first attempt
    this.tickets.delete(trimmed);
    if (record.expiresAt <= Date.now()) {
      return null;
    }
    return record.auth;
  }

  public subscribe(auth: AuthContextPayload, res: Response): () => void {
    this.startHeartbeat();
    const client: SseClient = {
      id: `sse-${Date.now()}-${++this.seq}`,
      auth: { ...auth },
      res,
      connectedAt: Date.now(),
    };
    let set = this.clientsByCompany.get(auth.companyId);
    if (!set) {
      set = new Set();
      this.clientsByCompany.set(auth.companyId, set);
    }
    set.add(client);

    return () => {
      const current = this.clientsByCompany.get(auth.companyId);
      if (!current) return;
      current.delete(client);
      if (current.size === 0) {
        this.clientsByCompany.delete(auth.companyId);
      }
    };
  }

  public getSubscriberCount(companyId?: string): number {
    if (companyId) {
      return this.clientsByCompany.get(companyId)?.size ?? 0;
    }
    let total = 0;
    for (const set of this.clientsByCompany.values()) {
      total += set.size;
    }
    return total;
  }

  public async emit(params: {
    entity: RealtimeEntity;
    id: string;
    action: string;
    payload?: Record<string, unknown>;
    audience: EventAudience;
  }): Promise<RealtimeEventMessage> {
    const at = new Date().toISOString();
    const eventId = `evt-${Date.now()}-${++this.seq}`;
    const event: RealtimeEventMessage = {
      eventId,
      type: `${params.entity}.${params.action}`,
      entity: params.entity,
      id: params.id,
      action: params.action,
      at,
      payload: params.payload ?? {},
    };

    const companyClients = this.clientsByCompany.get(params.audience.companyId);
    if (!companyClients || companyClients.size === 0) {
      return event;
    }

    // Only load company users when at least one manager is subscribed (needed for subtree check)
    let needsSubtreeLookup = false;
    for (const c of companyClients) {
      if (c.auth.role === 'manager') {
        needsSubtreeLookup = true;
        break;
      }
    }

    const companyUsers = needsSubtreeLookup
      ? await db.find('users', (u) => u.companyId === params.audience.companyId)
      : [];

    const frame = `id: ${event.eventId}\ndata: ${JSON.stringify(event)}\n\n`;

    for (const client of Array.from(companyClients)) {
      if (client.res.writableEnded || client.res.destroyed) {
        companyClients.delete(client);
        continue;
      }
      if (
        !canSubscriberReceiveEvent(client.auth, event.entity, params.audience, companyUsers)
      ) {
        continue;
      }
      try {
        client.res.write(frame);
      } catch {
        companyClients.delete(client);
      }
    }

    if (companyClients.size === 0) {
      this.clientsByCompany.delete(params.audience.companyId);
    }

    return event;
  }

  /**
   * Throttled live-location broadcaster: at most 1 event per user per 10 seconds.
   */
  public async emitThrottledLocation(params: {
    companyId: string;
    userId: string;
    lat: number;
    lng: number;
    timestamp: string;
    batteryLevel?: number | null;
    isMock?: boolean;
    totalDistanceKm?: number;
  }): Promise<boolean> {
    const key = `${params.companyId}:${params.userId}`;
    const now = Date.now();
    const last = this.lastLocationEmitByUser.get(key);
    if (!shouldEmitThrottledLocation(last, now, LOCATION_EVENT_THROTTLE_MS)) {
      return false;
    }
    this.lastLocationEmitByUser.set(key, now);

    await this.emit({
      entity: 'location',
      id: params.userId,
      action: 'updated',
      payload: {
        userId: params.userId,
        lat: params.lat,
        lng: params.lng,
        timestamp: params.timestamp,
        batteryLevel: params.batteryLevel ?? null,
        isMock: Boolean(params.isMock),
        totalDistanceKm: params.totalDistanceKm,
      },
      audience: {
        companyId: params.companyId,
        subjectUserIds: [params.userId],
      },
    });
    return true;
  }
}

export const realtimeHub = new RealtimeEventHub();

export function emitRealtimeEvent(params: {
  entity: RealtimeEntity;
  id: string;
  action: string;
  payload?: Record<string, unknown>;
  audience: EventAudience;
}): void {
  void realtimeHub.emit(params).catch((err) => {
    console.error('[FieldTrack][RealtimeEmitError]', err);
  });
}

export function emitThrottledLocationEvent(params: {
  companyId: string;
  userId: string;
  lat: number;
  lng: number;
  timestamp: string;
  batteryLevel?: number | null;
  isMock?: boolean;
  totalDistanceKm?: number;
}): Promise<boolean> {
  return realtimeHub.emitThrottledLocation(params).catch((err) => {
    console.error('[FieldTrack][RealtimeLocationError]', err);
    return false;
  });
}

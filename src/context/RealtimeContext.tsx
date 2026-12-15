import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { apiRequest, ApiError, getApiToken } from '../api/client';
import { useAuth } from './AuthContext';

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

export type RealtimeStatus = 'connected' | 'reconnecting' | 'disconnected';

type EventHandler = (event: RealtimeEventMessage) => void;
type ReconnectHandler = () => void;

interface Subscriber {
  id: number;
  entities: Set<RealtimeEntity | '*'>;
  onEvent: EventHandler;
  onReconnect?: ReconnectHandler;
}

interface RealtimeContextValue {
  status: RealtimeStatus;
  lastEventAt: string | null;
  reconnectCount: number;
  subscribe: (
    entities: Array<RealtimeEntity | '*'>,
    onEvent: EventHandler,
    onReconnect?: ReconnectHandler
  ) => () => void;
}

const RealtimeContext = createContext<RealtimeContextValue | null>(null);

const BACKOFF_MS = [1000, 2000, 4000, 8000, 15000];

export function RealtimeProvider({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, handleSessionExpired, setUnreadNotifications } = useAuth();
  const [status, setStatus] = useState<RealtimeStatus>('disconnected');
  const [lastEventAt, setLastEventAt] = useState<string | null>(null);
  const [reconnectCount, setReconnectCount] = useState(0);

  const subscribersRef = useRef<Map<number, Subscriber>>(new Map());
  const nextSubIdRef = useRef(1);
  const eventSourceRef = useRef<EventSource | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryAttemptRef = useRef(0);
  const hadConnectedOnceRef = useRef(false);
  const activeRunIdRef = useRef(0);

  const subscribe = React.useCallback(
    (
      entities: Array<RealtimeEntity | '*'>,
      onEvent: EventHandler,
      onReconnect?: ReconnectHandler
    ) => {
      const id = nextSubIdRef.current++;
      subscribersRef.current.set(id, {
        id,
        entities: new Set(entities),
        onEvent,
        onReconnect,
      });
      return () => {
        subscribersRef.current.delete(id);
      };
    },
    []
  );

  useEffect(() => {
    const runId = ++activeRunIdRef.current;

    const cleanupConnection = () => {
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }
    };

    if (!isAuthenticated) {
      cleanupConnection();
      hadConnectedOnceRef.current = false;
      retryAttemptRef.current = 0;
      setStatus('disconnected');
      return;
    }

    const notifyReconnect = () => {
      for (const sub of subscribersRef.current.values()) {
        try {
          sub.onReconnect?.();
        } catch {
          // ignore subscriber callback error
        }
      }
    };

    const dispatchEvent = (evt: RealtimeEventMessage) => {
      setLastEventAt(evt.at || new Date().toISOString());

      // Keep global unread notification badge live on every screen
      if (evt.entity === 'notification') {
        apiRequest<{ unreadCount: number }>('/api/notifications')
          .then((res) => {
            if (activeRunIdRef.current === runId) {
              setUnreadNotifications(res.unreadCount);
            }
          })
          .catch(() => {});
      }

      for (const sub of subscribersRef.current.values()) {
        if (sub.entities.has('*') || sub.entities.has(evt.entity)) {
          try {
            sub.onEvent(evt);
          } catch {
            // ignore subscriber error
          }
        }
      }
    };

    const scheduleReconnect = async () => {
      if (activeRunIdRef.current !== runId) return;
      cleanupConnection();
      setStatus('reconnecting');

      // Check whether the drop was caused by real token/session expiry
      try {
        await apiRequest('/api/auth/me');
      } catch (err) {
        if (activeRunIdRef.current !== runId) return;
        if (err instanceof ApiError && err.status === 401) {
          handleSessionExpired();
          return;
        }
      }

      if (activeRunIdRef.current !== runId) return;
      const delay = BACKOFF_MS[Math.min(retryAttemptRef.current, BACKOFF_MS.length - 1)];
      retryAttemptRef.current += 1;
      reconnectTimerRef.current = setTimeout(() => {
        if (activeRunIdRef.current === runId) {
          void openStream();
        }
      }, delay);
    };

    const openStream = async () => {
      if (activeRunIdRef.current !== runId) return;
      cleanupConnection();

      // Default to HttpOnly cookie on same-origin; fall back to 30s single-use ticket if needed
      let streamUrl = '/api/events/stream';
      if (retryAttemptRef.current > 0 && getApiToken()) {
        try {
          const issued = await apiRequest<{ ticket: string }>('/api/events/ticket', {
            method: 'POST',
          });
          if (activeRunIdRef.current !== runId) return;
          streamUrl = `/api/events/stream?ticket=${encodeURIComponent(issued.ticket)}`;
        } catch (err) {
          if (err instanceof ApiError && err.status === 401) {
            handleSessionExpired();
            return;
          }
        }
      }

      if (activeRunIdRef.current !== runId) return;

      const es = new EventSource(streamUrl, { withCredentials: true });
      eventSourceRef.current = es;

      const markConnected = () => {
        if (activeRunIdRef.current !== runId || eventSourceRef.current !== es) return;
        const wasReconnect = hadConnectedOnceRef.current;
        hadConnectedOnceRef.current = true;
        retryAttemptRef.current = 0;
        setStatus('connected');
        if (wasReconnect) {
          setReconnectCount((c) => c + 1);
          notifyReconnect();
        }
      };

      es.addEventListener('connected', markConnected);
      es.onopen = markConnected;

      es.onmessage = (msg) => {
        if (activeRunIdRef.current !== runId || eventSourceRef.current !== es) return;
        if (!msg.data) return;
        try {
          const parsed = JSON.parse(msg.data) as RealtimeEventMessage;
          if (parsed && parsed.entity && parsed.action) {
            dispatchEvent(parsed);
          }
        } catch {
          // ignore malformed frame
        }
      };

      es.onerror = () => {
        if (activeRunIdRef.current !== runId || eventSourceRef.current !== es) return;
        void scheduleReconnect();
      };
    };

    void openStream();

    // Immediately attempt reconnect when browser returns online
    const handleOnline = () => {
      if (activeRunIdRef.current !== runId) return;
      if (!eventSourceRef.current || eventSourceRef.current.readyState === EventSource.CLOSED) {
        retryAttemptRef.current = 0;
        void openStream();
      }
    };
    window.addEventListener('online', handleOnline);

    return () => {
      window.removeEventListener('online', handleOnline);
      cleanupConnection();
    };
  }, [isAuthenticated, handleSessionExpired, setUnreadNotifications]);

  return (
    <RealtimeContext.Provider value={{ status, lastEventAt, reconnectCount, subscribe }}>
      {children}
    </RealtimeContext.Provider>
  );
}

export function useRealtime(): {
  status: RealtimeStatus;
  lastEventAt: string | null;
  reconnectCount: number;
} {
  const ctx = useContext(RealtimeContext);
  if (!ctx) {
    return { status: 'disconnected', lastEventAt: null, reconnectCount: 0 };
  }
  return {
    status: ctx.status,
    lastEventAt: ctx.lastEventAt,
    reconnectCount: ctx.reconnectCount,
  };
}

/**
 * Subscribe to real-time SSE events for specific entities and optionally refetch on reconnect.
 * Uses refs internally so callers do not need to memoize callbacks.
 */
export function useRealtimeSubscription(
  entities: Array<RealtimeEntity | '*'>,
  onEvent: EventHandler,
  onReconnect?: ReconnectHandler
): void {
  const ctx = useContext(RealtimeContext);
  const onEventRef = useRef(onEvent);
  const onReconnectRef = useRef(onReconnect);
  onEventRef.current = onEvent;
  onReconnectRef.current = onReconnect;

  const entitiesKey = entities.join(',');

  useEffect(() => {
    if (!ctx) return;
    const list = entitiesKey.split(',').filter(Boolean) as Array<RealtimeEntity | '*'>;
    return ctx.subscribe(
      list,
      (evt) => onEventRef.current(evt),
      () => onReconnectRef.current?.()
    );
  }, [ctx, entitiesKey]);
}

/**
 * Fallback polling: ONLY runs while the SSE stream is not connected (default every 15s)
 * and the browser tab is visible. Zero polling overhead while Live SSE is active.
 */
export function useFallbackPolling(
  callback: () => void,
  enabled = true,
  intervalMs = 15_000
): void {
  const { status } = useRealtime();
  const callbackRef = useRef(callback);
  callbackRef.current = callback;

  useEffect(() => {
    if (!enabled || status === 'connected') return;
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      callbackRef.current();
    }, intervalMs);
    return () => clearInterval(timer);
  }, [enabled, status, intervalMs]);
}

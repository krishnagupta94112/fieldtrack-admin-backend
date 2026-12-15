import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCheck,
  CheckCircle2,
  Clock,
  KeyRound,
  ShieldAlert,
} from 'lucide-react';
import { ApiError, apiRequest } from '../api/client';
import { AppleSwitch, formatTimeInTz } from '../components/GlassUI';
import { useAuth } from '../context/AuthContext';
import { useFallbackPolling, useRealtimeSubscription } from '../context/RealtimeContext';
import { useToast } from '../context/ToastContext';
import type { NotificationDoc } from '../../server/types';

type NotifFilter = 'all' | 'attendance' | 'tracking' | 'alerts';

export function NotificationsPage() {
  const { company, setUnreadNotifications } = useAuth();
  const { pushToast } = useToast();
  const navigate = useNavigate();

  const [items, setItems] = useState<NotificationDoc[]>([]);
  const [filter, setFilter] = useState<NotifFilter>('all');
  const [loading, setLoading] = useState(true);

  // Local display preferences (persisted in localStorage)
  const [prefs, setPrefs] = useState({
    attendance: true,
    checkin: true,
    gap: true,
    mock: true,
  });

  const loadNotifications = useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = Boolean(options?.silent);
      if (!silent) setLoading(true);
      try {
        const res = await apiRequest<{ data: NotificationDoc[]; unreadCount: number }>(
          '/api/notifications'
        );
        setItems(res.data);
        setUnreadNotifications(res.unreadCount);
      } catch (err) {
        if (!silent) {
          pushToast(err instanceof ApiError ? err.message : 'Failed to load notifications', 'error');
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [pushToast, setUnreadNotifications]
  );

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

  useRealtimeSubscription(
    ['notification'],
    () => {
      void loadNotifications({ silent: true });
    },
    () => {
      void loadNotifications({ silent: true });
    }
  );

  useFallbackPolling(() => {
    void loadNotifications({ silent: true });
  }, true);

  const markRead = async (n: NotificationDoc) => {
    if (!n.isRead) {
      try {
        await apiRequest(`/api/notifications/${n._id}/read`, { method: 'POST' });
        setItems((prev) => prev.map((it) => (it._id === n._id ? { ...it, isRead: true } : it)));
        setUnreadNotifications((c) => Math.max(0, c - 1));
      } catch {
        // ignore
      }
    }
    if (n.type === 'device-pin-request') {
      navigate('/users');
    } else if (n.type === 'location-gap' || n.type === 'mock-location' || n.type === 'checkin' || n.type === 'checkout') {
      navigate('/tracking');
    }
  };

  const markAllRead = async () => {
    try {
      await apiRequest('/api/notifications/read-all', { method: 'POST' });
      setItems((prev) => prev.map((it) => ({ ...it, isRead: true })));
      setUnreadNotifications(0);
      pushToast('All notifications marked as read', 'success');
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Failed to mark read', 'error');
    }
  };

  const filtered = items.filter((n) => {
    if (filter === 'attendance') return n.type === 'attendance';
    if (filter === 'tracking') return n.type === 'checkin' || n.type === 'checkout';
    if (filter === 'alerts') {
      return (
        n.type === 'location-gap' ||
        n.type === 'mock-location' ||
        n.type === 'device-pin-request'
      );
    }
    return true;
  });

  const renderIcon = (type: NotificationDoc['type']) => {
    switch (type) {
      case 'mock-location':
        return (
          <div className="w-11 h-11 rounded-full bg-rose-500/20 border border-rose-400/40 flex items-center justify-center shrink-0">
            <ShieldAlert className="w-5 h-5 text-rose-500 dark:text-rose-400" />
          </div>
        );
      case 'location-gap':
        return (
          <div className="w-11 h-11 rounded-full bg-amber-500/20 border border-amber-400/40 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-5 h-5 text-amber-500 dark:text-amber-400" />
          </div>
        );
      case 'device-pin-request':
        return (
          <div className="w-11 h-11 rounded-full bg-violet-500/20 border border-violet-400/40 flex items-center justify-center shrink-0">
            <KeyRound className="w-5 h-5 text-violet-500 dark:text-violet-400" />
          </div>
        );
      case 'attendance':
        return (
          <div className="w-11 h-11 rounded-full bg-amber-500/18 border border-amber-400/35 flex items-center justify-center shrink-0">
            <Clock className="w-5 h-5 text-amber-500 dark:text-amber-300" />
          </div>
        );
      default:
        return (
          <div className="w-11 h-11 rounded-full bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-5 h-5 text-emerald-500 dark:text-emerald-400" />
          </div>
        );
    }
  };

  return (
    <div className="space-y-6 max-w-[1360px] mx-auto">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white">
          Notifications
        </h1>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="glass-panel rounded-full p-1 flex items-center gap-1">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'attendance', label: 'Attendance' },
                { id: 'tracking', label: 'Tracking' },
                { id: 'alerts', label: 'Alerts' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setFilter(t.id)}
                className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition-all cursor-pointer min-h-[34px] ${
                  filter === t.id
                    ? 'nav-pill-active'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={markAllRead}
            className="btn-secondary-glass rounded-full px-4 py-2 text-xs font-bold flex items-center gap-1.5 min-h-[40px] cursor-pointer"
          >
            <CheckCheck className="w-4 h-4" />
            <span>Mark all read</span>
          </button>
        </div>
      </div>

      {/* Main 2-Column Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Stacked Glass Notification Feed */}
        <div className="lg:col-span-8 space-y-3">
          {loading ? (
            Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-20 rounded-[22px] glass-skeleton" />
            ))
          ) : filtered.length === 0 ? (
            <div className="glass-panel rounded-[26px] p-12 text-center text-sm text-slate-500 dark:text-slate-400">
              No notifications in this category.
            </div>
          ) : (
            filtered.map((n) => (
              <button
                key={n._id}
                type="button"
                onClick={() => markRead(n)}
                className={`w-full text-left glass-card glass-card-hover rounded-[22px] p-4 flex items-center justify-between gap-4 cursor-pointer ${
                  !n.isRead ? 'border-indigo-400/50 dark:border-indigo-400/45' : 'opacity-85'
                }`}
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  {renderIcon(n.type)}
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-slate-900 dark:text-white">
                      {n.title}
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300/85 mt-0.5 leading-relaxed">
                      {n.body}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2.5 shrink-0">
                  <span className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
                    {formatTimeInTz(n.createdAt, company?.timezone || 'Asia/Kolkata')}
                  </span>
                  {!n.isRead && (
                    <span
                      aria-label="Unread notification"
                      className="w-2.5 h-2.5 rounded-full bg-sky-500 shadow-[0_0_10px_rgba(56,189,248,0.8)]"
                    />
                  )}
                </div>
              </button>
            ))
          )}
        </div>

        {/* Right Side Notification Preferences Card */}
        <aside className="lg:col-span-4 glass-panel rounded-[26px] p-5 space-y-4">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Alert Channels
          </h2>
          <div className="space-y-4">
            {[
              {
                key: 'attendance' as const,
                title: 'Attendance',
                desc: 'Notify on late check-ins and shift completion',
              },
              {
                key: 'checkin' as const,
                title: 'Check-in and Check-out',
                desc: 'Get alerts for customer visit milestones',
              },
              {
                key: 'gap' as const,
                title: 'Location Gap',
                desc: 'Alert when GPS signal is missing >15 min',
              },
              {
                key: 'mock' as const,
                title: 'Mock Location',
                desc: 'Flag and alert on simulated GPS readings',
              },
            ].map((row) => (
              <div key={row.key} className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-bold text-slate-900 dark:text-white">
                    {row.title}
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-400">{row.desc}</div>
                </div>
                <AppleSwitch
                  checked={prefs[row.key]}
                  label={`Toggle ${row.title} alerts`}
                  onChange={(val) => setPrefs((p) => ({ ...p, [row.key]: val }))}
                />
              </div>
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
}

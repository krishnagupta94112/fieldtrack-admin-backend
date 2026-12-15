import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Building2,
  Calendar,
  CalendarOff,
  CheckCircle2,
  CheckSquare,
  ClipboardCheck,
  Clock,
  Globe2,
  Receipt,
  UserCheck,
  UserMinus,
  Users,
} from 'lucide-react';
import { apiRequest } from '../api/client';
import { AvatarCircle, formatTimeInTz } from '../components/GlassUI';
import { useAuth } from '../context/AuthContext';
import { useFallbackPolling, useRealtimeSubscription } from '../context/RealtimeContext';

interface DashboardData {
  date: string;
  timezone: string;
  attendance: {
    present: number;
    absent: number;
    'half-day': number;
    leave: number;
    'weekly-off': number;
    holiday: number;
  };
  punctuality: {
    onTime: number;
    late: number;
  };
  visits: {
    total: number;
    completed: number;
    ongoing: number;
  };
  totalDistanceKm: number;
  organisation: {
    users: number;
    fieldStaff: number;
    managers: number;
    branches: number;
    departments: number;
  };
  trend: Array<{ date: string; present: number; distanceKm: number; visits: number }>;
  recentActivity: Array<{
    id: string;
    userId: string;
    userName: string;
    action: string;
    timestamp: string;
    status: string;
    approvalStatus: string;
  }>;
  recentNotifications: Array<{
    _id: string;
    type: string;
    title: string;
    body: string;
    isRead: boolean;
    createdAt: string;
  }>;
  phase2?: {
    tasks: {
      total: number;
      pending: number;
      inProgress: number;
      completed: number;
      overdue: number;
    };
    leavePendingApprovals: number;
    reimbursementPending: {
      count: number;
      totalAmount: number;
      flaggedCount: number;
      currency: string;
    };
  };
}

function getTodayDateString(tz: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz || 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const m = parts.find((p) => p.type === 'month')?.value ?? '12';
  const d = parts.find((p) => p.type === 'day')?.value ?? '13';
  return `${y}-${m}-${d}`;
}

function TrendAreaChart({
  data,
}: {
  data: Array<{ date: string; present: number; distanceKm: number; visits: number }>;
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  if (data.length === 0) {
    return (
      <div className="h-56 flex items-center justify-center text-sm text-slate-500 dark:text-slate-400">
        No trend data for this range.
      </div>
    );
  }

  const width = 620;
  const height = 220;
  const padX = 36;
  const padTop = 18;
  const padBottom = 30;
  const chartW = width - padX * 2;
  const chartH = height - padTop - padBottom;

  const maxDist = Math.max(20, ...data.map((d) => d.distanceKm)) * 1.15;
  const maxPresent = Math.max(5, ...data.map((d) => d.present)) * 1.25;

  const distCoords = data.map((d, i) => ({
    x: padX + (data.length > 1 ? (i / (data.length - 1)) * chartW : chartW / 2),
    y: padTop + chartH - (d.distanceKm / maxDist) * chartH,
  }));

  const presentCoords = data.map((d, i) => ({
    x: padX + (data.length > 1 ? (i / (data.length - 1)) * chartW : chartW / 2),
    y: padTop + chartH - (d.present / maxPresent) * chartH,
  }));

  function smoothPath(pts: Array<{ x: number; y: number }>): string {
    if (pts.length === 0) return '';
    if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;
    let d = `M ${pts[0].x} ${pts[0].y}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i];
      const p1 = pts[i + 1];
      const cx = (p0.x + p1.x) / 2;
      d += ` C ${cx} ${p0.y}, ${cx} ${p1.y}, ${p1.x} ${p1.y}`;
    }
    return d;
  }

  const distLine = smoothPath(distCoords);
  const distArea = `${distLine} L ${distCoords[distCoords.length - 1].x} ${padTop + chartH} L ${distCoords[0].x} ${padTop + chartH} Z`;
  const presentLine = smoothPath(presentCoords);
  const presentArea = `${presentLine} L ${presentCoords[presentCoords.length - 1].x} ${padTop + chartH} L ${presentCoords[0].x} ${padTop + chartH} Z`;

  const activePoint = hoveredIdx !== null ? data[hoveredIdx] : data[data.length - 1];

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3 text-xs">
        <div className="flex items-center gap-4 text-slate-600 dark:text-slate-300">
          <span className="flex items-center gap-1.5 font-medium">
            <span className="w-2.5 h-2.5 rounded-full bg-indigo-500" />
            Distance (km)
          </span>
          <span className="flex items-center gap-1.5 font-medium">
            <span className="w-2.5 h-2.5 rounded-full bg-cyan-400" />
            Present Staff
          </span>
        </div>
        {activePoint && (
          <div className="font-mono-tabular text-slate-700 dark:text-indigo-200 font-medium">
            {activePoint.date} · {activePoint.present} present · {activePoint.distanceKm} km ·{' '}
            {activePoint.visits} visits
          </div>
        )}
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-56 overflow-visible"
        role="img"
        aria-label="10-day attendance and distance trend chart"
      >
        <defs>
          <linearGradient id="distAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#6366f1" stopOpacity="0.48" />
            <stop offset="100%" stopColor="#6366f1" stopOpacity="0.02" />
          </linearGradient>
          <linearGradient id="presAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.34" />
            <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {/* Subtle horizontal gridlines */}
        {[0, 0.33, 0.66, 1].map((frac, idx) => {
          const y = padTop + chartH * (1 - frac);
          const labelVal = Math.round(maxDist * frac);
          return (
            <g key={idx}>
              <line
                x1={padX}
                x2={width - padX}
                y1={y}
                y2={y}
                stroke="currentColor"
                strokeOpacity="0.1"
                strokeDasharray="3 4"
              />
              <text
                x={padX - 8}
                y={y + 4}
                textAnchor="end"
                className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono-tabular"
              >
                {labelVal}
              </text>
            </g>
          );
        })}

        <path d={presentArea} fill="url(#presAreaGrad)" />
        <path d={distArea} fill="url(#distAreaGrad)" />
        <path
          d={presentLine}
          fill="none"
          stroke="#22d3ee"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
        <path
          d={distLine}
          fill="none"
          stroke="#818cf8"
          strokeWidth="3"
          strokeLinecap="round"
        />

        {/* Interactive hover points & x labels */}
        {data.map((pt, i) => {
          const c = distCoords[i];
          const isHovered = hoveredIdx === i;
          return (
            <g
              key={pt.date}
              onMouseEnter={() => setHoveredIdx(i)}
              onMouseLeave={() => setHoveredIdx(null)}
              className="cursor-pointer"
            >
              <rect
                x={c.x - 24}
                y={padTop}
                width={48}
                height={chartH + 20}
                fill="transparent"
              />
              <circle
                cx={c.x}
                cy={c.y}
                r={isHovered ? 6 : 3.5}
                fill={isHovered ? '#a5b4fc' : '#6366f1'}
                stroke="#ffffff"
                strokeWidth={isHovered ? 2 : 1.2}
              />
              {(i % 2 === 0 || i === data.length - 1) && (
                <text
                  x={c.x}
                  y={height - 6}
                  textAnchor="middle"
                  className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono-tabular"
                >
                  {pt.date.slice(5)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function DashboardPage() {
  const { company, user } = useAuth();
  const navigate = useNavigate();
  const timezone = company?.timezone || 'Asia/Kolkata';

  const [date, setDate] = useState(() => getTodayDateString(timezone));
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = Boolean(options?.silent);
      if (!silent) {
        setLoading(true);
        setError(null);
      }
      try {
        const res = await apiRequest<DashboardData>(
          `/api/dashboard?date=${encodeURIComponent(date)}`
        );
        setData(res);
      } catch (err) {
        if (!silent) {
          setError(err instanceof Error ? err.message : 'Failed to load dashboard.');
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [date]
  );

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  useRealtimeSubscription(
    ['attendance', 'visit', 'task', 'customer', 'leave', 'reimbursement', 'location', 'user', 'notification'],
    () => {
      void loadDashboard({ silent: true });
    },
    () => {
      void loadDashboard({ silent: true });
    }
  );

  useFallbackPolling(() => {
    void loadDashboard({ silent: true });
  }, true);

  return (
    <div className="space-y-6 max-w-[1400px] mx-auto">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white">
            Dashboard
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300/80 mt-1">
            {user?.role === 'manager'
              ? 'Reporting subtree overview'
              : `${company?.name || 'Company'} field operations overview`}{' '}
            · Timezone: {timezone}
          </p>
        </div>

        <label className="glass-panel rounded-full px-4 py-2.5 flex items-center gap-2.5 text-sm font-semibold text-slate-900 dark:text-white cursor-pointer min-h-[44px] self-start sm:self-auto">
          <Calendar className="w-4 h-4 text-indigo-500 dark:text-indigo-400 shrink-0" />
          <span className="sr-only">Select dashboard date</span>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            aria-label="Dashboard date"
            className="bg-transparent focus:outline-none font-mono-tabular text-sm cursor-pointer"
          />
        </label>
      </div>

      {error && (
        <div
          role="alert"
          className="glass-card rounded-2xl p-4 border-rose-500/40 text-rose-700 dark:text-rose-200 text-sm"
        >
          {error}
        </div>
      )}

      {/* 4 Primary Liquid Glass KPI Cards (matching reference) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {loading ? (
          Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="glass-card rounded-[26px] p-6 h-44 glass-skeleton" />
          ))
        ) : (
          <>
            <button
              type="button"
              onClick={() => navigate('/tracking')}
              className="glass-card glass-card-hover rounded-[26px] p-6 flex flex-col items-center text-center cursor-pointer"
            >
              <div className="w-13 h-13 rounded-full bg-sky-500/15 border border-sky-400/35 flex items-center justify-center mb-3">
                <UserCheck className="w-6 h-6 text-sky-500 dark:text-sky-400" />
              </div>
              <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                Present
              </div>
              <div className="text-4xl font-extrabold tabular-num text-slate-900 dark:text-white mt-1">
                {data?.attendance.present ?? 0}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 tabular-num">
                {data?.punctuality.onTime ?? 0} on-time · {data?.punctuality.late ?? 0} late
              </div>
            </button>

            <button
              type="button"
              onClick={() => navigate('/tracking')}
              className="glass-card glass-card-hover rounded-[26px] p-6 flex flex-col items-center text-center cursor-pointer"
            >
              <div className="w-13 h-13 rounded-full bg-rose-500/15 border border-rose-400/35 flex items-center justify-center mb-3">
                <UserMinus className="w-6 h-6 text-rose-500 dark:text-rose-400" />
              </div>
              <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                Absent
              </div>
              <div className="text-4xl font-extrabold tabular-num text-slate-900 dark:text-white mt-1">
                {data?.attendance.absent ?? 0}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 tabular-num">
                {data?.attendance.leave ?? 0} leave · {data?.attendance['half-day'] ?? 0} half-day
              </div>
            </button>

            <button
              type="button"
              onClick={() => navigate('/tracking')}
              className="glass-card glass-card-hover rounded-[26px] p-6 flex flex-col items-center text-center cursor-pointer"
            >
              <div className="w-13 h-13 rounded-full bg-violet-500/15 border border-violet-400/35 flex items-center justify-center mb-3">
                <ClipboardCheck className="w-6 h-6 text-violet-500 dark:text-violet-400" />
              </div>
              <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                Visits Completed
              </div>
              <div className="text-4xl font-extrabold tabular-num text-slate-900 dark:text-white mt-1">
                {data?.visits.completed ?? 0}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 tabular-num">
                {data?.visits.ongoing ?? 0} ongoing · {data?.visits.total ?? 0} total
              </div>
            </button>

            <button
              type="button"
              onClick={() => navigate('/tracking')}
              className="glass-card glass-card-hover rounded-[26px] p-6 flex flex-col items-center text-center cursor-pointer"
            >
              <div className="w-13 h-13 rounded-full bg-teal-500/15 border border-teal-400/35 flex items-center justify-center mb-3">
                <Globe2 className="w-6 h-6 text-teal-500 dark:text-teal-400" />
              </div>
              <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                Distance Today
              </div>
              <div className="text-4xl font-extrabold tabular-num text-slate-900 dark:text-white mt-1">
                {data?.totalDistanceKm ?? 0}{' '}
                <span className="text-xl font-bold text-slate-500 dark:text-slate-300">km</span>
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-1.5">
                Server-verified Haversine
              </div>
            </button>
          </>
        )}
      </div>

      {/* Phase 2 Summary Cards: Tasks, Leave Pending, Reimbursement Pending */}
      {!loading && data?.phase2 && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <button
            type="button"
            onClick={() => navigate('/tasks')}
            className="glass-card glass-card-hover rounded-[24px] p-5 text-left flex items-center justify-between gap-4 cursor-pointer"
          >
            <div className="flex items-center gap-4 min-w-0">
              <div className="w-12 h-12 rounded-2xl bg-indigo-500/18 border border-indigo-400/35 flex items-center justify-center shrink-0">
                <CheckSquare className="w-6 h-6 text-indigo-500 dark:text-indigo-400" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Tasks
                </div>
                <div className="text-2xl font-extrabold tabular-num text-slate-900 dark:text-white">
                  {data.phase2.tasks.pending + data.phase2.tasks.inProgress}{' '}
                  <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    open
                  </span>
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 tabular-num">
                  {data.phase2.tasks.completed} completed · {data.phase2.tasks.total} total
                </div>
              </div>
            </div>
            {data.phase2.tasks.overdue > 0 && (
              <span className="shrink-0 px-2.5 py-1 rounded-full text-[11px] font-extrabold bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-500/35">
                {data.phase2.tasks.overdue} overdue
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => navigate('/leave')}
            className="glass-card glass-card-hover rounded-[24px] p-5 text-left flex items-center justify-between gap-4 cursor-pointer"
          >
            <div className="flex items-center gap-4 min-w-0">
              <div className="w-12 h-12 rounded-2xl bg-amber-500/18 border border-amber-400/35 flex items-center justify-center shrink-0">
                <CalendarOff className="w-6 h-6 text-amber-600 dark:text-amber-400" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Leave Approvals Pending
                </div>
                <div className="text-2xl font-extrabold tabular-num text-slate-900 dark:text-white">
                  {data.phase2.leavePendingApprovals}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Requests awaiting manager review
                </div>
              </div>
            </div>
            {data.phase2.leavePendingApprovals > 0 && (
              <span className="shrink-0 px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/35">
                Review
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => navigate('/reimbursement')}
            className="glass-card glass-card-hover rounded-[24px] p-5 text-left flex items-center justify-between gap-4 cursor-pointer"
          >
            <div className="flex items-center gap-4 min-w-0">
              <div className="w-12 h-12 rounded-2xl bg-emerald-500/18 border border-emerald-400/35 flex items-center justify-center shrink-0">
                <Receipt className="w-6 h-6 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Reimbursement Pending
                </div>
                <div className="text-2xl font-extrabold tabular-num text-slate-900 dark:text-white">
                  {data.phase2.reimbursementPending.currency}{' '}
                  {data.phase2.reimbursementPending.totalAmount}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 tabular-num">
                  {data.phase2.reimbursementPending.count} claim(s) pending
                </div>
              </div>
            </div>
            {data.phase2.reimbursementPending.flaggedCount > 0 && (
              <span className="shrink-0 px-2.5 py-1 rounded-full text-[11px] font-extrabold bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-500/35">
                {data.phase2.reimbursementPending.flaggedCount} flagged
              </span>
            )}
          </button>
        </div>
      )}

      {/* Phase 2 Summary Cards: Tasks, Leave Pending, Reimbursement Pending */}
      {!loading && data?.phase2 && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <button
            type="button"
            onClick={() => navigate('/tasks')}
            className="glass-card glass-card-hover rounded-[24px] p-5 text-left flex items-center justify-between gap-4 cursor-pointer"
          >
            <div className="flex items-center gap-4 min-w-0">
              <div className="w-12 h-12 rounded-2xl bg-indigo-500/18 border border-indigo-400/35 flex items-center justify-center shrink-0">
                <CheckSquare className="w-6 h-6 text-indigo-500 dark:text-indigo-400" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Tasks
                </div>
                <div className="text-2xl font-extrabold tabular-num text-slate-900 dark:text-white">
                  {data.phase2.tasks.pending + data.phase2.tasks.inProgress}{' '}
                  <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    open
                  </span>
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 tabular-num">
                  {data.phase2.tasks.completed} completed · {data.phase2.tasks.total} total
                </div>
              </div>
            </div>
            {data.phase2.tasks.overdue > 0 && (
              <span className="shrink-0 px-2.5 py-1 rounded-full text-[11px] font-extrabold bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-500/35">
                {data.phase2.tasks.overdue} overdue
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => navigate('/leave')}
            className="glass-card glass-card-hover rounded-[24px] p-5 text-left flex items-center justify-between gap-4 cursor-pointer"
          >
            <div className="flex items-center gap-4 min-w-0">
              <div className="w-12 h-12 rounded-2xl bg-amber-500/18 border border-amber-400/35 flex items-center justify-center shrink-0">
                <CalendarOff className="w-6 h-6 text-amber-600 dark:text-amber-400" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Leave Approvals Pending
                </div>
                <div className="text-2xl font-extrabold tabular-num text-slate-900 dark:text-white">
                  {data.phase2.leavePendingApprovals}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Requests awaiting manager review
                </div>
              </div>
            </div>
            {data.phase2.leavePendingApprovals > 0 && (
              <span className="shrink-0 px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/35">
                Review
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => navigate('/reimbursement')}
            className="glass-card glass-card-hover rounded-[24px] p-5 text-left flex items-center justify-between gap-4 cursor-pointer"
          >
            <div className="flex items-center gap-4 min-w-0">
              <div className="w-12 h-12 rounded-2xl bg-emerald-500/18 border border-emerald-400/35 flex items-center justify-center shrink-0">
                <Receipt className="w-6 h-6 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Reimbursement Pending
                </div>
                <div className="text-2xl font-extrabold tabular-num text-slate-900 dark:text-white">
                  {data.phase2.reimbursementPending.currency}{' '}
                  {data.phase2.reimbursementPending.totalAmount}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 tabular-num">
                  {data.phase2.reimbursementPending.count} claim(s) pending
                </div>
              </div>
            </div>
            {data.phase2.reimbursementPending.flaggedCount > 0 && (
              <span className="shrink-0 px-2.5 py-1 rounded-full text-[11px] font-extrabold bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-500/35">
                {data.phase2.reimbursementPending.flaggedCount} flagged
              </span>
            )}
          </button>
        </div>
      )}

      {/* Organization & Shift Breakdown Strip */}
      {!loading && data && (
        <div className="glass-card rounded-[22px] px-5 py-3.5 flex flex-wrap items-center justify-between gap-4 text-xs sm:text-sm">
          <div className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
            <Users className="w-4 h-4 text-indigo-500 dark:text-indigo-400" />
            <span className="font-semibold tabular-num">{data.organisation.users}</span>
            <span className="text-slate-500 dark:text-slate-400">Active Users</span>
          </div>
          <div className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
            <CheckCircle2 className="w-4 h-4 text-emerald-500 dark:text-emerald-400" />
            <span className="font-semibold tabular-num">{data.organisation.managers}</span>
            <span className="text-slate-500 dark:text-slate-400">Managers</span>
          </div>
          <div className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
            <Building2 className="w-4 h-4 text-sky-500 dark:text-sky-400" />
            <span className="font-semibold tabular-num">{data.organisation.branches}</span>
            <span className="text-slate-500 dark:text-slate-400">Branches</span>
          </div>
          <div className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
            <Clock className="w-4 h-4 text-amber-500 dark:text-amber-400" />
            <span className="font-semibold tabular-num">{data.organisation.departments}</span>
            <span className="text-slate-500 dark:text-slate-400">Departments</span>
          </div>
        </div>
      )}

      {/* 2-Column Lower Split: Smooth Gradient Area Chart + Recent Activity */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        <section className="glass-card rounded-[26px] p-6 xl:col-span-7 flex flex-col justify-between">
          <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              Attendance and Distance
            </h2>
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Last 10 days ending {date}
            </span>
          </div>
          {loading ? (
            <div className="h-56 rounded-2xl glass-skeleton" />
          ) : (
            <TrendAreaChart data={data?.trend ?? []} />
          )}
        </section>

        <section className="glass-card rounded-[26px] p-6 xl:col-span-5 flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">Recent Activity</h2>
            <button
              type="button"
              onClick={() => navigate('/tracking')}
              className="text-xs font-semibold text-indigo-600 dark:text-indigo-300 hover:underline cursor-pointer"
            >
              Open Tracking
            </button>
          </div>

          {loading ? (
            <div className="space-y-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-14 rounded-2xl glass-skeleton" />
              ))}
            </div>
          ) : data && data.recentActivity.length > 0 ? (
            <div className="space-y-2.5 flex-1">
              {data.recentActivity.slice(0, 5).map((item) => {
                const statusStyles =
                  item.status === 'ongoing'
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
                    : item.status === 'late'
                      ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30'
                      : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
                const statusText =
                  item.status === 'ongoing'
                    ? 'On Site'
                    : item.status === 'late'
                      ? 'Late'
                      : item.status === 'completed'
                        ? 'Completed'
                        : 'Present';
                return (
                  <div
                    key={item.id}
                    className="rounded-2xl px-3.5 py-2.5 bg-white/45 dark:bg-white/6 border border-slate-900/6 dark:border-white/10 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <AvatarCircle name={item.userName} size="sm" />
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                          {item.userName}
                        </div>
                        <div className="text-xs text-slate-600 dark:text-slate-300/80 truncate">
                          {item.action} ·{' '}
                          <span className="font-mono-tabular">
                            {formatTimeInTz(item.timestamp, timezone)}
                          </span>
                        </div>
                      </div>
                    </div>
                    <span
                      className={`shrink-0 px-2.5 py-1 rounded-full text-[11px] font-bold border ${statusStyles}`}
                    >
                      {statusText}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-8 text-sm text-slate-500 dark:text-slate-400">
              No field activity recorded on {date}.
            </div>
          )}
        </section>
      </div>

      {/* Recent Alerts Strip */}
      {!loading && data && data.recentNotifications.length > 0 && (
        <section className="glass-card rounded-[26px] p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              Recent Operational Alerts
            </h2>
            <button
              type="button"
              onClick={() => navigate('/notifications')}
              className="text-xs font-semibold text-indigo-600 dark:text-indigo-300 hover:underline cursor-pointer"
            >
              View all notifications
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {data.recentNotifications.slice(0, 3).map((n) => (
              <button
                key={n._id}
                type="button"
                onClick={() => navigate('/notifications')}
                className="text-left rounded-2xl p-4 bg-white/50 dark:bg-white/6 border border-slate-900/8 dark:border-white/10 hover:border-indigo-400/50 transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
                    <AlertTriangle
                      className={`w-3.5 h-3.5 ${
                        n.type === 'mock-location'
                          ? 'text-rose-500'
                          : n.type === 'location-gap'
                            ? 'text-amber-500'
                            : 'text-indigo-500'
                      }`}
                    />
                    {n.title}
                  </span>
                  {!n.isRead && (
                    <span className="w-2 h-2 rounded-full bg-sky-500 shrink-0" aria-label="Unread" />
                  )}
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300/85 line-clamp-2">
                  {n.body}
                </p>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

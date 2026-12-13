import React, { useEffect, useMemo, useState } from 'react';
import { Calendar, CheckCircle2, Clock, Download, Search, UserX } from 'lucide-react';
import { ApiError, apiRequest } from '../api/client';
import { AvatarCircle } from '../components/GlassUI';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

interface AttendanceReportResponse {
  month: number;
  year: number;
  daysInMonth: number;
  timezone: string;
  summary: {
    presentPercent: number;
    presentDays: number;
    scheduledDays: number;
    lateIncidents: number;
    absentIncidents: number;
  };
  rows: Array<{
    userId: string;
    name: string;
    employeeCode: string;
    jobTitle: string;
    role: string;
    branchName: string;
    days: Array<{
      day: number;
      date: string;
      code: string;
      isLate: boolean;
      isEarly: boolean;
      workMinutes: number;
      distanceKm: number;
    }>;
    totals: {
      present: number;
      absent: number;
      leave: number;
      halfDay: number;
      weeklyOff: number;
      holiday: number;
      lateCount: number;
      earlyCount: number;
      totalWorkMinutes: number;
      totalDistanceKm: number;
    };
  }>;
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function codePillClass(code: string, isLate: boolean): string {
  if (code === 'P' && isLate) {
    return 'bg-indigo-500/85 text-white border border-indigo-300/50';
  }
  if (code === 'P') {
    return 'bg-emerald-500/85 text-white border border-emerald-300/40';
  }
  if (code === 'A') {
    return 'bg-rose-500/85 text-white border border-rose-300/40';
  }
  if (code === 'L') {
    return 'bg-violet-500/85 text-white border border-violet-300/40';
  }
  if (code === 'H') {
    return 'bg-amber-500/85 text-white border border-amber-300/40';
  }
  if (code === 'HO') {
    return 'bg-sky-500/80 text-white border border-sky-300/40';
  }
  if (code === 'WO') {
    return 'bg-slate-400/30 dark:bg-white/12 text-slate-700 dark:text-slate-300';
  }
  return 'bg-transparent text-slate-400 dark:text-slate-600';
}

export function ReportsPage() {
  const { company } = useAuth();
  const { pushToast } = useToast();

  const now = new Date();
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());
  const [search, setSearch] = useState('');
  const [report, setReport] = useState<AttendanceReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiRequest<AttendanceReportResponse>(
      `/api/reports/attendance?month=${month}&year=${year}`
    )
      .then((res) => {
        if (active) setReport(res);
      })
      .catch((err) => {
        if (active) {
          pushToast(err instanceof ApiError ? err.message : 'Failed to load report', 'error');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [month, year, pushToast]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!report) return [];
    if (!q) return report.rows;
    return report.rows.filter((r) =>
      `${r.name} ${r.employeeCode} ${r.jobTitle} ${r.branchName}`.toLowerCase().includes(q)
    );
  }, [report, search]);

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      const csvText = await apiRequest<string>(
        `/api/reports/attendance/export.csv?month=${month}&year=${year}`
      );
      const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `fieldtrack-attendance-${year}-${String(month).padStart(2, '0')}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      pushToast('Attendance CSV exported', 'success');
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'CSV export failed', 'error');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-5 max-w-[1440px] mx-auto">
      {/* Top Glass Header Bar */}
      <div className="glass-panel rounded-[24px] p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white">
          Attendance Report
        </h1>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5 glass-input rounded-full px-3 py-1.5 min-h-[42px]">
            <Calendar className="w-4 h-4 text-indigo-500 dark:text-indigo-400 shrink-0" />
            <select
              value={month}
              onChange={(e) => setMonth(Number(e.target.value))}
              aria-label="Report month"
              className="bg-transparent text-xs font-bold focus:outline-none cursor-pointer"
            >
              {MONTH_NAMES.map((name, idx) => (
                <option key={name} value={idx + 1}>
                  {name}
                </option>
              ))}
            </select>
            <select
              value={year}
              onChange={(e) => setYear(Number(e.target.value))}
              aria-label="Report year"
              className="bg-transparent text-xs font-bold font-mono-tabular focus:outline-none cursor-pointer"
            >
              {[2025, 2026, 2027].map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search employee or branch..."
              aria-label="Search attendance matrix"
              className="glass-input rounded-full pl-9 pr-3.5 py-2 text-xs min-h-[42px] w-52"
            />
          </div>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={exporting}
            className="btn-primary-glass rounded-full px-5 py-2.5 text-xs font-bold flex items-center gap-2 min-h-[42px] cursor-pointer whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            <span>{exporting ? 'Exporting...' : 'Export CSV'}</span>
          </button>
        </div>
      </div>

      {/* 3 KPI Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="glass-card rounded-[24px] p-5 flex items-center gap-4">
          <div className="w-12 h-12 rounded-full bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-6 h-6 text-emerald-500 dark:text-emerald-400" />
          </div>
          <div>
            <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">Present</div>
            <div className="text-3xl font-extrabold tabular-num text-emerald-600 dark:text-emerald-400">
              {report?.summary.presentPercent ?? 0}%
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 tabular-num">
              {report?.summary.presentDays ?? 0} / {report?.summary.scheduledDays ?? 0} tracked shifts
            </div>
          </div>
        </div>

        <div className="glass-card rounded-[24px] p-5 flex items-center gap-4">
          <div className="w-12 h-12 rounded-full bg-indigo-500/20 border border-indigo-400/40 flex items-center justify-center shrink-0">
            <Clock className="w-6 h-6 text-indigo-500 dark:text-indigo-400" />
          </div>
          <div>
            <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">Late</div>
            <div className="text-3xl font-extrabold tabular-num text-indigo-600 dark:text-indigo-400">
              {report?.summary.lateIncidents ?? 0}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Late clock-ins in {MONTH_NAMES[month - 1]}
            </div>
          </div>
        </div>

        <div className="glass-card rounded-[24px] p-5 flex items-center gap-4">
          <div className="w-12 h-12 rounded-full bg-rose-500/20 border border-rose-400/40 flex items-center justify-center shrink-0">
            <UserX className="w-6 h-6 text-rose-500 dark:text-rose-400" />
          </div>
          <div>
            <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">Absent</div>
            <div className="text-3xl font-extrabold tabular-num text-rose-600 dark:text-rose-400">
              {report?.summary.absentIncidents ?? 0}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Unmarked shifts · {company?.timezone || 'Asia/Kolkata'}
            </div>
          </div>
        </div>
      </div>

      {/* Monthly Attendance Matrix */}
      <div className="glass-panel rounded-[26px] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Monthly Attendance Matrix · {MONTH_NAMES[month - 1]} {year}
          </h2>
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
            <span className="inline-flex items-center gap-1">
              <span className="px-1.5 py-0.5 rounded bg-emerald-500 text-white font-bold">P</span>
              Present
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="px-1.5 py-0.5 rounded bg-indigo-500 text-white font-bold">P*</span>
              Late
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="px-1.5 py-0.5 rounded bg-rose-500 text-white font-bold">A</span>
              Absent
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="px-1.5 py-0.5 rounded bg-violet-500 text-white font-bold">L</span>
              Leave
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="px-1.5 py-0.5 rounded bg-amber-500 text-white font-bold">H</span>
              Half-Day
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="px-1.5 py-0.5 rounded bg-slate-500/40 text-slate-800 dark:text-slate-200 font-bold">
                WO
              </span>
              Weekly Off
            </span>
          </div>
        </div>

        <div className="overflow-x-auto rounded-2xl border border-slate-900/10 dark:border-white/12 bg-white/55 dark:bg-slate-950/40">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-900/10 dark:border-white/12 text-slate-600 dark:text-slate-300">
                <th className="py-2.5 pl-3.5 pr-2 sticky left-0 z-10 bg-white/95 dark:bg-slate-900/95 min-w-[170px] max-w-[185px]">
                  Employee
                </th>
                {Array.from({ length: report?.daysInMonth ?? 31 }, (_, i) => (
                  <th key={i} className="py-2.5 px-0.5 text-center font-mono-tabular text-[11px] min-w-[24px]">
                    {i + 1}
                  </th>
                ))}
                <th className="py-2.5 px-1.5 text-right font-bold">P</th>
                <th className="py-2.5 px-1.5 text-right font-bold">A</th>
                <th className="py-2.5 px-1.5 text-right font-bold">Late</th>
                <th className="py-2.5 pl-1.5 pr-3 text-right font-bold">Km</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-900/6 dark:divide-white/8">
              {loading ? (
                Array.from({ length: 4 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={36} className="p-3">
                      <div className="h-10 rounded-xl glass-skeleton" />
                    </td>
                  </tr>
                ))
              ) : filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={36} className="py-12 text-center text-slate-500 dark:text-slate-400">
                    No attendance records found for this period.
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => (
                  <tr key={row.userId} className="hover:bg-slate-900/4 dark:hover:bg-white/6">
                    <td className="py-2 pl-3.5 pr-2 sticky left-0 z-10 bg-white/95 dark:bg-slate-900/95 max-w-[185px]">
                      <div className="flex items-center gap-2">
                        <AvatarCircle name={row.name} size="sm" />
                        <div className="min-w-0">
                          <div className="font-bold text-xs text-slate-900 dark:text-white truncate">
                            {row.name}
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                            {row.jobTitle || row.role}
                          </div>
                        </div>
                      </div>
                    </td>
                    {row.days.map((d) => (
                      <td key={d.day} className="py-1.5 px-0.5 text-center">
                        <span
                          title={`${d.date}: ${d.code}${d.isLate ? ' (Late)' : ''}${
                            d.distanceKm > 0 ? ` · ${d.distanceKm} km` : ''
                          }`}
                          className={`inline-flex items-center justify-center w-[22px] h-[22px] rounded-md text-[10px] font-bold font-mono-tabular ${codePillClass(
                            d.code,
                            d.isLate
                          )}`}
                        >
                          {d.isLate ? 'P*' : d.code}
                        </span>
                      </td>
                    ))}
                    <td className="py-2 px-1.5 text-right font-mono-tabular font-bold text-emerald-600 dark:text-emerald-400">
                      {row.totals.present}
                    </td>
                    <td className="py-2 px-1.5 text-right font-mono-tabular font-bold text-rose-600 dark:text-rose-400">
                      {row.totals.absent}
                    </td>
                    <td className="py-2 px-1.5 text-right font-mono-tabular font-bold text-indigo-600 dark:text-indigo-300">
                      {row.totals.lateCount}
                    </td>
                    <td className="py-2 pl-1.5 pr-3 text-right font-mono-tabular font-semibold text-slate-700 dark:text-slate-200">
                      {row.totals.totalDistanceKm}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

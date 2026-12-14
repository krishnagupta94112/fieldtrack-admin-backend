import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BellPlus,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileSpreadsheet,
  Info,
  Play,
  Search,
  Trash2,
  UserX,
} from 'lucide-react';
import { ApiError, apiRequest } from '../api/client';
import { AvatarCircle, GlassModal } from '../components/GlassUI';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type {
  GeneratedReportDoc,
  ReadyReportTemplateId,
  ReportFrequency,
  ReportSubscriptionDoc,
} from '../../server/types';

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

interface ReportTemplateMeta {
  id: ReadyReportTemplateId;
  title: string;
  category: string;
  description: string;
}

interface PreviewResponse {
  template: ReportTemplateMeta;
  dateFrom: string;
  dateTo: string;
  rowCount: number;
  columns: string[];
  rows: Array<Array<string | number>>;
}

type ReportsTab = 'matrix' | 'ready' | 'my-reports';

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
  const { company, can } = useAuth();
  const { pushToast } = useToast();

  const [activeTab, setActiveTab] = useState<ReportsTab>('matrix');

  const now = new Date();
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());
  const [search, setSearch] = useState('');
  const [report, setReport] = useState<AttendanceReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  // Phase 2: Ready Reports & My Reports state
  const todayIso = now.toISOString().slice(0, 10);
  const defaultFromIso = new Date(Date.now() - 14 * 86_400_000).toISOString().slice(0, 10);
  const [readyDateFrom, setReadyDateFrom] = useState(defaultFromIso);
  const [readyDateTo, setReadyDateTo] = useState(todayIso);
  const [templates, setTemplates] = useState<ReportTemplateMeta[]>([]);
  const [smtpConfigured, setSmtpConfigured] = useState(false);
  const [subscriptions, setSubscriptions] = useState<ReportSubscriptionDoc[]>([]);
  const [generatedReports, setGeneratedReports] = useState<GeneratedReportDoc[]>([]);
  const [previewData, setPreviewData] = useState<PreviewResponse | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);

  // Subscribe modal
  const [subModalTemplate, setSubModalTemplate] = useState<ReportTemplateMeta | null>(null);
  const [subName, setSubName] = useState('');
  const [subFrequency, setSubFrequency] = useState<ReportFrequency>('weekly');
  const [subTime, setSubTime] = useState('08:00');
  const [subRecipients, setSubRecipients] = useState('');
  const [runningSubId, setRunningSubId] = useState<string | null>(null);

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

  const loadReadyAndMyReports = useCallback(async () => {
    try {
      const [tRes, sRes, gRes] = await Promise.all([
        apiRequest<{ templates: ReportTemplateMeta[]; smtpConfigured: boolean }>(
          '/api/reports/templates'
        ),
        apiRequest<{ data: ReportSubscriptionDoc[]; smtpConfigured: boolean }>(
          '/api/reports/subscriptions'
        ),
        apiRequest<{ data: GeneratedReportDoc[]; smtpConfigured: boolean }>(
          '/api/reports/generated'
        ),
      ]);
      setTemplates(tRes.templates);
      setSmtpConfigured(tRes.smtpConfigured);
      setSubscriptions(sRes.data);
      setGeneratedReports(gRes.data);
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Failed to load scheduled reports', 'error');
    }
  }, [pushToast]);

  useEffect(() => {
    if (activeTab !== 'matrix') {
      loadReadyAndMyReports();
    }
  }, [activeTab, loadReadyAndMyReports]);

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

  const handlePreviewTemplate = async (templateId: ReadyReportTemplateId) => {
    setLoadingPreview(true);
    try {
      const res = await apiRequest<PreviewResponse>(
        `/api/reports/ready/${templateId}/preview?dateFrom=${encodeURIComponent(
          readyDateFrom
        )}&dateTo=${encodeURIComponent(readyDateTo)}`
      );
      setPreviewData(res);
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Preview failed', 'error');
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleExportReadyCsv = async (templateId: ReadyReportTemplateId) => {
    try {
      const csvText = await apiRequest<string>(
        `/api/reports/ready/${templateId}/export.csv?dateFrom=${encodeURIComponent(
          readyDateFrom
        )}&dateTo=${encodeURIComponent(readyDateTo)}`
      );
      const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `fieldtrack-${templateId}-${readyDateFrom}-to-${readyDateTo}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      pushToast('Report CSV downloaded', 'success');
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Export failed', 'error');
    }
  };

  const handleCreateSubscription = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subModalTemplate) return;
    try {
      const recipients = subRecipients
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      await apiRequest('/api/reports/subscriptions', {
        method: 'POST',
        body: JSON.stringify({
          templateId: subModalTemplate.id,
          name: subName.trim() || `${subModalTemplate.title} (${subFrequency})`,
          frequency: subFrequency,
          time: subTime,
          recipients,
        }),
      });
      pushToast('Report subscription created', 'success');
      setSubModalTemplate(null);
      setActiveTab('my-reports');
      await loadReadyAndMyReports();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Subscription failed', 'error');
    }
  };

  const handleRunSubscriptionNow = async (subId: string) => {
    setRunningSubId(subId);
    try {
      const res = await apiRequest<{ report: GeneratedReportDoc; smtpConfigured: boolean }>(
        `/api/reports/subscriptions/${subId}/run`,
        { method: 'POST' }
      );
      pushToast(
        `Generated "${res.report.title}" (${res.report.rowCount} rows) — ready for download`,
        'success'
      );
      await loadReadyAndMyReports();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Run failed', 'error');
    } finally {
      setRunningSubId(null);
    }
  };

  const handleDeleteSubscription = async (subId: string) => {
    try {
      await apiRequest(`/api/reports/subscriptions/${subId}`, { method: 'DELETE' });
      pushToast('Subscription removed', 'info');
      await loadReadyAndMyReports();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Delete failed', 'error');
    }
  };

  return (
    <div className="space-y-5 max-w-[1440px] mx-auto">
      {/* Segmented Reports Mode Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white">
            Reports
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300/80 mt-0.5">
            Monthly attendance matrix, 8 ready-made operational exports, and scheduled subscriptions
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'matrix', label: 'Attendance Matrix' },
              { id: 'ready', label: 'Ready Reports (8)' },
              { id: 'my-reports', label: 'My Reports' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`rounded-full px-5 py-2.5 text-sm font-bold transition-all min-h-[42px] cursor-pointer whitespace-nowrap ${
                activeTab === t.id ? 'nav-pill-active' : 'btn-secondary-glass'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: PHASE 1 ATTENDANCE MATRIX */}
      {activeTab === 'matrix' && (
        <>
          {/* Top Glass Header Bar */}
          <div className="glass-panel rounded-[24px] p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
              Attendance Report
            </h2>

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
        </>
      )}

      {/* TAB 2: READY REPORTS (8 TEMPLATES) */}
      {activeTab === 'ready' && (
        <div className="space-y-4">
          <div className="glass-panel rounded-[22px] p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2 text-xs font-semibold">
                <span className="text-slate-600 dark:text-slate-300">From</span>
                <input
                  type="date"
                  value={readyDateFrom}
                  onChange={(e) => setReadyDateFrom(e.target.value)}
                  aria-label="Ready report start date"
                  className="glass-input rounded-full px-3.5 py-1.5 text-xs font-mono-tabular"
                />
              </div>
              <div className="flex items-center gap-2 text-xs font-semibold">
                <span className="text-slate-600 dark:text-slate-300">To</span>
                <input
                  type="date"
                  value={readyDateTo}
                  onChange={(e) => setReadyDateTo(e.target.value)}
                  aria-label="Ready report end date"
                  className="glass-input rounded-full px-3.5 py-1.5 text-xs font-mono-tabular"
                />
              </div>
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Preview live data, download CSV, or subscribe on a schedule
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
            {templates.map((tpl) => (
              <div
                key={tpl.id}
                className="glass-card rounded-[24px] p-5 flex flex-col justify-between gap-4"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-400/30">
                      {tpl.category}
                    </span>
                    <FileSpreadsheet className="w-4 h-4 text-sky-500" />
                  </div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    {tpl.title}
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300/85 mt-1.5 leading-relaxed">
                    {tpl.description}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-900/8 dark:border-white/10">
                  <button
                    type="button"
                    onClick={() => handlePreviewTemplate(tpl.id)}
                    disabled={loadingPreview}
                    className="btn-secondary-glass rounded-xl px-3 py-1.5 text-xs font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportReadyCsv(tpl.id)}
                    className="btn-secondary-glass rounded-xl px-3 py-1.5 text-xs font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    CSV
                  </button>
                  {can('reports', 'create') && (
                    <button
                      type="button"
                      onClick={() => {
                        setSubModalTemplate(tpl);
                        setSubName(`${tpl.title} (Weekly)`);
                        setSubFrequency('weekly');
                        setSubTime('08:00');
                        setSubRecipients('');
                      }}
                      className="btn-primary-glass rounded-xl px-3 py-1.5 text-xs font-bold flex items-center gap-1 ml-auto cursor-pointer"
                    >
                      <BellPlus className="w-3.5 h-3.5" />
                      Subscribe
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3: MY REPORTS (SUBSCRIPTIONS & GENERATED CSV DOWNLOADS) */}
      {activeTab === 'my-reports' && (
        <div className="space-y-5">
          {/* Honest SMTP Delivery Notice */}
          <div
            className={`rounded-2xl p-4 border text-xs sm:text-sm flex items-start gap-3 ${
              smtpConfigured
                ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-800 dark:text-emerald-200'
                : 'bg-amber-500/12 border-amber-500/35 text-amber-900 dark:text-amber-200'
            }`}
          >
            <Info className="w-5 h-5 shrink-0 mt-0.5" />
            <div>
              {smtpConfigured ? (
                <>
                  <strong>SMTP Email Configured:</strong> Scheduled reports are generated as CSV files
                  below and dispatched to configured recipients.
                </>
              ) : (
                <>
                  <strong>SMTP Email Not Configured:</strong>{' '}
                  <code>SMTP_HOST</code> / <code>SMTP_USER</code> environment variables are unset.
                  Scheduled reports still generate real CSV files and wait here in{' '}
                  <strong>My Reports</strong> for direct download (email delivery status is honestly
                  marked <code>not-configured</code>).
                </>
              )}
            </div>
          </div>

          {/* Active Subscriptions */}
          <div className="glass-panel rounded-[26px] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Active Subscriptions ({subscriptions.length})
              </h2>
              <button
                type="button"
                onClick={() => setActiveTab('ready')}
                className="btn-secondary-glass rounded-full px-4 py-1.5 text-xs font-bold cursor-pointer"
              >
                + Subscribe to Template
              </button>
            </div>

            {subscriptions.length === 0 ? (
              <div className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                No scheduled report subscriptions yet. Pick any template in Ready Reports to subscribe.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {subscriptions.map((sub) => (
                  <div
                    key={sub._id}
                    className="rounded-2xl p-4 bg-white/45 dark:bg-white/6 border border-slate-900/8 dark:border-white/12 flex flex-col justify-between gap-3"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <div className="font-bold text-sm text-slate-900 dark:text-white">
                          {sub.name}
                        </div>
                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase bg-indigo-500/15 text-indigo-700 dark:text-indigo-300">
                          {sub.frequency} · {sub.time}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                        Template: <span className="font-mono-tabular">{sub.templateId}</span>
                        {sub.recipients.length > 0 && ` · Recipients: ${sub.recipients.join(', ')}`}
                      </div>
                      <div className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400 mt-1">
                        Next run: {sub.nextRunAt.slice(0, 16).replace('T', ' ')} UTC
                        {sub.lastRunAt ? ` · Last run: ${sub.lastRunAt.slice(0, 16).replace('T', ' ')}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        disabled={runningSubId === sub._id}
                        onClick={() => handleRunSubscriptionNow(sub._id)}
                        className="btn-primary-glass rounded-xl px-3.5 py-1.5 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>{runningSubId === sub._id ? 'Running...' : 'Run Now'}</span>
                      </button>
                      {can('reports', 'delete') && (
                        <button
                          type="button"
                          onClick={() => handleDeleteSubscription(sub._id)}
                          aria-label={`Delete subscription ${sub.name}`}
                          className="p-2 rounded-xl btn-secondary-glass hover:text-rose-500 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Generated CSV Files */}
          <div className="glass-panel rounded-[26px] p-5 space-y-4">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              Generated Reports Archive ({generatedReports.length})
            </h2>

            <div className="overflow-x-auto rounded-2xl border border-slate-900/10 dark:border-white/12">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-900/10 dark:border-white/12 text-slate-600 dark:text-slate-300 bg-white/40 dark:bg-white/4">
                    <th className="py-3 pl-4 pr-3">Generated At</th>
                    <th className="py-3 px-3">Report Title</th>
                    <th className="py-3 px-3">Date Range</th>
                    <th className="py-3 px-3 text-right">Rows</th>
                    <th className="py-3 px-3">Email Delivery</th>
                    <th className="py-3 pl-3 pr-4 text-right">Download</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-900/6 dark:divide-white/8">
                  {generatedReports.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-500 dark:text-slate-400">
                        No generated report files yet. Click &ldquo;Run Now&rdquo; on a subscription above.
                      </td>
                    </tr>
                  ) : (
                    generatedReports.map((g) => (
                      <tr key={g._id} className="hover:bg-white/40 dark:hover:bg-white/6">
                        <td className="py-3 pl-4 pr-3 font-mono-tabular whitespace-nowrap">
                          {g.createdAt.slice(0, 16).replace('T', ' ')}
                        </td>
                        <td className="py-3 px-3 font-bold text-slate-900 dark:text-white">
                          {g.title}
                        </td>
                        <td className="py-3 px-3 font-mono-tabular whitespace-nowrap">
                          {g.dateFrom} → {g.dateTo}
                        </td>
                        <td className="py-3 px-3 text-right font-mono-tabular font-semibold">
                          {g.rowCount}
                        </td>
                        <td className="py-3 px-3">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                              g.emailStatus === 'sent'
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : g.emailStatus === 'not-configured'
                                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                  : 'bg-slate-500/15 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {g.emailStatus}
                          </span>
                        </td>
                        <td className="py-3 pl-3 pr-4 text-right">
                          <a
                            href={g.downloadUrl}
                            download={g.fileName}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl btn-primary-glass text-xs font-bold"
                          >
                            <Download className="w-3.5 h-3.5" />
                            CSV
                          </a>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Ready Report Live Preview Modal */}
      <GlassModal
        open={Boolean(previewData)}
        onClose={() => setPreviewData(null)}
        title={previewData?.template.title || 'Report Preview'}
        subtitle={
          previewData
            ? `${previewData.dateFrom} to ${previewData.dateTo} · ${previewData.rowCount} row(s)`
            : ''
        }
        maxWidth="max-w-4xl"
      >
        {previewData && (
          <div className="space-y-4">
            <div className="overflow-x-auto max-h-[55vh] rounded-2xl border border-slate-900/10 dark:border-white/12">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-900/10 dark:border-white/12 bg-white/60 dark:bg-slate-900/80 sticky top-0">
                    {previewData.columns.map((col) => (
                      <th key={col} className="py-2.5 px-3 font-bold whitespace-nowrap">
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-900/6 dark:divide-white/8">
                  {previewData.rows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={previewData.columns.length}
                        className="py-10 text-center text-slate-500 dark:text-slate-400"
                      >
                        No records found for this date range.
                      </td>
                    </tr>
                  ) : (
                    previewData.rows.slice(0, 50).map((row, idx) => (
                      <tr key={idx} className="hover:bg-white/40 dark:hover:bg-white/6">
                        {row.map((cell, ci) => (
                          <td key={ci} className="py-2 px-3 whitespace-nowrap font-mono-tabular">
                            {String(cell)}
                          </td>
                        ))}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => handleExportReadyCsv(previewData.template.id)}
                className="btn-primary-glass rounded-full px-5 py-2 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Download Full CSV
              </button>
            </div>
          </div>
        )}
      </GlassModal>

      {/* Subscribe Modal */}
      <GlassModal
        open={Boolean(subModalTemplate)}
        onClose={() => setSubModalTemplate(null)}
        title={`Subscribe · ${subModalTemplate?.title || ''}`}
        subtitle="Schedule recurring CSV generation in My Reports"
        maxWidth="max-w-md"
      >
        <form onSubmit={handleCreateSubscription} className="space-y-3.5">
          <div>
            <label className="block text-xs font-semibold mb-1">Subscription Name</label>
            <input
              type="text"
              required
              value={subName}
              onChange={(e) => setSubName(e.target.value)}
              className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Frequency</label>
              <select
                value={subFrequency}
                onChange={(e) => setSubFrequency(e.target.value as ReportFrequency)}
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
              >
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Run Time (HH:mm)</label>
              <input
                type="time"
                value={subTime}
                onChange={(e) => setSubTime(e.target.value)}
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-tabular"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">
              Recipient Emails (optional, comma-separated)
            </label>
            <input
              type="text"
              value={subRecipients}
              onChange={(e) => setSubRecipients(e.target.value)}
              placeholder="ops@company.com, lead@company.com"
              className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
            />
            {!smtpConfigured && (
              <p className="text-[11px] text-amber-600 dark:text-amber-300 mt-1">
                SMTP is not configured on this server; generated CSVs will be saved to My Reports for
                download.
              </p>
            )}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setSubModalTemplate(null)}
              className="btn-secondary-glass rounded-full px-5 py-2 text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn-primary-glass rounded-full px-6 py-2 text-xs font-bold cursor-pointer"
            >
              Create Subscription
            </button>
          </div>
        </form>
      </GlassModal>
    </div>
  );
}


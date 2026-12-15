import React, { useCallback, useEffect, useState } from 'react';
import {
  Calendar,
  CalendarOff,
  Check,
  Clock,
  Edit3,
  Paperclip,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { ApiError, apiRequest } from '../api/client';
import { AppleSwitch, AvatarCircle, GlassModal } from '../components/GlassUI';
import { useAuth, type SafeUser } from '../context/AuthContext';
import { useFallbackPolling, useRealtimeSubscription } from '../context/RealtimeContext';
import { useToast } from '../context/ToastContext';
import type { LeaveRequestDoc, LeaveTypeDoc } from '../../server/types';

interface EnrichedLeaveRequest extends LeaveRequestDoc {
  employeeName: string;
  employeeCode: string;
  leaveTypeName: string;
  leaveTypeCode: string;
  approverName: string | null;
  decidedByName: string | null;
}

interface BalanceEntry {
  _id: string;
  leaveTypeId: string;
  leaveTypeName: string;
  leaveTypeCode: string;
  allotted: number;
  used: number;
  pending: number;
  available: number;
}

interface EmployeeBalanceRow {
  userId: string;
  userName: string;
  employeeCode: string;
  role: string;
  balances: BalanceEntry[];
}

type LeaveTab = 'requests' | 'balances' | 'types';

const STATUS_BADGE: Record<string, string> = {
  pending: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/35',
  approved: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/35',
  rejected: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/35',
  cancelled: 'bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/30',
};

export function LeavePage() {
  const { can } = useAuth();
  const { pushToast } = useToast();

  const [tab, setTab] = useState<LeaveTab>('requests');
  const [requests, setRequests] = useState<EnrichedLeaveRequest[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<LeaveTypeDoc[]>([]);
  const [balanceRows, setBalanceRows] = useState<EmployeeBalanceRow[]>([]);
  const [users, setUsers] = useState<SafeUser[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [statusFilter, setStatusFilter] = useState('');
  const [kindFilter, setKindFilter] = useState('');
  const [userFilter, setUserFilter] = useState('');
  const [year, setYear] = useState(new Date().getFullYear());

  // Approve / Reject modal
  const [decisionTarget, setDecisionTarget] = useState<{
    req: EnrichedLeaveRequest;
    action: 'approve' | 'reject';
  } | null>(null);
  const [decisionNote, setDecisionNote] = useState('');
  const [submittingDecision, setSubmittingDecision] = useState(false);

  // Edit balance modal
  const [balanceModal, setBalanceModal] = useState<{
    employeeName: string;
    balance: BalanceEntry;
    allotted: number;
  } | null>(null);

  // Leave Type modal
  const [typeModal, setTypeModal] = useState(false);
  const [typeForm, setTypeForm] = useState({
    id: '',
    name: '',
    code: '',
    annualQuota: 12,
    paid: true,
    halfDayAllowed: true,
    attachmentRequired: false,
  });

  const canApprove = can('leave', 'approve');
  const canEdit = can('leave', 'edit');
  const canCreate = can('leave', 'create');
  const canDelete = can('leave', 'delete');

  const loadData = useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = Boolean(options?.silent);
      if (!silent) setLoading(true);
      try {
        const params = new URLSearchParams();
        if (statusFilter) params.set('status', statusFilter);
        if (kindFilter) params.set('kind', kindFilter);
        if (userFilter) params.set('userId', userFilter);

        const [reqRes, balRes, typesRes, uRes] = await Promise.all([
          apiRequest<{ data: EnrichedLeaveRequest[] }>(`/api/leave/requests?${params.toString()}`),
          apiRequest<{ year: number; leaveTypes: LeaveTypeDoc[]; data: EmployeeBalanceRow[] }>(
            `/api/leave/balances?year=${year}`
          ),
          apiRequest<{ data: LeaveTypeDoc[] }>('/api/leave/types'),
          apiRequest<{ data: SafeUser[] }>('/api/users?limit=100'),
        ]);
        setRequests(reqRes.data);
        setBalanceRows(balRes.data);
        setLeaveTypes(typesRes.data);
        setUsers(uRes.data);
      } catch (err) {
        if (!silent) {
          pushToast(err instanceof ApiError ? err.message : 'Failed to load leave records', 'error');
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [statusFilter, kindFilter, userFilter, year, pushToast]
  );

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useRealtimeSubscription(
    ['leave'],
    () => {
      void loadData({ silent: true });
    },
    () => {
      void loadData({ silent: true });
    }
  );

  useFallbackPolling(() => {
    void loadData({ silent: true });
  }, true);

  const handleDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!decisionTarget) return;
    setSubmittingDecision(true);
    try {
      const endpoint =
        decisionTarget.action === 'approve'
          ? `/api/leave/requests/${decisionTarget.req._id}/approve`
          : `/api/leave/requests/${decisionTarget.req._id}/reject`;
      await apiRequest(endpoint, {
        method: 'POST',
        body: JSON.stringify({ decisionNote: decisionNote.trim() }),
      });
      pushToast(
        decisionTarget.action === 'approve'
          ? `Approved ${decisionTarget.req.employeeName}'s ${decisionTarget.req.kind} (attendance synced)`
          : `Rejected ${decisionTarget.req.employeeName}'s ${decisionTarget.req.kind}`,
        decisionTarget.action === 'approve' ? 'success' : 'info'
      );
      setDecisionTarget(null);
      setDecisionNote('');
      await loadData();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Decision failed', 'error');
    } finally {
      setSubmittingDecision(false);
    }
  };

  const handleSaveBalance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!balanceModal) return;
    try {
      await apiRequest(`/api/leave/balances/${balanceModal.balance._id}`, {
        method: 'PUT',
        body: JSON.stringify({ allotted: Number(balanceModal.allotted) }),
      });
      pushToast('Updated leave allotment', 'success');
      setBalanceModal(null);
      await loadData();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Could not update balance', 'error');
    }
  };

  const handleSaveLeaveType = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        name: typeForm.name.trim(),
        code: typeForm.code.trim().toUpperCase(),
        annualQuota: Number(typeForm.annualQuota),
        paid: typeForm.paid,
        halfDayAllowed: typeForm.halfDayAllowed,
        attachmentRequired: typeForm.attachmentRequired,
      };
      if (typeForm.id) {
        await apiRequest(`/api/leave/types/${typeForm.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        pushToast('Leave type updated', 'success');
      } else {
        await apiRequest('/api/leave/types', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        pushToast('Leave type created', 'success');
      }
      setTypeModal(false);
      await loadData();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Could not save leave type', 'error');
    }
  };

  const handleDeleteLeaveType = async (lt: LeaveTypeDoc) => {
    try {
      await apiRequest(`/api/leave/types/${lt._id}`, { method: 'DELETE' });
      pushToast(`Deleted leave type ${lt.name}`, 'info');
      await loadData();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Delete failed', 'error');
    }
  };

  const pendingCount = requests.filter((r) => r.status === 'pending').length;

  return (
    <div className="space-y-5 max-w-[1440px] mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white">
            Leave &amp; Permission
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300/80 mt-1">
            Approve employee leave &amp; short permissions with automatic attendance synchronization and balance tracking
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'requests', label: `Requests${pendingCount > 0 ? ` (${pendingCount})` : ''}` },
              { id: 'balances', label: 'Balances' },
              { id: 'types', label: 'Leave Types' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`rounded-full px-5 py-2.5 text-sm font-bold transition-all min-h-[42px] cursor-pointer whitespace-nowrap ${
                tab === t.id ? 'nav-pill-active' : 'btn-secondary-glass'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: LEAVE & PERMISSION REQUESTS */}
      {tab === 'requests' && (
        <>
          <div className="glass-panel rounded-[22px] p-3.5 flex flex-wrap items-center gap-2.5">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Filter by request status"
              className="glass-input rounded-full px-3.5 py-2 text-xs font-semibold min-h-[40px]"
            >
              <option value="">All Status</option>
              <option value="pending">Pending</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
              <option value="cancelled">Cancelled</option>
            </select>

            <select
              value={kindFilter}
              onChange={(e) => setKindFilter(e.target.value)}
              aria-label="Filter by request kind"
              className="glass-input rounded-full px-3.5 py-2 text-xs font-semibold min-h-[40px]"
            >
              <option value="">Leave &amp; Permission</option>
              <option value="leave">Leave Only</option>
              <option value="permission">Short Permission Only</option>
            </select>

            <select
              value={userFilter}
              onChange={(e) => setUserFilter(e.target.value)}
              aria-label="Filter by employee"
              className="glass-input rounded-full px-3.5 py-2 text-xs font-semibold min-h-[40px]"
            >
              <option value="">All Employees</option>
              {users.map((u) => (
                <option key={u._id} value={u._id}>
                  {u.name}
                </option>
              ))}
            </select>

            <div className="ml-auto text-xs text-slate-600 dark:text-slate-300 font-medium tabular-num px-2">
              {requests.length} request{requests.length === 1 ? '' : 's'}
            </div>
          </div>

          <div className="glass-panel rounded-[26px] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-900/10 dark:border-white/12 text-xs font-semibold text-slate-600 dark:text-slate-300">
                    <th className="py-3.5 pl-5 pr-3">Employee</th>
                    <th className="py-3.5 px-3">Type &amp; Kind</th>
                    <th className="py-3.5 px-3">Dates / Window</th>
                    <th className="py-3.5 px-3">Reason</th>
                    <th className="py-3.5 px-3">Status</th>
                    <th className="py-3.5 pl-3 pr-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-900/6 dark:divide-white/8 text-sm">
                  {loading ? (
                    Array.from({ length: 4 }).map((_, i) => (
                      <tr key={i}>
                        <td colSpan={6} className="p-4">
                          <div className="h-12 rounded-xl glass-skeleton" />
                        </td>
                      </tr>
                    ))
                  ) : requests.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-14 text-center text-slate-500 dark:text-slate-400">
                        No leave or permission requests match the current filter.
                      </td>
                    </tr>
                  ) : (
                    requests.map((r) => (
                      <tr
                        key={r._id}
                        className="hover:bg-white/40 dark:hover:bg-white/6 transition-colors"
                      >
                        <td className="py-3.5 pl-5 pr-3">
                          <div className="flex items-center gap-3">
                            <AvatarCircle name={r.employeeName} size="sm" />
                            <div className="min-w-0">
                              <div className="font-bold text-slate-900 dark:text-white truncate">
                                {r.employeeName}
                              </div>
                              <div className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
                                {r.employeeCode}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3.5 px-3">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-bold text-slate-900 dark:text-white text-xs">
                              {r.leaveTypeName}
                            </span>
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-400/30">
                              {r.kind}
                            </span>
                            {r.halfDay !== 'none' && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-400/30">
                                Half ({r.halfDay})
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-3 whitespace-nowrap">
                          <div className="font-mono-tabular text-xs font-bold text-slate-800 dark:text-slate-100">
                            {r.fromDate}
                            {r.toDate !== r.fromDate ? ` → ${r.toDate}` : ''}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1 mt-0.5">
                            {r.kind === 'permission' ? (
                              <>
                                <Clock className="w-3 h-3" />
                                <span className="font-mono-tabular">
                                  {r.permissionFromTime || '--:--'} – {r.permissionToTime || '--:--'}
                                </span>
                              </>
                            ) : (
                              <span className="tabular-num font-semibold">
                                {r.daysCount} day{r.daysCount === 1 ? '' : 's'}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-3 max-w-xs">
                          <p className="text-xs text-slate-700 dark:text-slate-200 line-clamp-2">
                            {r.reason || '—'}
                          </p>
                          {r.decisionNote && (
                            <p className="text-[11px] text-indigo-600 dark:text-indigo-300 mt-0.5">
                              Note: {r.decisionNote}
                            </p>
                          )}
                          {r.attachmentUrl && (
                            <a
                              href={r.attachmentUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-600 dark:text-sky-400 hover:underline mt-1"
                            >
                              <Paperclip className="w-3 h-3" />
                              Attachment
                            </a>
                          )}
                        </td>
                        <td className="py-3.5 px-3">
                          <span
                            className={`inline-flex px-2.5 py-1 rounded-full text-xs font-bold capitalize border ${
                              STATUS_BADGE[r.status] || STATUS_BADGE.pending
                            }`}
                          >
                            {r.status}
                          </span>
                          {r.decidedByName && (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              by {r.decidedByName}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 pl-3 pr-5">
                          <div className="flex items-center justify-end gap-1.5">
                            {canApprove && r.status === 'pending' ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDecisionTarget({ req: r, action: 'approve' });
                                    setDecisionNote('');
                                  }}
                                  className="px-3 py-1.5 rounded-xl bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35 text-xs font-bold flex items-center gap-1 cursor-pointer min-h-[36px]"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDecisionTarget({ req: r, action: 'reject' });
                                    setDecisionNote('');
                                  }}
                                  className="px-3 py-1.5 rounded-xl bg-rose-500/18 text-rose-700 dark:text-rose-300 border border-rose-500/35 text-xs font-bold flex items-center gap-1 cursor-pointer min-h-[36px]"
                                >
                                  <X className="w-3.5 h-3.5" />
                                  Reject
                                </button>
                              </>
                            ) : (
                              <span className="text-xs text-slate-400 dark:text-slate-500">—</span>
                            )}
                          </div>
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

      {/* TAB 2: EMPLOYEE LEAVE BALANCES */}
      {tab === 'balances' && (
        <div className="glass-panel rounded-[26px] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Employee Leave Balances · {year}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Available = Allotted − Used − Pending. Click any balance cell to adjust annual allotment.
              </p>
            </div>
            <div className="flex items-center gap-2 glass-input rounded-full px-3.5 py-2">
              <Calendar className="w-4 h-4 text-indigo-500" />
              <select
                value={year}
                onChange={(e) => setYear(Number(e.target.value))}
                aria-label="Balance year"
                className="bg-transparent text-xs font-bold font-mono-tabular focus:outline-none cursor-pointer"
              >
                {[2025, 2026, 2027].map((yr) => (
                  <option key={yr} value={yr}>
                    {yr}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-900/10 dark:border-white/12">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-900/10 dark:border-white/12 text-xs font-semibold text-slate-600 dark:text-slate-300 bg-white/40 dark:bg-white/4">
                  <th className="py-3 pl-4 pr-3">Employee</th>
                  {leaveTypes.map((lt) => (
                    <th key={lt._id} className="py-3 px-3 text-center">
                      <div>{lt.name}</div>
                      <div className="text-[10px] font-mono-tabular text-slate-500 dark:text-slate-400">
                        ({lt.code} · {lt.annualQuota}/yr)
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-900/6 dark:divide-white/8">
                {balanceRows.map((row) => (
                  <tr key={row.userId} className="hover:bg-white/40 dark:hover:bg-white/6">
                    <td className="py-3 pl-4 pr-3">
                      <div className="flex items-center gap-2.5">
                        <AvatarCircle name={row.userName} size="sm" />
                        <div>
                          <div className="font-bold text-slate-900 dark:text-white text-xs">
                            {row.userName}
                          </div>
                          <div className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
                            {row.employeeCode}
                          </div>
                        </div>
                      </div>
                    </td>
                    {leaveTypes.map((lt) => {
                      const b = row.balances.find((x) => x.leaveTypeId === lt._id);
                      if (!b) {
                        return (
                          <td key={lt._id} className="py-3 px-3 text-center text-xs text-slate-400">
                            —
                          </td>
                        );
                      }
                      return (
                        <td key={lt._id} className="py-2.5 px-3 text-center">
                          <button
                            type="button"
                            disabled={!canEdit}
                            onClick={() =>
                              setBalanceModal({
                                employeeName: row.userName,
                                balance: b,
                                allotted: b.allotted,
                              })
                            }
                            className="inline-flex flex-col items-center px-3 py-1.5 rounded-xl bg-white/45 dark:bg-white/6 border border-slate-900/10 dark:border-white/12 hover:border-indigo-400/60 transition-colors cursor-pointer disabled:cursor-default"
                          >
                            <span className="text-sm font-extrabold font-mono-tabular text-emerald-600 dark:text-emerald-400">
                              {b.available} avail
                            </span>
                            <span className="text-[10px] font-mono-tabular text-slate-500 dark:text-slate-400">
                              {b.used} used · {b.pending} pend / {b.allotted}
                            </span>
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: LEAVE TYPES SETTINGS */}
      {tab === 'types' && (
        <div className="glass-panel rounded-[26px] p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                Company Leave Types
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Configure annual quotas, half-day eligibility, and attachment rules
              </p>
            </div>
            {canCreate && (
              <button
                type="button"
                onClick={() => {
                  setTypeForm({
                    id: '',
                    name: '',
                    code: '',
                    annualQuota: 10,
                    paid: true,
                    halfDayAllowed: true,
                    attachmentRequired: false,
                  });
                  setTypeModal(true);
                }}
                className="btn-primary-glass rounded-full px-4 py-2 text-xs font-bold flex items-center gap-1.5 min-h-[40px] cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Add Leave Type
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {leaveTypes.map((lt) => (
              <div
                key={lt._id}
                className="rounded-2xl p-5 bg-white/45 dark:bg-white/6 border border-slate-900/8 dark:border-white/12 flex flex-col justify-between gap-3"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-bold text-base text-slate-900 dark:text-white flex items-center gap-2">
                      <CalendarOff className="w-4 h-4 text-indigo-500" />
                      {lt.name}
                    </div>
                    <span className="font-mono-tabular text-xs font-extrabold px-2.5 py-0.5 rounded-full bg-indigo-500/15 text-indigo-700 dark:text-indigo-300">
                      {lt.code}
                    </span>
                  </div>
                  <div className="mt-3 text-2xl font-extrabold tabular-num text-slate-900 dark:text-white">
                    {lt.annualQuota}{' '}
                    <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                      days / year
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5 mt-3 text-[11px] font-semibold">
                    <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                      {lt.paid ? 'Paid' : 'Unpaid'}
                    </span>
                    {lt.halfDayAllowed && (
                      <span className="px-2 py-0.5 rounded-md bg-sky-500/15 text-sky-700 dark:text-sky-300">
                        Half-day OK
                      </span>
                    )}
                    {lt.attachmentRequired && (
                      <span className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300">
                        Doc Required
                      </span>
                    )}
                  </div>
                </div>
                {(canEdit || canDelete) && (
                  <div className="flex items-center justify-end gap-1.5 pt-2 border-t border-slate-900/8 dark:border-white/10">
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => {
                          setTypeForm({
                            id: lt._id,
                            name: lt.name,
                            code: lt.code,
                            annualQuota: lt.annualQuota,
                            paid: lt.paid,
                            halfDayAllowed: lt.halfDayAllowed,
                            attachmentRequired: lt.attachmentRequired,
                          });
                          setTypeModal(true);
                        }}
                        className="btn-secondary-glass rounded-xl px-3 py-1.5 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="w-3 h-3" />
                        Edit
                      </button>
                    )}
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => handleDeleteLeaveType(lt)}
                        aria-label={`Delete ${lt.name}`}
                        className="p-2 rounded-xl btn-secondary-glass hover:text-rose-500 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Approve / Reject Decision Modal */}
      <GlassModal
        open={Boolean(decisionTarget)}
        onClose={() => setDecisionTarget(null)}
        title={
          decisionTarget?.action === 'approve'
            ? 'Approve Leave Request'
            : 'Reject Leave Request'
        }
        subtitle={
          decisionTarget
            ? `${decisionTarget.req.employeeName} · ${decisionTarget.req.leaveTypeName} (${decisionTarget.req.fromDate} to ${decisionTarget.req.toDate})`
            : ''
        }
        maxWidth="max-w-md"
      >
        <form onSubmit={handleDecision} className="space-y-4">
          {decisionTarget?.action === 'approve' && decisionTarget.req.kind === 'leave' && (
            <div className="rounded-xl p-3 bg-emerald-500/12 border border-emerald-500/30 text-xs text-emerald-800 dark:text-emerald-200">
              Approving this request will deduct{' '}
              <strong>{decisionTarget.req.daysCount} day(s)</strong> from the employee&apos;s balance
              and automatically mark AttendanceDay as{' '}
              <strong>
                {decisionTarget.req.halfDay !== 'none' ? 'half-day' : 'leave'}
              </strong>
              .
            </div>
          )}
          <div>
            <label className="block text-xs font-semibold mb-1.5">Decision Note</label>
            <textarea
              rows={3}
              value={decisionNote}
              onChange={(e) => setDecisionNote(e.target.value)}
              placeholder={
                decisionTarget?.action === 'approve'
                  ? 'Optional approval note...'
                  : 'Reason for rejection...'
              }
              className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setDecisionTarget(null)}
              className="btn-secondary-glass rounded-full px-5 py-2 text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submittingDecision}
              className={`rounded-full px-6 py-2 text-xs font-bold cursor-pointer ${
                decisionTarget?.action === 'approve'
                  ? 'btn-primary-glass'
                  : 'bg-rose-600 text-white hover:bg-rose-500'
              }`}
            >
              {submittingDecision
                ? 'Processing...'
                : decisionTarget?.action === 'approve'
                  ? 'Confirm Approval'
                  : 'Confirm Rejection'}
            </button>
          </div>
        </form>
      </GlassModal>

      {/* Edit Balance Modal */}
      <GlassModal
        open={Boolean(balanceModal)}
        onClose={() => setBalanceModal(null)}
        title="Adjust Annual Allotment"
        subtitle={
          balanceModal
            ? `${balanceModal.employeeName} · ${balanceModal.balance.leaveTypeName} (${year})`
            : ''
        }
        maxWidth="max-w-sm"
      >
        {balanceModal && (
          <form onSubmit={handleSaveBalance} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold mb-1.5">Allotted Days (0–365)</label>
              <input
                type="number"
                step="0.5"
                min={0}
                max={365}
                required
                value={balanceModal.allotted}
                onChange={(e) =>
                  setBalanceModal({ ...balanceModal, allotted: Number(e.target.value) })
                }
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-tabular"
              />
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5">
                Currently used: {balanceModal.balance.used} · pending: {balanceModal.balance.pending}
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setBalanceModal(null)}
                className="btn-secondary-glass rounded-full px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn-primary-glass rounded-full px-5 py-2 text-xs font-bold cursor-pointer"
              >
                Save Allotment
              </button>
            </div>
          </form>
        )}
      </GlassModal>

      {/* Leave Type CRUD Modal */}
      <GlassModal
        open={typeModal}
        onClose={() => setTypeModal(false)}
        title={typeForm.id ? 'Edit Leave Type' : 'New Leave Type'}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleSaveLeaveType} className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Name *</label>
              <input
                type="text"
                required
                value={typeForm.name}
                onChange={(e) => setTypeForm({ ...typeForm, name: e.target.value })}
                placeholder="Bereavement Leave"
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Code *</label>
              <input
                type="text"
                required
                maxLength={12}
                value={typeForm.code}
                onChange={(e) => setTypeForm({ ...typeForm, code: e.target.value.toUpperCase() })}
                placeholder="BL"
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-tabular uppercase"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Annual Quota (days) *</label>
            <input
              type="number"
              min={0}
              max={365}
              required
              value={typeForm.annualQuota}
              onChange={(e) => setTypeForm({ ...typeForm, annualQuota: Number(e.target.value) })}
              className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-tabular"
            />
          </div>
          <div className="space-y-2.5 pt-1">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold">Paid Leave</span>
              <AppleSwitch
                checked={typeForm.paid}
                onChange={(val) => setTypeForm({ ...typeForm, paid: val })}
                label="Paid leave"
              />
            </div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold">Allow Half-Day</span>
              <AppleSwitch
                checked={typeForm.halfDayAllowed}
                onChange={(val) => setTypeForm({ ...typeForm, halfDayAllowed: val })}
                label="Allow half day"
              />
            </div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold">Require Supporting Attachment</span>
              <AppleSwitch
                checked={typeForm.attachmentRequired}
                onChange={(val) => setTypeForm({ ...typeForm, attachmentRequired: val })}
                label="Require attachment"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3">
            <button
              type="button"
              onClick={() => setTypeModal(false)}
              className="btn-secondary-glass rounded-full px-5 py-2 text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn-primary-glass rounded-full px-6 py-2 text-xs font-bold cursor-pointer"
            >
              Save Leave Type
            </button>
          </div>
        </form>
      </GlassModal>
    </div>
  );
}

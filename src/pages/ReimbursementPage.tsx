import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BadgeCheck,
  Check,
  Download,
  Image as ImageIcon,
  Receipt,
  Save,
  X,
} from 'lucide-react';
import { ApiError, apiRequest } from '../api/client';
import { AppleSwitch, AvatarCircle, GlassModal } from '../components/GlassUI';
import { useAuth, type SafeUser } from '../context/AuthContext';
import { useFallbackPolling, useRealtimeSubscription } from '../context/RealtimeContext';
import { useToast } from '../context/ToastContext';
import type {
  ReimbursementClaimDoc,
  ReimbursementSettingsDoc,
  VehicleType,
} from '../../server/types';

interface EnrichedClaim extends ReimbursementClaimDoc {
  employeeName: string;
  employeeCode: string;
  decidedByName: string | null;
}

interface MonthlyUserTotal {
  userId: string;
  employeeName: string;
  claimsCount: number;
  totalAmount: number;
  approvedOrPaidAmount: number;
  totalKm: number;
}

interface ReimbursementsResponse {
  settings: ReimbursementSettingsDoc;
  data: EnrichedClaim[];
  monthlyTotalsByUser: MonthlyUserTotal[];
  summary: {
    totalClaims: number;
    pendingCount: number;
    pendingAmount: number;
    approvedAmount: number;
    paidAmount: number;
    flaggedCount: number;
  };
}

type ReimbTab = 'claims' | 'totals' | 'settings';

const STATUS_STYLE: Record<string, string> = {
  pending: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/35',
  approved: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/35',
  paid: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/35',
  rejected: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/35',
};

const VEHICLES: Array<{ key: VehicleType; label: string }> = [
  { key: 'bike', label: 'Two-Wheeler / Bike' },
  { key: 'car', label: 'Car / Four-Wheeler' },
  { key: 'bus', label: 'Bus / Public Transit' },
  { key: 'train', label: 'Train / Metro' },
  { key: 'flight', label: 'Flight' },
];

export function ReimbursementPage() {
  const { can } = useAuth();
  const { pushToast } = useToast();

  const [tab, setTab] = useState<ReimbTab>('claims');
  const [resData, setResData] = useState<ReimbursementsResponse | null>(null);
  const [users, setUsers] = useState<SafeUser[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [userFilter, setUserFilter] = useState('');
  const [flaggedOnly, setFlaggedOnly] = useState(false);

  // Settings form
  const [settingsForm, setSettingsForm] = useState<ReimbursementSettingsDoc | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);

  // Decision modal
  const [decisionTarget, setDecisionTarget] = useState<{
    claim: EnrichedClaim;
    action: 'approve' | 'reject';
  } | null>(null);
  const [decisionNote, setDecisionNote] = useState('');

  // Receipt preview lightbox
  const [receiptUrl, setReceiptUrl] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const canApprove = can('reimbursements', 'approve');
  const canEditSettings = can('reimbursements', 'edit');

  const loadData = useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = Boolean(options?.silent);
      if (!silent) setLoading(true);
      try {
        const params = new URLSearchParams();
        if (statusFilter) params.set('status', statusFilter);
        if (typeFilter) params.set('type', typeFilter);
        if (userFilter) params.set('userId', userFilter);

        const [rRes, uRes] = await Promise.all([
          apiRequest<ReimbursementsResponse>(`/api/reimbursements?${params.toString()}`),
          apiRequest<{ data: SafeUser[] }>('/api/users?limit=100'),
        ]);
        setResData(rRes);
        if (!silent) {
          setSettingsForm(rRes.settings);
        }
        setUsers(uRes.data);
      } catch (err) {
        if (!silent) {
          pushToast(err instanceof ApiError ? err.message : 'Failed to load reimbursements', 'error');
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [statusFilter, typeFilter, userFilter, pushToast]
  );

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useRealtimeSubscription(
    ['reimbursement'],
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

  const currency = resData?.settings.currency || 'INR';
  const claims = (resData?.data ?? []).filter((c) => !flaggedOnly || c.exceedsTrackedFlag);

  const handleDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!decisionTarget) return;
    try {
      const url = `/api/reimbursements/${decisionTarget.claim._id}/${decisionTarget.action}`;
      await apiRequest(url, {
        method: 'POST',
        body: JSON.stringify({ decisionNote: decisionNote.trim() }),
      });
      pushToast(
        decisionTarget.action === 'approve'
          ? 'Reimbursement claim approved'
          : 'Reimbursement claim rejected',
        decisionTarget.action === 'approve' ? 'success' : 'info'
      );
      setDecisionTarget(null);
      setDecisionNote('');
      await loadData();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Action failed', 'error');
    }
  };

  const handleMarkPaid = async (claim: EnrichedClaim) => {
    try {
      await apiRequest(`/api/reimbursements/${claim._id}/mark-paid`, { method: 'POST' });
      pushToast(`Marked ${claim.employeeName}'s claim as Paid`, 'success');
      await loadData();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Could not mark paid', 'error');
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settingsForm) return;
    setSavingSettings(true);
    try {
      await apiRequest('/api/reimbursements/settings', {
        method: 'PUT',
        body: JSON.stringify({
          perKmRateByVehicle: settingsForm.perKmRateByVehicle,
          receiptRequired: settingsForm.receiptRequired,
          approvalLevels: Number(settingsForm.approvalLevels) || 1,
          currency: settingsForm.currency.trim() || 'INR',
        }),
      });
      pushToast('Reimbursement rate settings saved', 'success');
      await loadData();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Failed to save settings', 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      const params = new URLSearchParams();
      if (statusFilter) params.set('status', statusFilter);
      if (typeFilter) params.set('type', typeFilter);
      if (userFilter) params.set('userId', userFilter);
      const csv = await apiRequest<string>(`/api/reimbursements/export.csv?${params.toString()}`);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'fieldtrack-reimbursements.csv';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      pushToast('Reimbursements CSV exported', 'success');
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'CSV export failed', 'error');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-5 max-w-[1440px] mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white">
            Reimbursement &amp; KM Claims
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300/80 mt-1">
            Verify travel mileage against GPS-tracked distance, review receipts, and settle employee payouts
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'claims', label: 'Claims' },
              { id: 'totals', label: 'Monthly Totals' },
              { id: 'settings', label: 'Per-KM Rates' },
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

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="glass-card rounded-[24px] p-5">
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            Pending Approval
          </div>
          <div className="text-3xl font-extrabold tabular-num text-amber-600 dark:text-amber-400 mt-1">
            {currency} {resData?.summary.pendingAmount ?? 0}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-num">
            {resData?.summary.pendingCount ?? 0} claim(s) waiting
          </div>
        </div>

        <div className="glass-card rounded-[24px] p-5">
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            Approved (Unpaid)
          </div>
          <div className="text-3xl font-extrabold tabular-num text-sky-600 dark:text-sky-400 mt-1">
            {currency} {resData?.summary.approvedAmount ?? 0}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Ready to mark as paid
          </div>
        </div>

        <div className="glass-card rounded-[24px] p-5">
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            Settled / Paid
          </div>
          <div className="text-3xl font-extrabold tabular-num text-emerald-600 dark:text-emerald-400 mt-1">
            {currency} {resData?.summary.paidAmount ?? 0}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-num">
            {resData?.summary.totalClaims ?? 0} total claims
          </div>
        </div>

        <div className="glass-card rounded-[24px] p-5">
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            GPS Variance Flagged
          </div>
          <div className="text-3xl font-extrabold tabular-num text-rose-600 dark:text-rose-400 mt-1">
            {resData?.summary.flaggedCount ?? 0}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Claimed km &gt; tracked km + 20%
          </div>
        </div>
      </div>

      {/* TAB 1: CLAIMS TABLE */}
      {tab === 'claims' && (
        <>
          <div className="glass-panel rounded-[22px] p-3.5 flex flex-wrap items-center gap-2.5">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Filter claims by status"
              className="glass-input rounded-full px-3.5 py-2 text-xs font-semibold min-h-[40px]"
            >
              <option value="">All Status</option>
              <option value="pending">Pending</option>
              <option value="approved">Approved</option>
              <option value="paid">Paid</option>
              <option value="rejected">Rejected</option>
            </select>

            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              aria-label="Filter claims by type"
              className="glass-input rounded-full px-3.5 py-2 text-xs font-semibold min-h-[40px]"
            >
              <option value="">All Types</option>
              <option value="travel">Travel (KM)</option>
              <option value="food">Food</option>
              <option value="stay">Stay</option>
              <option value="other">Other</option>
            </select>

            <select
              value={userFilter}
              onChange={(e) => setUserFilter(e.target.value)}
              aria-label="Filter claims by employee"
              className="glass-input rounded-full px-3.5 py-2 text-xs font-semibold min-h-[40px]"
            >
              <option value="">All Employees</option>
              {users.map((u) => (
                <option key={u._id} value={u._id}>
                  {u.name}
                </option>
              ))}
            </select>

            <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-full btn-secondary-glass text-xs font-semibold cursor-pointer min-h-[40px]">
              <input
                type="checkbox"
                checked={flaggedOnly}
                onChange={(e) => setFlaggedOnly(e.target.checked)}
                className="accent-rose-500"
              />
              <span>Flagged (&gt;+20% GPS)</span>
            </label>

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={exporting}
              className="ml-auto btn-primary-glass rounded-full px-4 py-2 text-xs font-bold flex items-center gap-1.5 min-h-[40px] cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>{exporting ? 'Exporting...' : 'Export CSV'}</span>
            </button>
          </div>

          <div className="glass-panel rounded-[26px] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-900/10 dark:border-white/12 text-xs font-semibold text-slate-600 dark:text-slate-300">
                    <th className="py-3.5 pl-5 pr-3">Employee &amp; Date</th>
                    <th className="py-3.5 px-3">Type / Route</th>
                    <th className="py-3.5 px-3">Claimed vs Tracked GPS</th>
                    <th className="py-3.5 px-3">Amount</th>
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
                  ) : claims.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-14 text-center text-slate-500 dark:text-slate-400">
                        No reimbursement claims match the current filter.
                      </td>
                    </tr>
                  ) : (
                    claims.map((c) => (
                      <tr
                        key={c._id}
                        className="hover:bg-white/40 dark:hover:bg-white/6 transition-colors"
                      >
                        <td className="py-3.5 pl-4 pr-2.5 whitespace-nowrap">
                          <div className="flex items-center gap-2.5">
                            <AvatarCircle name={c.employeeName} size="sm" />
                            <div>
                              <div className="font-bold text-slate-900 dark:text-white leading-tight">
                                {c.employeeName}
                              </div>
                              <div className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400 mt-0.5">
                                {c.date} · {c.employeeCode}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3.5 px-2.5 max-w-[215px]">
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold capitalize text-xs text-slate-900 dark:text-white">
                              {c.type}
                            </span>
                            {c.vehicleType && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold capitalize bg-indigo-500/15 text-indigo-700 dark:text-indigo-300">
                                {c.vehicleType}
                              </span>
                            )}
                          </div>
                          {(c.fromPlace || c.toPlace) && (
                            <div className="text-xs text-slate-600 dark:text-slate-300 truncate mt-0.5">
                              {c.fromPlace} → {c.toPlace}
                            </div>
                          )}
                          {c.description && (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {c.description}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-2.5 whitespace-nowrap">
                          {c.type === 'travel' ? (
                            <div className="space-y-1">
                              <div className="font-mono-tabular text-xs font-bold text-slate-800 dark:text-slate-100">
                                Claimed: {c.distanceKm} km{' '}
                                <span className="text-slate-400 font-normal">
                                  ({currency} {c.ratePerKm}/km)
                                </span>
                              </div>
                              <div className="font-mono-tabular text-xs text-slate-500 dark:text-slate-400">
                                Tracked GPS:{' '}
                                {c.trackedDistanceKm !== null ? `${c.trackedDistanceKm} km` : 'N/A'}
                              </div>
                              {c.exceedsTrackedFlag && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-500/40">
                                  <AlertTriangle className="w-3 h-3" />
                                  &gt;+20% GPS Variance
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400">Expense claim</span>
                          )}
                        </td>
                        <td className="py-3.5 px-2.5 whitespace-nowrap">
                          <div className="font-mono-tabular text-sm font-extrabold text-slate-900 dark:text-white">
                            {currency} {c.amount.toFixed(2)}
                          </div>
                          {c.receiptUrl && (
                            <button
                              type="button"
                              onClick={() => setReceiptUrl(c.receiptUrl)}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-600 dark:text-sky-400 hover:underline mt-0.5 cursor-pointer"
                            >
                              <ImageIcon className="w-3 h-3" />
                              View Receipt
                            </button>
                          )}
                        </td>
                        <td className="py-3.5 px-2.5 max-w-[130px]">
                          <span
                            className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-bold capitalize border ${
                              STATUS_STYLE[c.status] || STATUS_STYLE.pending
                            }`}
                          >
                            {c.status}
                          </span>
                          {c.decisionNote && (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                              {c.decisionNote}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 pl-2 pr-4 whitespace-nowrap">
                          <div className="flex items-center justify-end gap-1.5">
                            {canApprove && c.status === 'pending' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDecisionTarget({ claim: c, action: 'approve' });
                                    setDecisionNote('');
                                  }}
                                  className="px-2.5 py-1.5 rounded-xl bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35 text-xs font-bold flex items-center gap-1 cursor-pointer min-h-[34px] whitespace-nowrap"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDecisionTarget({ claim: c, action: 'reject' });
                                    setDecisionNote('');
                                  }}
                                  className="px-2.5 py-1.5 rounded-xl bg-rose-500/18 text-rose-700 dark:text-rose-300 border border-rose-500/35 text-xs font-bold flex items-center gap-1 cursor-pointer min-h-[34px] whitespace-nowrap"
                                >
                                  <X className="w-3.5 h-3.5" />
                                  Reject
                                </button>
                              </>
                            )}
                            {canApprove && c.status === 'approved' && (
                              <button
                                type="button"
                                onClick={() => handleMarkPaid(c)}
                                className="px-2.5 py-1.5 rounded-xl bg-indigo-500/20 text-indigo-700 dark:text-indigo-200 border border-indigo-400/40 text-xs font-bold flex items-center gap-1 cursor-pointer min-h-[34px] whitespace-nowrap"
                              >
                                <BadgeCheck className="w-3.5 h-3.5" />
                                Mark Paid
                              </button>
                            )}
                            {(c.status === 'paid' || c.status === 'rejected') && (
                              <span className="text-xs text-slate-400">—</span>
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

      {/* TAB 2: MONTHLY TOTALS BY EMPLOYEE */}
      {tab === 'totals' && (
        <div className="glass-panel rounded-[26px] p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Receipt className="w-5 h-5 text-indigo-500" />
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">
              Reimbursement Totals by Employee
            </h2>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-900/10 dark:border-white/12">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-900/10 dark:border-white/12 text-xs font-semibold text-slate-600 dark:text-slate-300 bg-white/40 dark:bg-white/4">
                  <th className="py-3 pl-4 pr-3">Employee</th>
                  <th className="py-3 px-3 text-right">Claims</th>
                  <th className="py-3 px-3 text-right">Total Claimed KM</th>
                  <th className="py-3 px-3 text-right">Approved / Paid</th>
                  <th className="py-3 pl-3 pr-4 text-right">Total Claimed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-900/6 dark:divide-white/8">
                {(resData?.monthlyTotalsByUser ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-slate-500 dark:text-slate-400">
                      No reimbursement totals available.
                    </td>
                  </tr>
                ) : (
                  (resData?.monthlyTotalsByUser ?? []).map((row) => (
                    <tr key={row.userId} className="hover:bg-white/40 dark:hover:bg-white/6">
                      <td className="py-3 pl-4 pr-3 font-bold text-slate-900 dark:text-white">
                        {row.employeeName}
                      </td>
                      <td className="py-3 px-3 text-right font-mono-tabular">{row.claimsCount}</td>
                      <td className="py-3 px-3 text-right font-mono-tabular">
                        {row.totalKm} km
                      </td>
                      <td className="py-3 px-3 text-right font-mono-tabular font-bold text-emerald-600 dark:text-emerald-400">
                        {currency} {row.approvedOrPaidAmount.toFixed(2)}
                      </td>
                      <td className="py-3 pl-3 pr-4 text-right font-mono-tabular font-extrabold text-slate-900 dark:text-white">
                        {currency} {row.totalAmount.toFixed(2)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: PER-KM RATE SETTINGS */}
      {tab === 'settings' && settingsForm && (
        <form onSubmit={handleSaveSettings} className="glass-panel rounded-[26px] p-6 space-y-5 max-w-2xl">
          <div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">
              Per-KM Travel Rate Policy
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Server automatically computes travel claim amounts as distanceKm × vehicle rate.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {VEHICLES.map((v) => (
              <div key={v.key}>
                <label className="block text-xs font-semibold mb-1.5">
                  {v.label} ({settingsForm.currency}/km)
                </label>
                <input
                  type="number"
                  step="0.5"
                  min={0}
                  max={500}
                  disabled={!canEditSettings}
                  value={settingsForm.perKmRateByVehicle[v.key]}
                  onChange={(e) =>
                    setSettingsForm({
                      ...settingsForm,
                      perKmRateByVehicle: {
                        ...settingsForm.perKmRateByVehicle,
                        [v.key]: Number(e.target.value),
                      },
                    })
                  }
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-tabular"
                />
              </div>
            ))}

            <div>
              <label className="block text-xs font-semibold mb-1.5">Currency Code</label>
              <input
                type="text"
                maxLength={8}
                disabled={!canEditSettings}
                value={settingsForm.currency}
                onChange={(e) =>
                  setSettingsForm({ ...settingsForm, currency: e.target.value.toUpperCase() })
                }
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-tabular uppercase"
              />
            </div>
          </div>

          <div className="rounded-2xl p-4 bg-white/45 dark:bg-white/6 border border-slate-900/8 dark:border-white/10 flex items-center justify-between">
            <div>
              <div className="text-sm font-bold text-slate-900 dark:text-white">
                Require Receipt Upload
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Mandate bill/receipt photo on food, stay, and other expense claims
              </div>
            </div>
            <AppleSwitch
              checked={settingsForm.receiptRequired}
              disabled={!canEditSettings}
              onChange={(val) => setSettingsForm({ ...settingsForm, receiptRequired: val })}
              label="Require receipt upload"
            />
          </div>

          {canEditSettings && (
            <button
              type="submit"
              disabled={savingSettings}
              className="btn-primary-glass rounded-full px-6 py-3 text-sm font-bold flex items-center gap-2 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>{savingSettings ? 'Saving...' : 'Save Rate Policy'}</span>
            </button>
          )}
        </form>
      )}

      {/* Decision Modal */}
      <GlassModal
        open={Boolean(decisionTarget)}
        onClose={() => setDecisionTarget(null)}
        title={
          decisionTarget?.action === 'approve'
            ? 'Approve Reimbursement Claim'
            : 'Reject Reimbursement Claim'
        }
        subtitle={
          decisionTarget
            ? `${decisionTarget.claim.employeeName} · ${currency} ${decisionTarget.claim.amount.toFixed(2)} (${decisionTarget.claim.date})`
            : ''
        }
        maxWidth="max-w-md"
      >
        <form onSubmit={handleDecision} className="space-y-4">
          {decisionTarget?.claim.exceedsTrackedFlag && (
            <div className="rounded-xl p-3 bg-rose-500/12 border border-rose-500/35 text-xs text-rose-700 dark:text-rose-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Claimed distance ({decisionTarget.claim.distanceKm} km) exceeds GPS-tracked distance
                ({decisionTarget.claim.trackedDistanceKm} km) by more than 20%.
              </span>
            </div>
          )}
          <div>
            <label className="block text-xs font-semibold mb-1.5">Approver Note</label>
            <textarea
              rows={3}
              value={decisionNote}
              onChange={(e) => setDecisionNote(e.target.value)}
              placeholder="Optional audit note..."
              className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setDecisionTarget(null)}
              className="btn-secondary-glass rounded-full px-5 py-2 text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className={`rounded-full px-6 py-2 text-xs font-bold cursor-pointer ${
                decisionTarget?.action === 'approve'
                  ? 'btn-primary-glass'
                  : 'bg-rose-600 text-white hover:bg-rose-500'
              }`}
            >
              {decisionTarget?.action === 'approve' ? 'Confirm Approval' : 'Confirm Rejection'}
            </button>
          </div>
        </form>
      </GlassModal>

      {/* Receipt Lightbox */}
      <GlassModal
        open={Boolean(receiptUrl)}
        onClose={() => setReceiptUrl(null)}
        title="Claim Receipt"
        maxWidth="max-w-lg"
      >
        {receiptUrl && (
          <img
            src={receiptUrl}
            alt="Submitted reimbursement receipt"
            className="w-full max-h-[65vh] object-contain rounded-2xl border border-white/15"
          />
        )}
      </GlassModal>
    </div>
  );
}

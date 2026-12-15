import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Download,
  Edit3,
  History,
  MapPin,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Tag,
  Trash2,
  Upload,
} from 'lucide-react';
import { ApiError, apiRequest } from '../api/client';
import { GlassModal, formatTimeInTz } from '../components/GlassUI';
import { MapPinPicker } from '../components/MapPinPicker';
import { useAuth, type SafeUser } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type { CustomerDoc, VisitDoc } from '../../server/types';

interface EnrichedCustomer extends CustomerDoc {
  assignedToName: string | null;
  assignedUserId?: string | null;
  unassigned?: boolean;
  assignmentStatus?: 'assigned' | 'unassigned';
}

interface CoverageSummary {
  total: number;
  visitedLast7Days: number;
  visitedLast30Days: number;
  coverage7dPercent: number;
  coverage30dPercent: number;
}

interface CsvImportResponse {
  importedCount: number;
  errorCount: number;
  errors: Array<{ rowNumber: number; raw: string; error: string }>;
}

export function CustomersPage() {
  const { can, company } = useAuth();
  const { pushToast } = useToast();

  const [customers, setCustomers] = useState<EnrichedCustomer[]>([]);
  const [coverage, setCoverage] = useState<CoverageSummary | null>(null);
  const [availableTags, setAvailableTags] = useState<string[]>([]);
  const [users, setUsers] = useState<SafeUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Filters
  const [search, setSearch] = useState('');
  const [assigneeFilter, setAssigneeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [tagFilter, setTagFilter] = useState('');

  // Add/Edit Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<EnrichedCustomer | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    name: '',
    code: '',
    contactPerson: '',
    phone: '',
    email: '',
    address: '',
    latitude: 12.9716,
    longitude: 77.5946,
    radiusMeters: 150,
    assignedTo: '',
    tagsText: '',
    status: 'active' as 'active' | 'inactive',
    notes: '',
  });

  // Detail Visit History Modal
  const [historyModal, setHistoryModal] = useState<{
    customer: CustomerDoc;
    visits: Array<VisitDoc & { employeeName: string }>;
  } | null>(null);

  // CSV Import Modal
  const [importOpen, setImportOpen] = useState(false);
  const [csvText, setCsvText] = useState(
    'name,phone,address,assignedEmployeePhone,latitude,longitude,radiusMeters,tags\nMetro Care Pharmacy,+919845099111,"12 Indiranagar 2nd Stage, Bengaluru",+919800000011,12.9788,77.6412,150,retail;priority\nBroken Row Only Name,,'
  );
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<CsvImportResponse | null>(null);

  const loadData = useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = Boolean(options?.silent);
      if (!silent) {
        setLoading(true);
      } else {
        setRefreshing(true);
      }
      try {
        const params = new URLSearchParams();
        if (search.trim()) params.set('search', search.trim());
        if (assigneeFilter) params.set('assignee', assigneeFilter);
        if (statusFilter) params.set('status', statusFilter);
        if (tagFilter) params.set('tag', tagFilter);

        const [cRes, uRes] = await Promise.all([
          apiRequest<{
            data: EnrichedCustomer[];
            coverage: CoverageSummary;
            tags?: string[];
            availableTags?: string[];
          }>(`/api/customers?${params.toString()}`),
          apiRequest<{ data: SafeUser[] }>('/api/users?limit=100'),
        ]);
        setCustomers(cRes.data ?? []);
        setCoverage(cRes.coverage ?? null);
        setAvailableTags(cRes.tags ?? cRes.availableTags ?? []);
        setUsers((uRes.data ?? []).filter((u) => u.status === 'active'));
      } catch (err) {
        if (!silent) {
          pushToast(err instanceof ApiError ? err.message : 'Failed to load customers', 'error');
        }
      } finally {
        if (!silent) {
          setLoading(false);
        } else {
          setRefreshing(false);
        }
      }
    },
    [search, assigneeFilter, statusFilter, tagFilter, pushToast]
  );

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Real-time background sync so mobile-added or claimed customers appear automatically
  useEffect(() => {
    const refreshIfIdle = () => {
      if (document.visibilityState !== 'visible') return;
      if (modalOpen || importOpen || Boolean(historyModal)) return;
      void loadData({ silent: true });
    };

    const intervalId = window.setInterval(refreshIfIdle, 10_000);
    window.addEventListener('focus', refreshIfIdle);
    document.addEventListener('visibilitychange', refreshIfIdle);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', refreshIfIdle);
      document.removeEventListener('visibilitychange', refreshIfIdle);
    };
  }, [loadData, modalOpen, importOpen, historyModal]);

  const openCreate = () => {
    setEditing(null);
    setForm({
      name: '',
      code: '',
      contactPerson: '',
      phone: '',
      email: '',
      address: '',
      latitude: 12.9716,
      longitude: 77.5946,
      radiusMeters: 150,
      assignedTo: '',
      tagsText: '',
      status: 'active',
      notes: '',
    });
    setModalOpen(true);
  };

  const openEdit = (c: EnrichedCustomer) => {
    setEditing(c);
    setForm({
      name: c.name,
      code: c.code,
      contactPerson: c.contactPerson,
      phone: c.phone,
      email: c.email,
      address: c.address,
      latitude: c.latitude ?? 12.9716,
      longitude: c.longitude ?? 77.5946,
      radiusMeters: c.radiusMeters || 150,
      assignedTo: c.assignedTo ?? '',
      tagsText: (c.tags ?? []).join(', '),
      status: c.status,
      notes: c.notes,
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        name: form.name.trim(),
        code: form.code.trim(),
        contactPerson: form.contactPerson.trim(),
        phone: form.phone.trim(),
        email: form.email.trim(),
        address: form.address.trim(),
        latitude: Number(form.latitude),
        longitude: Number(form.longitude),
        radiusMeters: Number(form.radiusMeters) || 150,
        assignedTo: form.assignedTo || null,
        tags: form.tagsText
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        status: form.status,
        notes: form.notes.trim(),
      };
      if (editing) {
        await apiRequest(`/api/customers/${editing._id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        pushToast('Customer updated', 'success');
      } else {
        await apiRequest('/api/customers', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        pushToast('Customer added', 'success');
      }
      setModalOpen(false);
      await loadData();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Save failed', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (c: EnrichedCustomer) => {
    try {
      await apiRequest(`/api/customers/${c._id}`, { method: 'DELETE' });
      pushToast(`Removed ${c.name}`, 'info');
      await loadData();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Delete failed', 'error');
    }
  };

  const openHistory = async (c: EnrichedCustomer) => {
    try {
      const res = await apiRequest<{
        customer: CustomerDoc;
        visits: Array<VisitDoc & { employeeName: string }>;
      }>(`/api/customers/${c._id}`);
      setHistoryModal(res);
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Failed to load history', 'error');
    }
  };

  const handleExportCsv = async () => {
    try {
      const text = await apiRequest<string>('/api/customers/export.csv');
      const blob = new Blob([text], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'fieldtrack-customers.csv';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      pushToast('Customers CSV exported', 'success');
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Export failed', 'error');
    }
  };

  const handleImportCsv = async (e: React.FormEvent) => {
    e.preventDefault();
    setImporting(true);
    try {
      const res = await apiRequest<CsvImportResponse>('/api/customers/import-csv', {
        method: 'POST',
        body: JSON.stringify({ csvText }),
      });
      setImportResult(res);
      pushToast(
        `Imported ${res.importedCount} customer(s)${res.errorCount > 0 ? ` with ${res.errorCount} row error(s)` : ''}`,
        res.importedCount > 0 ? 'success' : 'error'
      );
      await loadData();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Import failed', 'error');
    } finally {
      setImporting(false);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCsvText(reader.result);
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="space-y-5 max-w-[1440px] mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white">
            Customers
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300/80 mt-1">
            Light CRM accounts, geofenced visit verification, coverage stats, and CSV import/export
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            data-testid="refresh-customers-btn"
            onClick={() => void loadData({ silent: true })}
            aria-label="Refresh customers"
            className="btn-secondary-glass rounded-full px-3.5 py-2.5 text-xs font-bold flex items-center gap-1.5 min-h-[42px] cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          {can('customers', 'export') && (
            <button
              type="button"
              onClick={handleExportCsv}
              className="btn-secondary-glass rounded-full px-4 py-2.5 text-xs font-bold flex items-center gap-1.5 min-h-[42px] cursor-pointer"
            >
              <Download className="w-4 h-4" />
              Export CSV
            </button>
          )}
          {can('customers', 'create') && (
            <>
              <button
                type="button"
                onClick={() => {
                  setImportResult(null);
                  setImportOpen(true);
                }}
                className="btn-secondary-glass rounded-full px-4 py-2.5 text-xs font-bold flex items-center gap-1.5 min-h-[42px] cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                Import CSV
              </button>
              <button
                type="button"
                onClick={openCreate}
                className="btn-primary-glass rounded-full px-5 py-2.5 text-xs font-bold flex items-center gap-1.5 min-h-[42px] cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Add Customer
              </button>
            </>
          )}
        </div>
      </div>

      {/* Coverage KPIs */}
      {coverage && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className="glass-card rounded-[22px] p-4 flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-full bg-indigo-500/15 border border-indigo-400/35 flex items-center justify-center">
              <Building2 className="w-5 h-5 text-indigo-500" />
            </div>
            <div>
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Total Accounts
              </div>
              <div className="text-2xl font-extrabold tabular-num">{coverage.total}</div>
            </div>
          </div>
          <div className="glass-card rounded-[22px] p-4 flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-full bg-emerald-500/15 border border-emerald-400/35 flex items-center justify-center">
              <CheckCircle2 className="w-5 h-5 text-emerald-500" />
            </div>
            <div>
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Visited (Last 7d)
              </div>
              <div className="text-2xl font-extrabold tabular-num text-emerald-600 dark:text-emerald-400">
                {coverage.visitedLast7Days}{' '}
                <span className="text-xs font-semibold opacity-75">
                  ({coverage.coverage7dPercent}%)
                </span>
              </div>
            </div>
          </div>
          <div className="glass-card rounded-[22px] p-4 flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-full bg-sky-500/15 border border-sky-400/35 flex items-center justify-center">
              <MapPin className="w-5 h-5 text-sky-500" />
            </div>
            <div>
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Visited (Last 30d)
              </div>
              <div className="text-2xl font-extrabold tabular-num">
                {coverage.visitedLast30Days}{' '}
                <span className="text-xs font-semibold text-slate-400">
                  ({coverage.coverage30dPercent}%)
                </span>
              </div>
            </div>
          </div>
          <div className="glass-card rounded-[22px] p-4 flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-full bg-amber-500/15 border border-amber-400/35 flex items-center justify-center">
              <AlertTriangle className="w-5 h-5 text-amber-500" />
            </div>
            <div>
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Unvisited (30d)
              </div>
              <div className="text-2xl font-extrabold tabular-num text-amber-600 dark:text-amber-400">
                {Math.max(0, coverage.total - coverage.visitedLast30Days)}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Filter Bar */}
      <div className="glass-panel rounded-[22px] p-3.5 flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search customer, code, phone, address..."
            className="glass-input w-full rounded-full pl-10 pr-4 py-2 text-xs min-h-[38px]"
          />
        </div>
        <select
          value={assigneeFilter}
          onChange={(e) => setAssigneeFilter(e.target.value)}
          aria-label="Filter by assigned rep"
          className="glass-input rounded-full px-3.5 py-2 text-xs font-semibold min-h-[38px]"
        >
          <option value="">All Owners</option>
          <option value="unassigned">Unassigned</option>
          {users.map((u) => (
            <option key={u._id} value={u._id}>
              {u.name}
            </option>
          ))}
        </select>
        <select
          value={tagFilter}
          onChange={(e) => setTagFilter(e.target.value)}
          aria-label="Filter by tag"
          className="glass-input rounded-full px-3.5 py-2 text-xs font-semibold min-h-[38px]"
        >
          <option value="">All Tags</option>
          {availableTags.map((t) => (
            <option key={t} value={t}>
              #{t}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Filter by status"
          className="glass-input rounded-full px-3.5 py-2 text-xs font-semibold min-h-[38px]"
        >
          <option value="">All Status</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </select>
      </div>

      {/* Table */}
      <div className="glass-panel rounded-[26px] overflow-hidden">
        <div className="overflow-x-auto">
          <table
            data-testid="customers-table"
            className="w-full text-left border-collapse text-sm"
          >
            <thead>
              <tr className="border-b border-slate-900/10 dark:border-white/12 text-xs font-semibold text-slate-600 dark:text-slate-300">
                <th className="py-3.5 pl-5 pr-3">Customer</th>
                <th className="py-3.5 px-3">Contact</th>
                <th className="py-3.5 px-3">Geofence</th>
                <th className="py-3.5 px-3">Owner &amp; Tags</th>
                <th className="py-3.5 px-3">Visit Activity</th>
                <th className="py-3.5 pl-3 pr-5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-900/6 dark:divide-white/8">
              {loading ? (
                Array.from({ length: 4 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={6} className="p-4">
                      <div className="h-12 rounded-xl glass-skeleton" />
                    </td>
                  </tr>
                ))
              ) : customers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-500 dark:text-slate-400">
                    No customers found.
                  </td>
                </tr>
              ) : (
                customers.map((c) => (
                  <tr
                    key={c._id}
                    data-testid={`customer-row-${c.code}`}
                    className="hover:bg-white/40 dark:hover:bg-white/6 transition-colors"
                  >
                    <td className="py-3.5 pl-5 pr-3">
                      <div className="font-bold text-slate-900 dark:text-white flex items-center gap-2">
                        <span>{c.name}</span>
                        <span className="font-mono-tabular text-[11px] px-2 py-0.5 rounded-md bg-indigo-500/12 text-indigo-600 dark:text-indigo-300">
                          {c.code}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[280px] mt-0.5">
                        {c.address}
                      </div>
                    </td>
                    <td className="py-3.5 px-3 text-xs">
                      <div className="font-semibold">{c.contactPerson || '—'}</div>
                      <div className="text-slate-500 dark:text-slate-400 font-mono-tabular flex items-center gap-1 mt-0.5">
                        <Phone className="w-3 h-3" />
                        {c.phone}
                      </div>
                    </td>
                    <td className="py-3.5 px-3 text-xs font-mono-tabular">
                      {c.latitude !== null && c.longitude !== null ? (
                        <div>
                          <div>
                            {c.latitude.toFixed(4)}, {c.longitude.toFixed(4)}
                          </div>
                          <div className="text-[11px] text-indigo-500 dark:text-indigo-300">
                            {c.radiusMeters}m radius
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-400">No pin</span>
                      )}
                    </td>
                    <td className="py-3.5 px-3 text-xs">
                      {c.assignedTo && c.assignedToName ? (
                        <div className="font-semibold">{c.assignedToName}</div>
                      ) : (
                        <span
                          data-testid="unassigned-badge"
                          className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/35"
                        >
                          Unassigned
                        </span>
                      )}
                      <div className="flex flex-wrap gap-1 mt-1">
                        {(c.tags ?? []).slice(0, 3).map((t) => (
                          <span
                            key={t}
                            className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-900/6 dark:bg-white/10"
                          >
                            <Tag className="w-2.5 h-2.5" />
                            {t}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="py-3.5 px-3 text-xs">
                      <div className="font-bold tabular-num">{c.totalVisits} visits</div>
                      <div className="text-slate-500 dark:text-slate-400 font-mono-tabular">
                        {c.lastVisitAt ? `Last: ${c.lastVisitAt.slice(0, 10)}` : 'Never visited'}
                      </div>
                    </td>
                    <td className="py-3.5 pl-3 pr-5 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => openHistory(c)}
                          title="Visit History"
                          className="btn-secondary-glass rounded-xl px-2.5 py-1.5 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <History className="w-3.5 h-3.5" />
                          History
                        </button>
                        {can('customers', 'edit') && (
                          <button
                            type="button"
                            onClick={() => openEdit(c)}
                            aria-label={`Edit ${c.name}`}
                            className="p-2 rounded-xl btn-secondary-glass cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {can('customers', 'delete') && (
                          <button
                            type="button"
                            onClick={() => handleDelete(c)}
                            aria-label={`Delete ${c.name}`}
                            className="p-2 rounded-xl btn-secondary-glass hover:text-rose-500 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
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

      {/* Add / Edit Customer Modal with Map Pin Picker */}
      <GlassModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit ${editing.name}` : 'Add Customer'}
        subtitle="Pin the exact customer site for visit geofence validation"
        maxWidth="max-w-3xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold mb-1">Customer Name *</label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Code (unique per company)</label>
              <input
                type="text"
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
                placeholder="Auto-generated if blank"
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Contact Person</label>
              <input
                type="text"
                value={form.contactPerson}
                onChange={(e) => setForm({ ...form, contactPerson: e.target.value })}
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Phone *</label>
              <input
                type="tel"
                required
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Email</label>
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Assigned Field Rep</label>
              <select
                value={form.assignedTo}
                onChange={(e) => setForm({ ...form, assignedTo: e.target.value })}
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
              >
                <option value="">Unassigned</option>
                {users.map((u) => (
                  <option key={u._id} value={u._id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1">Address *</label>
            <input
              type="text"
              required
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
            />
          </div>

          <MapPinPicker
            lat={form.latitude}
            lng={form.longitude}
            radiusMeters={form.radiusMeters}
            onChange={(lat, lng) => setForm((f) => ({ ...f, latitude: lat, longitude: lng }))}
          />

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Latitude</label>
              <input
                type="number"
                step="any"
                value={form.latitude}
                onChange={(e) => setForm({ ...form, latitude: Number(e.target.value) })}
                className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Longitude</label>
              <input
                type="number"
                step="any"
                value={form.longitude}
                onChange={(e) => setForm({ ...form, longitude: Number(e.target.value) })}
                className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Geofence Radius (m)</label>
              <input
                type="number"
                min={30}
                max={5000}
                value={form.radiusMeters}
                onChange={(e) => setForm({ ...form, radiusMeters: Number(e.target.value) })}
                className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono-tabular"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Tags (comma-separated)</label>
              <input
                type="text"
                value={form.tagsText}
                onChange={(e) => setForm({ ...form, tagsText: e.target.value })}
                placeholder="retail, enterprise, sla"
                className="glass-input w-full rounded-xl px-3.5 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Status</label>
              <select
                value={form.status}
                onChange={(e) =>
                  setForm({ ...form, status: e.target.value as 'active' | 'inactive' })
                }
                className="glass-input w-full rounded-xl px-3.5 py-2 text-sm"
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-900/10 dark:border-white/12">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="btn-secondary-glass rounded-full px-5 py-2 text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="btn-primary-glass rounded-full px-6 py-2 text-xs font-bold cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save Customer'}
            </button>
          </div>
        </form>
      </GlassModal>

      {/* Visit History Modal */}
      <GlassModal
        open={Boolean(historyModal)}
        onClose={() => setHistoryModal(null)}
        title={historyModal ? `${historyModal.customer.name} · Visit History` : 'Visit History'}
        subtitle={
          historyModal
            ? `${historyModal.customer.code} · Geofence ${historyModal.customer.radiusMeters}m · ${historyModal.visits.length} recorded visit(s)`
            : ''
        }
      >
        {historyModal && (
          <div className="space-y-3">
            {historyModal.visits.length === 0 ? (
              <div className="py-10 text-center text-sm text-slate-500">
                No visits logged for this customer yet.
              </div>
            ) : (
              historyModal.visits.map((v) => (
                <div
                  key={v._id}
                  className="rounded-2xl p-4 bg-white/45 dark:bg-white/6 border border-slate-900/8 dark:border-white/12 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-bold text-sm">
                      {v.employeeName} · <span className="capitalize">{v.eventType}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      {v.geofenceFlagged && (
                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-500/15 text-rose-600 dark:text-rose-300 border border-rose-500/35">
                          Outside Geofence ({v.geofenceDistanceMeters}m)
                        </span>
                      )}
                      <span className="text-xs font-mono-tabular text-slate-500">
                        {v.checkinTime.slice(0, 10)}{' '}
                        {formatTimeInTz(v.checkinTime, company?.timezone || 'Asia/Kolkata')}
                      </span>
                    </div>
                  </div>
                  {v.notes && <p className="text-xs text-slate-600 dark:text-slate-300">{v.notes}</p>}
                  {v.photoUrl && (
                    <img
                      src={v.photoUrl}
                      alt={`Visit proof at ${v.customerName}`}
                      className="rounded-xl max-h-40 object-cover border border-white/15"
                    />
                  )}
                </div>
              ))
            )}
          </div>
        )}
      </GlassModal>

      {/* CSV Import Modal with Row-Level Error Report */}
      <GlassModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="Import Customers from CSV"
        subtitle="Columns: name, phone, address, assignedEmployeePhone (optional), latitude, longitude, radiusMeters, tags"
      >
        <form onSubmit={handleImportCsv} className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <label className="text-xs font-semibold">Upload CSV File or Paste Rows</label>
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={handleFileUpload}
              className="text-xs file:mr-2 file:py-1.5 file:px-3 file:rounded-full file:border-0 file:text-xs file:font-semibold file:bg-indigo-500/15 file:text-indigo-600 dark:file:text-indigo-300 cursor-pointer"
            />
          </div>
          <textarea
            rows={7}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            className="glass-input w-full rounded-2xl p-3.5 text-xs font-mono-tabular"
          />

          {importResult && (
            <div className="rounded-2xl p-4 bg-white/45 dark:bg-white/6 border border-slate-900/10 dark:border-white/12 space-y-2.5">
              <div className="flex items-center gap-4 text-xs font-bold">
                <span className="text-emerald-600 dark:text-emerald-400">
                  Imported: {importResult.importedCount}
                </span>
                <span className="text-rose-600 dark:text-rose-400">
                  Row Errors: {importResult.errorCount}
                </span>
              </div>
              {importResult.errors.length > 0 && (
                <div className="max-h-40 overflow-y-auto space-y-1.5">
                  {importResult.errors.map((err, i) => (
                    <div
                      key={i}
                      className="rounded-xl px-3 py-2 bg-rose-500/10 border border-rose-500/25 text-xs"
                    >
                      <span className="font-mono-tabular font-bold text-rose-600 dark:text-rose-300">
                        Row {err.rowNumber}:
                      </span>{' '}
                      {err.error}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setImportOpen(false)}
              className="btn-secondary-glass rounded-full px-5 py-2 text-xs font-semibold cursor-pointer"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={importing}
              className="btn-primary-glass rounded-full px-6 py-2 text-xs font-bold cursor-pointer"
            >
              {importing ? 'Importing...' : 'Run Import'}
            </button>
          </div>
        </form>
      </GlassModal>
    </div>
  );
}

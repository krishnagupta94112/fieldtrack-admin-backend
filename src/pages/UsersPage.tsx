import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Edit3,
  KeyRound,
  Plus,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  UserX,
} from 'lucide-react';
import { ApiError, apiRequest } from '../api/client';
import { AppleSwitch, AvatarCircle, GlassModal } from '../components/GlassUI';
import { UserWizardModal } from '../components/UserWizardModal';
import { useAuth, type SafeUser } from '../context/AuthContext';
import { useFallbackPolling, useRealtimeSubscription } from '../context/RealtimeContext';
import { useToast } from '../context/ToastContext';
import type {
  AttendanceMethod,
  BranchDoc,
  DepartmentDoc,
  FormTemplateDoc,
  LocationDoc,
  TrackingMode,
} from '../../server/types';

function formatUserTypeLabel(userType?: SafeUser['userType']): string {
  if (userType === 'office') return 'Office';
  if (userType === 'vehicle') return 'Vehicle';
  return 'On-field';
}

function formatCreatedDate(iso?: string): string {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

export function UsersPage() {
  const { can, company } = useAuth();
  const { pushToast } = useToast();

  const [users, setUsers] = useState<SafeUser[]>([]);
  const [branches, setBranches] = useState<BranchDoc[]>([]);
  const [departments, setDepartments] = useState<DepartmentDoc[]>([]);
  const [locations, setLocations] = useState<LocationDoc[]>([]);
  const [forms, setForms] = useState<FormTemplateDoc[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [branchFilter, setBranchFilter] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('');
  const [deviceFilter, setDeviceFilter] = useState('');

  // Multi-select for Bulk Config
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // 4-step Add/Edit Wizard Modal
  const [wizardOpen, setWizardOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<SafeUser | null>(null);
  const [saving, setSaving] = useState(false);
  const [wizardServerError, setWizardServerError] = useState<string | null>(null);

  // Bulk Config Modal
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkScope, setBulkScope] = useState<'selected' | 'branch' | 'department'>('selected');
  const [bulkBranchId, setBulkBranchId] = useState('');
  const [bulkDeptId, setBulkDeptId] = useState('');
  const [bulkMethod, setBulkMethod] = useState<AttendanceMethod>('location-restricted');
  const [bulkTrackingEnabled, setBulkTrackingEnabled] = useState(true);
  const [bulkInterval, setBulkInterval] = useState(60);
  const [bulkMode, setBulkMode] = useState<TrackingMode>('interval');

  // Generated PIN result modal
  const [pinModal, setPinModal] = useState<{ userName: string; pin: string } | null>(null);

  const loadData = useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = Boolean(options?.silent);
      if (!silent) setLoading(true);
      try {
        const params = new URLSearchParams({ limit: '100' });
        if (search.trim()) params.set('search', search.trim());
        if (statusFilter) params.set('status', statusFilter);
        if (roleFilter) params.set('role', roleFilter);
        if (branchFilter) params.set('branch', branchFilter);
        if (departmentFilter) params.set('department', departmentFilter);
        if (deviceFilter) params.set('deviceSetupStatus', deviceFilter);

        const [uRes, bRes, dRes, lRes, fRes] = await Promise.all([
          apiRequest<{ data: SafeUser[] }>(`/api/users?${params.toString()}`),
          apiRequest<{ data: BranchDoc[] }>('/api/branches'),
          apiRequest<{ data: DepartmentDoc[] }>('/api/departments'),
          apiRequest<{ data: LocationDoc[] }>('/api/locations').catch(() => ({ data: [] })),
          apiRequest<{ data: FormTemplateDoc[] }>('/api/forms').catch(() => ({ data: [] })),
        ]);
        setUsers(uRes.data);
        setBranches(bRes.data);
        setDepartments(dRes.data);
        setLocations(lRes.data);
        setForms(fRes.data);
      } catch (err) {
        if (!silent) {
          pushToast(err instanceof ApiError ? err.message : 'Failed to load users', 'error');
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [search, statusFilter, roleFilter, branchFilter, departmentFilter, deviceFilter, pushToast]
  );

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useRealtimeSubscription(
    ['user', 'branch', 'saved_location'],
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

  const openCreateWizard = () => {
    setEditingUser(null);
    setWizardServerError(null);
    setWizardOpen(true);
  };

  const openEditWizard = (u: SafeUser) => {
    setEditingUser(u);
    setWizardServerError(null);
    setWizardOpen(true);
  };

  const handleWizardSubmit = async (payload: Record<string, unknown>) => {
    setSaving(true);
    setWizardServerError(null);
    try {
      if (!editingUser) {
        const created = await apiRequest<{ user: SafeUser; generatedDevicePin: string }>(
          '/api/users',
          {
            method: 'POST',
            body: JSON.stringify(payload),
          }
        );
        pushToast(`Created ${created.user.name}`, 'success');
        setWizardOpen(false);
        setPinModal({ userName: created.user.name, pin: created.generatedDevicePin });
      } else {
        const updated = await apiRequest<SafeUser>(`/api/users/${editingUser._id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        pushToast(`Updated ${updated?.name || editingUser.name}`, 'success');
        setWizardOpen(false);
      }
      await loadData();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not save user';
      setWizardServerError(msg);
      pushToast(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleResetPin = async (u: SafeUser) => {
    try {
      const res = await apiRequest<{ pin: string }>(`/api/users/${u._id}/device-pin`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setPinModal({ userName: u.name, pin: res.pin });
      pushToast(`Generated new device PIN for ${u.name}`, 'success');
      await loadData();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Failed to reset PIN', 'error');
    }
  };

  const handleApproveDevice = async (u: SafeUser) => {
    try {
      await apiRequest(`/api/users/${u._id}/approve-device`, { method: 'POST' });
      pushToast(`Approved new device for ${u.name}`, 'success');
      await loadData();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Failed to approve device', 'error');
    }
  };

  const handleDeactivate = async (u: SafeUser) => {
    try {
      await apiRequest(`/api/users/${u._id}`, { method: 'DELETE' });
      pushToast(`Deactivated ${u.name} (history preserved)`, 'info');
      await loadData();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Failed to deactivate user', 'error');
    }
  };

  const handleBulkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const body: Record<string, unknown> = {
        config: {
          attendanceMethod: bulkMethod,
          trackingEnabled: bulkTrackingEnabled,
          trackingIntervalSeconds: Number(bulkInterval) || 60,
          trackingMode: bulkMode,
        },
      };
      if (bulkScope === 'selected') {
        body.userIds = selectedIds;
      } else if (bulkScope === 'branch') {
        body.filter = { branchId: bulkBranchId };
      } else {
        body.filter = { departmentId: bulkDeptId };
      }
      const res = await apiRequest<{ updatedCount: number }>('/api/users/bulk-config', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      pushToast(`Applied configuration to ${res.updatedCount} user(s)`, 'success');
      setBulkOpen(false);
      setSelectedIds([]);
      await loadData();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Bulk update failed', 'error');
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const managerOptions = users.filter((u) => u.role !== 'employee');
  const canEditUsers = can('users', 'edit');
  const canCreateUsers = can('users', 'create');
  const canDeleteUsers = can('users', 'delete');
  const totalColCount = canEditUsers ? 11 : 10;

  return (
    <div className="space-y-5 max-w-[1440px] mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white">
            Users
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300/80 mt-1">
            Manage field staff, per-employee attendance &amp; GPS tracking rules, and device bindings
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {canEditUsers && (
            <button
              type="button"
              onClick={() => {
                setBulkScope(selectedIds.length > 0 ? 'selected' : 'branch');
                setBulkBranchId(branches[0]?._id ?? '');
                setBulkDeptId(departments[0]?._id ?? '');
                setBulkOpen(true);
              }}
              className="btn-secondary-glass rounded-full px-4 py-2.5 text-sm font-semibold flex items-center gap-2 min-h-[44px] cursor-pointer whitespace-nowrap"
            >
              <SlidersHorizontal className="w-4 h-4" />
              <span>
                Bulk Config{selectedIds.length > 0 ? ` (${selectedIds.length})` : ''}
              </span>
            </button>
          )}
          {canCreateUsers && (
            <button
              type="button"
              data-testid="add-user-btn"
              onClick={openCreateWizard}
              className="btn-primary-glass rounded-full px-5 py-2.5 text-sm font-bold flex items-center gap-2 min-h-[44px] cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>Add User</span>
            </button>
          )}
        </div>
      </div>

      {/* Filter Bar */}
      <div className="glass-panel rounded-[22px] p-3.5 flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, mobile, email, or Employee ID..."
            aria-label="Search users"
            className="glass-input w-full rounded-full pl-10 pr-4 py-2 text-sm min-h-[40px]"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Filter by status"
          className="glass-input rounded-full px-3.5 py-2 text-xs font-semibold min-h-[40px]"
        >
          <option value="">All Status</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
          <option value="suspended">Suspended</option>
        </select>

        <select
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value)}
          aria-label="Filter by role"
          className="glass-input rounded-full px-3.5 py-2 text-xs font-semibold min-h-[40px]"
        >
          <option value="">All Roles</option>
          <option value="super_admin">Super Admin</option>
          <option value="admin">Admin</option>
          <option value="manager">Manager</option>
          <option value="employee">User</option>
        </select>

        <select
          value={branchFilter}
          onChange={(e) => setBranchFilter(e.target.value)}
          aria-label="Filter by branch"
          className="glass-input rounded-full px-3.5 py-2 text-xs font-semibold min-h-[40px]"
        >
          <option value="">All Branches</option>
          {branches.map((b) => (
            <option key={b._id} value={b._id}>
              {b.name}
            </option>
          ))}
        </select>

        <select
          value={departmentFilter}
          onChange={(e) => setDepartmentFilter(e.target.value)}
          aria-label="Filter by department"
          className="glass-input rounded-full px-3.5 py-2 text-xs font-semibold min-h-[40px]"
        >
          <option value="">All Departments</option>
          {departments.map((d) => (
            <option key={d._id} value={d._id}>
              {d.name}
            </option>
          ))}
        </select>

        <select
          value={deviceFilter}
          onChange={(e) => setDeviceFilter(e.target.value)}
          aria-label="Filter by device status"
          className="glass-input rounded-full px-3.5 py-2 text-xs font-semibold min-h-[40px]"
        >
          <option value="">All Devices</option>
          <option value="active">Device Active</option>
          <option value="pending">Device Pending</option>
          <option value="reset-requested">Reset Requested</option>
        </select>
      </div>

      {/* Users Glass Table */}
      <div className="glass-panel rounded-[26px] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse" data-testid="users-table">
            <thead>
              <tr className="border-b border-slate-900/10 dark:border-white/12 text-[10.5px] font-semibold text-slate-600 dark:text-slate-300">
                {canEditUsers && (
                  <th className="py-3 pl-2.5 pr-1 w-7">
                    <span className="sr-only">Select</span>
                  </th>
                )}
                <th className="py-3 px-1.5 whitespace-nowrap">Name</th>
                <th className="py-3 px-1.5 whitespace-nowrap">User Type</th>
                <th className="py-3 px-1.5 whitespace-nowrap">Phone</th>
                <th className="py-3 px-1.5 leading-tight max-w-[92px]">Reporting Manager</th>
                <th className="py-3 px-1.5 whitespace-nowrap">Device</th>
                <th className="py-3 px-1.5 whitespace-nowrap">Location</th>
                <th className="py-3 px-1.5 whitespace-nowrap">Department</th>
                <th className="py-3 px-1.5 whitespace-nowrap">Status</th>
                <th className="py-3 px-1.5 whitespace-nowrap">Created On</th>
                <th className="py-3 pl-1.5 pr-2.5 text-right whitespace-nowrap">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-900/6 dark:divide-white/8 text-[11px]">
              {loading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={totalColCount} className="p-4">
                      <div className="h-12 rounded-xl glass-skeleton" />
                    </td>
                  </tr>
                ))
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={totalColCount} className="py-14 text-center text-slate-500 dark:text-slate-400">
                    No users match the current filter criteria.
                  </td>
                </tr>
              ) : (
                users.map((u) => {
                  const isSelected = selectedIds.includes(u._id);
                  const deviceBadge =
                    u.deviceSetupStatus === 'active'
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                      : u.deviceSetupStatus === 'reset-requested'
                        ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/35'
                        : 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30';

                  const statusBadge =
                    u.status === 'active'
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                      : 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-400/30';

                  const typeBadge =
                    u.userType === 'office'
                      ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30'
                      : u.userType === 'vehicle'
                        ? 'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/30'
                        : 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30';

                  return (
                    <tr
                      key={u._id}
                      data-testid={`user-row-${u.employeeCode || u._id}`}
                      className="hover:bg-white/40 dark:hover:bg-white/6 transition-colors"
                    >
                      {canEditUsers && (
                        <td className="py-2.5 pl-2.5 pr-1">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelect(u._id)}
                            aria-label={`Select ${u.name}`}
                            className="w-3.5 h-3.5 accent-indigo-500 rounded cursor-pointer"
                          />
                        </td>
                      )}
                      <td className="py-2.5 px-1.5">
                        <div className="flex items-center gap-1.5">
                          <AvatarCircle name={u.name} size="sm" />
                          <div className="min-w-0">
                            <div
                              className="font-bold text-xs text-slate-900 dark:text-white truncate max-w-[114px]"
                              title={u.name}
                            >
                              {u.name}
                            </div>
                            <div
                              className="text-[10px] text-slate-500 dark:text-slate-400 truncate max-w-[114px]"
                              title={`${u.employeeCode}${u.email ? ` · ${u.email}` : ''}`}
                            >
                              <span className="font-mono-tabular">{u.employeeCode}</span>
                              {u.email ? ` · ${u.email}` : ''}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 px-1.5 whitespace-nowrap">
                        <span
                          className={`inline-flex px-1.5 py-0.5 rounded-full text-[10px] font-semibold border ${typeBadge}`}
                        >
                          {formatUserTypeLabel(u.userType)}
                        </span>
                      </td>
                      <td className="py-2.5 px-1.5 whitespace-nowrap font-mono-tabular text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                        {u.phone}
                      </td>
                      <td className="py-2.5 px-1.5 text-[11px] text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        <span className="block truncate max-w-[90px]" title={u.reportingToName || 'Top-level'}>
                          {u.reportingToName || 'Top-level'}
                        </span>
                      </td>
                      <td className="py-2.5 px-1.5 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold border whitespace-nowrap ${deviceBadge}`}
                        >
                          <Smartphone className="w-2.5 h-2.5 shrink-0" />
                          {u.deviceSetupStatus === 'reset-requested'
                            ? 'Reset Req'
                            : u.deviceSetupStatus}
                        </span>
                        {u.pendingDeviceId && (
                          <div
                            className="text-[9.5px] font-mono-tabular text-rose-500 dark:text-rose-300 mt-0.5 truncate max-w-[82px]"
                            title={`New device: ${u.pendingDeviceId}`}
                          >
                            {u.pendingDeviceId}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-1.5 text-[11px] font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        <span
                          className="block truncate max-w-[98px]"
                          title={u.workLocationName || u.branchName || '—'}
                        >
                          {u.workLocationName || u.branchName || '—'}
                        </span>
                      </td>
                      <td className="py-2.5 px-1.5 text-[11px] text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        <span className="block truncate max-w-[84px]" title={u.departmentName || '—'}>
                          {u.departmentName || '—'}
                        </span>
                      </td>
                      <td className="py-2.5 px-1.5 whitespace-nowrap">
                        <span
                          className={`inline-flex px-1.5 py-0.5 rounded-full text-[10px] font-semibold border capitalize ${statusBadge}`}
                        >
                          {u.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-1.5 whitespace-nowrap text-[10.5px] font-mono-tabular text-slate-600 dark:text-slate-400">
                        {formatCreatedDate(u.createdAt)}
                      </td>
                      <td className="py-2.5 pl-1.5 pr-2.5 whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1">
                          {canEditUsers && u.deviceSetupStatus === 'reset-requested' && (
                            <button
                              type="button"
                              onClick={() => handleApproveDevice(u)}
                              aria-label={`Approve device for ${u.name}`}
                              title="Approve pending device change"
                              className="p-1.5 rounded-lg bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35 min-w-[28px] min-h-[28px] flex items-center justify-center cursor-pointer"
                            >
                              <ShieldCheck className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canEditUsers && (
                            <button
                              type="button"
                              onClick={() => handleResetPin(u)}
                              aria-label={`Reset device PIN for ${u.name}`}
                              title="Generate / Reset Device PIN"
                              className="p-1.5 rounded-lg btn-secondary-glass min-w-[28px] min-h-[28px] flex items-center justify-center cursor-pointer"
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canEditUsers && (
                            <button
                              type="button"
                              onClick={() => openEditWizard(u)}
                              aria-label={`Edit ${u.name}`}
                              title="Edit user"
                              className="p-1.5 rounded-lg btn-secondary-glass min-w-[28px] min-h-[28px] flex items-center justify-center cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canDeleteUsers && u.status === 'active' && u.role !== 'super_admin' && (
                            <button
                              type="button"
                              onClick={() => handleDeactivate(u)}
                              aria-label={`Deactivate ${u.name}`}
                              title="Deactivate user (keeps history)"
                              className="p-1.5 rounded-lg btn-secondary-glass hover:text-rose-500 min-w-[28px] min-h-[28px] flex items-center justify-center cursor-pointer"
                            >
                              <UserX className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 4-Step Add / Edit User Wizard Modal */}
      <UserWizardModal
        open={wizardOpen}
        editingUser={editingUser}
        branches={branches}
        locations={locations}
        departments={departments}
        managers={managerOptions}
        forms={forms}
        companyTimezone={company?.timezone || 'Asia/Kolkata'}
        saving={saving}
        serverError={wizardServerError}
        onClose={() => setWizardOpen(false)}
        onSubmit={handleWizardSubmit}
      />

      {/* Bulk Config Modal */}
      <GlassModal
        open={bulkOpen}
        onClose={() => setBulkOpen(false)}
        title="Bulk Attendance & GPS Configuration"
        subtitle="Apply standard field configuration across multiple employees at once"
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleBulkSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold mb-1.5">Target Scope</label>
            <div className="grid grid-cols-3 gap-2">
              {[
                { id: 'selected' as const, label: `Selected (${selectedIds.length})` },
                { id: 'branch' as const, label: 'By Branch' },
                { id: 'department' as const, label: 'By Dept' },
              ].map((sc) => (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => setBulkScope(sc.id)}
                  className={`rounded-xl py-2 text-xs font-bold cursor-pointer ${
                    bulkScope === sc.id ? 'nav-pill-active' : 'btn-secondary-glass'
                  }`}
                >
                  {sc.label}
                </button>
              ))}
            </div>
          </div>

          {bulkScope === 'branch' && (
            <div>
              <label className="block text-xs font-semibold mb-1.5">Select Branch</label>
              <select
                value={bulkBranchId}
                onChange={(e) => setBulkBranchId(e.target.value)}
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
              >
                {branches.map((b) => (
                  <option key={b._id} value={b._id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {bulkScope === 'department' && (
            <div>
              <label className="block text-xs font-semibold mb-1.5">Select Department</label>
              <select
                value={bulkDeptId}
                onChange={(e) => setBulkDeptId(e.target.value)}
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
              >
                {departments.map((d) => (
                  <option key={d._id} value={d._id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold mb-1.5">Attendance Method</label>
            <select
              value={bulkMethod}
              onChange={(e) => setBulkMethod(e.target.value as AttendanceMethod)}
              className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
            >
              <option value="location-restricted">Location Restricted</option>
              <option value="non-restricted">Non-Restricted</option>
              <option value="face">Face</option>
              <option value="qr">QR</option>
            </select>
          </div>

          <div className="flex items-center justify-between rounded-2xl p-3.5 bg-white/40 dark:bg-white/6 border border-slate-900/10 dark:border-white/12">
            <span className="text-xs font-bold">Enable GPS Route Tracking</span>
            <AppleSwitch
              checked={bulkTrackingEnabled}
              onChange={setBulkTrackingEnabled}
              label="Bulk enable GPS tracking"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1.5">Tracking Mode</label>
              <select
                value={bulkMode}
                onChange={(e) => setBulkMode(e.target.value as TrackingMode)}
                className="glass-input w-full rounded-xl px-3 py-2 text-sm"
              >
                <option value="interval">Interval</option>
                <option value="continuous">Continuous</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">Ping Interval (sec)</label>
              <input
                type="number"
                min={15}
                max={1800}
                value={bulkInterval}
                onChange={(e) => setBulkInterval(Number(e.target.value))}
                className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono-tabular"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-900/10 dark:border-white/12">
            <button
              type="button"
              onClick={() => setBulkOpen(false)}
              className="btn-secondary-glass rounded-full px-5 py-2 text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn-primary-glass rounded-full px-6 py-2 text-xs font-bold cursor-pointer"
            >
              Apply Bulk Config
            </button>
          </div>
        </form>
      </GlassModal>

      {/* Generated Device PIN Modal */}
      <GlassModal
        open={Boolean(pinModal)}
        onClose={() => setPinModal(null)}
        title="One-Time Device Binding PIN"
        maxWidth="max-w-md"
      >
        {pinModal && (
          <div className="text-center space-y-4 py-2">
            <div className="w-12 h-12 rounded-full bg-emerald-500/15 border border-emerald-400/35 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-6 h-6 text-emerald-500" />
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Share this one-time PIN with{' '}
              <span className="font-bold text-slate-900 dark:text-white">{pinModal.userName}</span>{' '}
              to bind their FieldTrack mobile device.
            </p>
            <div className="text-4xl font-extrabold font-mono-tabular tracking-[0.28em] py-4 rounded-2xl bg-indigo-500/15 border border-indigo-400/35 text-indigo-700 dark:text-indigo-200">
              {pinModal.pin}
            </div>
            <button
              type="button"
              onClick={() => setPinModal(null)}
              className="btn-primary-glass rounded-full px-8 py-2.5 text-sm font-bold cursor-pointer"
            >
              Done
            </button>
          </div>
        )}
      </GlassModal>
    </div>
  );
}

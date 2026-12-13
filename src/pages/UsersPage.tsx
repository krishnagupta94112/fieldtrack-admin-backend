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
import { useAuth, type SafeUser } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type { AttendanceMethod, BranchDoc, DepartmentDoc, Role, TrackingMode } from '../../server/types';

interface UserFormState {
  name: string;
  email: string;
  phone: string;
  password: string;
  role: Role;
  reportingTo: string;
  branchId: string;
  departmentId: string;
  employeeCode: string;
  jobTitle: string;
  joiningDate: string;
  employmentType: 'full-time' | 'part-time' | 'contract' | 'field-agent';
  status: 'active' | 'inactive' | 'suspended';
  attendanceMethod: AttendanceMethod;
  attendanceLat: string;
  attendanceLng: string;
  attendanceRadius: number;
  workStartTime: string;
  workEndTime: string;
  trackingEnabled: boolean;
  trackingStartTime: string;
  trackingEndTime: string;
  trackingMode: TrackingMode;
  trackingIntervalSeconds: number;
  offlineTrackingAllowed: boolean;
}

const EMPTY_FORM: UserFormState = {
  name: '',
  email: '',
  phone: '',
  password: '',
  role: 'employee',
  reportingTo: '',
  branchId: '',
  departmentId: '',
  employeeCode: '',
  jobTitle: '',
  joiningDate: new Date().toISOString().slice(0, 10),
  employmentType: 'field-agent',
  status: 'active',
  attendanceMethod: 'location-restricted',
  attendanceLat: '12.9716',
  attendanceLng: '77.5946',
  attendanceRadius: 300,
  workStartTime: '09:00',
  workEndTime: '18:00',
  trackingEnabled: true,
  trackingStartTime: '09:00',
  trackingEndTime: '18:30',
  trackingMode: 'interval',
  trackingIntervalSeconds: 60,
  offlineTrackingAllowed: true,
};

export function UsersPage() {
  const { can } = useAuth();
  const { pushToast } = useToast();

  const [users, setUsers] = useState<SafeUser[]>([]);
  const [branches, setBranches] = useState<BranchDoc[]>([]);
  const [departments, setDepartments] = useState<DepartmentDoc[]>([]);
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

  // 3-step Add/Edit Wizard Modal
  const [wizardOpen, setWizardOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<SafeUser | null>(null);
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3>(1);
  const [form, setForm] = useState<UserFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  // Bulk Config Modal
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkScope, setBulkScope] = useState<'selected' | 'branch' | 'department'>('selected');
  const [bulkBranchId, setBulkBranchId] = useState('');
  const [bulkDeptId, setBulkDeptId] = useState('');
  const [bulkMethod, setBulkMethod] = useState<AttendanceMethod>('location-restricted');
  const [bulkTrackingEnabled, setBulkTrackingEnabled] = useState(true);
  const [bulkInterval, setBulkInterval] = useState(60);
  const [bulkMode, setBulkMode] = useState<TrackingMode>('interval');
  const [bulkRadius, setBulkRadius] = useState(300);

  // Generated PIN result modal
  const [pinModal, setPinModal] = useState<{ userName: string; pin: string } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ limit: '100' });
      if (search.trim()) params.set('search', search.trim());
      if (statusFilter) params.set('status', statusFilter);
      if (roleFilter) params.set('role', roleFilter);
      if (branchFilter) params.set('branch', branchFilter);
      if (departmentFilter) params.set('department', departmentFilter);
      if (deviceFilter) params.set('deviceSetupStatus', deviceFilter);

      const [uRes, bRes, dRes] = await Promise.all([
        apiRequest<{ data: SafeUser[] }>(`/api/users?${params.toString()}`),
        apiRequest<{ data: BranchDoc[] }>('/api/branches'),
        apiRequest<{ data: DepartmentDoc[] }>('/api/departments'),
      ]);
      setUsers(uRes.data);
      setBranches(bRes.data);
      setDepartments(dRes.data);
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Failed to load users', 'error');
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter, roleFilter, branchFilter, departmentFilter, deviceFilter, pushToast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const openCreateWizard = () => {
    setEditingUser(null);
    const defaultBranch = branches[0];
    setForm({
      ...EMPTY_FORM,
      branchId: defaultBranch?._id ?? '',
      departmentId: departments[0]?._id ?? '',
      attendanceLat: defaultBranch ? String(defaultBranch.latitude) : '12.9716',
      attendanceLng: defaultBranch ? String(defaultBranch.longitude) : '77.5946',
      attendanceRadius: defaultBranch?.radiusMeters ?? 300,
    });
    setWizardStep(1);
    setWizardOpen(true);
  };

  const openEditWizard = (u: SafeUser) => {
    setEditingUser(u);
    setForm({
      name: u.name,
      email: u.email,
      phone: u.phone,
      password: '',
      role: u.role,
      reportingTo: u.reportingTo ?? '',
      branchId: u.branchId ?? '',
      departmentId: u.departmentId ?? '',
      employeeCode: u.employeeCode,
      jobTitle: u.jobTitle,
      joiningDate: u.joiningDate || new Date().toISOString().slice(0, 10),
      employmentType: u.employmentType,
      status: u.status,
      attendanceMethod: u.config.attendanceMethod,
      attendanceLat: u.config.attendanceLocation ? String(u.config.attendanceLocation.lat) : '',
      attendanceLng: u.config.attendanceLocation ? String(u.config.attendanceLocation.lng) : '',
      attendanceRadius: u.config.attendanceLocation?.radiusMeters ?? 300,
      workStartTime: u.config.workStartTime,
      workEndTime: u.config.workEndTime,
      trackingEnabled: u.config.trackingEnabled,
      trackingStartTime: u.config.trackingStartTime,
      trackingEndTime: u.config.trackingEndTime,
      trackingMode: u.config.trackingMode,
      trackingIntervalSeconds: u.config.trackingIntervalSeconds,
      offlineTrackingAllowed: u.config.offlineTrackingAllowed,
    });
    setWizardStep(1);
    setWizardOpen(true);
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const latNum = Number(form.attendanceLat);
      const lngNum = Number(form.attendanceLng);
      const attendanceLocation =
        form.attendanceLat && form.attendanceLng && !Number.isNaN(latNum) && !Number.isNaN(lngNum)
          ? { lat: latNum, lng: lngNum, radiusMeters: Number(form.attendanceRadius) || 300 }
          : null;

      const payload: Record<string, unknown> = {
        name: form.name.trim(),
        email: form.email.trim(),
        phone: form.phone.trim(),
        role: form.role,
        reportingTo: form.reportingTo || null,
        branchId: form.branchId || null,
        departmentId: form.departmentId || null,
        employeeCode: form.employeeCode.trim(),
        jobTitle: form.jobTitle.trim(),
        joiningDate: form.joiningDate,
        employmentType: form.employmentType,
        status: form.status,
        config: {
          attendanceMethod: form.attendanceMethod,
          attendanceLocation,
          workStartTime: form.workStartTime,
          workEndTime: form.workEndTime,
          trackingEnabled: form.trackingEnabled,
          trackingStartTime: form.trackingStartTime,
          trackingEndTime: form.trackingEndTime,
          trackingMode: form.trackingMode,
          trackingIntervalSeconds: Number(form.trackingIntervalSeconds) || 60,
          offlineTrackingAllowed: form.offlineTrackingAllowed,
        },
      };

      if (!editingUser) {
        payload.password = form.password;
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
        if (form.password.trim()) {
          payload.password = form.password.trim();
        }
        await apiRequest(`/api/users/${editingUser._id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        pushToast(`Updated ${form.name}`, 'success');
        setWizardOpen(false);
      }
      await loadData();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Could not save user', 'error');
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

  return (
    <div className="space-y-5 max-w-[1400px] mx-auto">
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
            placeholder="Search name, email, or code..."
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
          <option value="employee">Employee</option>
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
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-900/10 dark:border-white/12 text-xs font-semibold text-slate-600 dark:text-slate-300">
                {canEditUsers && (
                  <th className="py-3.5 pl-5 pr-2 w-10">
                    <span className="sr-only">Select</span>
                  </th>
                )}
                <th className="py-3.5 px-4">Employee</th>
                <th className="py-3.5 px-3">Role &amp; Manager</th>
                <th className="py-3.5 px-3">Branch / Dept</th>
                <th className="py-3.5 px-3">Attendance &amp; GPS</th>
                <th className="py-3.5 px-3">Device</th>
                <th className="py-3.5 px-3">Status</th>
                <th className="py-3.5 pl-3 pr-5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-900/6 dark:divide-white/8 text-sm">
              {loading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={8} className="p-4">
                      <div className="h-12 rounded-xl glass-skeleton" />
                    </td>
                  </tr>
                ))
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-14 text-center text-slate-500 dark:text-slate-400">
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

                  return (
                    <tr
                      key={u._id}
                      className="hover:bg-white/40 dark:hover:bg-white/6 transition-colors"
                    >
                      {canEditUsers && (
                        <td className="py-3.5 pl-5 pr-2">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelect(u._id)}
                            aria-label={`Select ${u.name}`}
                            className="w-4 h-4 accent-indigo-500 rounded cursor-pointer"
                          />
                        </td>
                      )}
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-3">
                          <AvatarCircle name={u.name} size="sm" />
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 dark:text-white truncate">
                              {u.name}
                            </div>
                            <div className="text-xs text-slate-600 dark:text-slate-400 truncate">
                              {u.email} · <span className="font-mono-tabular">{u.employeeCode}</span>
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-3">
                        <div className="font-semibold text-slate-900 dark:text-slate-100 capitalize">
                          {u.jobTitle || u.role.replace('_', ' ')}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {u.reportingToName ? `Reports to ${u.reportingToName}` : 'Top-level'}
                        </div>
                      </td>
                      <td className="py-3.5 px-3">
                        <div className="text-slate-800 dark:text-slate-200 font-medium">
                          {u.branchName || '—'}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {u.departmentName || '—'}
                        </div>
                      </td>
                      <td className="py-3.5 px-3">
                        <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                          {u.config.attendanceMethod}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                          {u.config.trackingEnabled
                            ? `GPS ${u.config.trackingIntervalSeconds}s`
                            : 'Tracking off'}
                        </div>
                      </td>
                      <td className="py-3.5 px-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold border whitespace-nowrap ${deviceBadge}`}
                        >
                          <Smartphone className="w-3 h-3 shrink-0" />
                          {u.deviceSetupStatus === 'reset-requested'
                            ? 'Reset Req'
                            : u.deviceSetupStatus}
                        </span>
                        {u.pendingDeviceId && (
                          <div className="text-[11px] font-mono-tabular text-rose-500 dark:text-rose-300 mt-1">
                            New: {u.pendingDeviceId}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-3">
                        <span
                          className={`inline-flex px-2.5 py-1 rounded-full text-xs font-semibold border capitalize ${statusBadge}`}
                        >
                          {u.status}
                        </span>
                      </td>
                      <td className="py-3.5 pl-3 pr-5">
                        <div className="flex items-center justify-end gap-1.5">
                          {canEditUsers && u.deviceSetupStatus === 'reset-requested' && (
                            <button
                              type="button"
                              onClick={() => handleApproveDevice(u)}
                              aria-label={`Approve device for ${u.name}`}
                              title="Approve pending device change"
                              className="px-2.5 py-1.5 rounded-xl bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35 text-xs font-bold flex items-center gap-1 cursor-pointer min-h-[34px]"
                            >
                              <ShieldCheck className="w-3.5 h-3.5" />
                              <span>Approve</span>
                            </button>
                          )}
                          {canEditUsers && (
                            <button
                              type="button"
                              onClick={() => handleResetPin(u)}
                              aria-label={`Reset device PIN for ${u.name}`}
                              title="Generate / Reset Device PIN"
                              className="p-2 rounded-xl btn-secondary-glass min-w-[36px] min-h-[36px] flex items-center justify-center cursor-pointer"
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
                              className="p-2 rounded-xl btn-secondary-glass min-w-[36px] min-h-[36px] flex items-center justify-center cursor-pointer"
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
                              className="p-2 rounded-xl btn-secondary-glass hover:text-rose-500 min-w-[36px] min-h-[36px] flex items-center justify-center cursor-pointer"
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

      {/* 3-Step Add / Edit User Modal */}
      <GlassModal
        open={wizardOpen}
        onClose={() => setWizardOpen(false)}
        title={editingUser ? `Edit ${editingUser.name}` : 'Add New User'}
        subtitle="Complete all 3 configuration steps"
      >
        {/* Stepper */}
        <div className="grid grid-cols-3 gap-2 mb-6">
          {[
            { num: 1 as const, label: '1. Info' },
            { num: 2 as const, label: '2. Attendance & Tracking' },
            { num: 3 as const, label: '3. Others' },
          ].map((s) => (
            <button
              key={s.num}
              type="button"
              onClick={() => setWizardStep(s.num)}
              className={`rounded-2xl py-2.5 px-3 text-xs font-bold transition-all cursor-pointer min-h-[40px] ${
                wizardStep === s.num
                  ? 'nav-pill-active'
                  : 'btn-secondary-glass text-slate-700 dark:text-slate-300'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>

        <form onSubmit={handleSaveUser} className="space-y-4">
          {wizardStep === 1 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold mb-1.5">Full Name *</label>
                <input
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                  placeholder="Ravi Kumar"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5">Work Email *</label>
                <input
                  type="email"
                  required
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                  placeholder="ravi@company.com"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5">Phone *</label>
                <input
                  type="tel"
                  required
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                  placeholder="+919800001122"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5">
                  {editingUser ? 'New Password (optional)' : 'Initial Password *'}
                </label>
                <input
                  type="password"
                  required={!editingUser}
                  minLength={6}
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                  placeholder="Min 6 characters"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5">Role</label>
                <select
                  value={form.role}
                  onChange={(e) => setForm({ ...form, role: e.target.value as Role })}
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                >
                  <option value="employee">Employee (Field Staff)</option>
                  <option value="manager">Manager</option>
                  <option value="admin">Admin</option>
                  <option value="super_admin">Super Admin</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5">Reporting Manager</label>
                <select
                  value={form.reportingTo}
                  onChange={(e) => setForm({ ...form, reportingTo: e.target.value })}
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                >
                  <option value="">None (Top level)</option>
                  {managerOptions
                    .filter((m) => m._id !== editingUser?._id)
                    .map((m) => (
                      <option key={m._id} value={m._id}>
                        {m.name} ({m.role.replace('_', ' ')})
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5">Branch</label>
                <select
                  value={form.branchId}
                  onChange={(e) => {
                    const bId = e.target.value;
                    const br = branches.find((b) => b._id === bId);
                    setForm({
                      ...form,
                      branchId: bId,
                      attendanceLat: br ? String(br.latitude) : form.attendanceLat,
                      attendanceLng: br ? String(br.longitude) : form.attendanceLng,
                      attendanceRadius: br?.radiusMeters ?? form.attendanceRadius,
                    });
                  }}
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                >
                  <option value="">Unassigned</option>
                  {branches.map((b) => (
                    <option key={b._id} value={b._id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5">Department</label>
                <select
                  value={form.departmentId}
                  onChange={(e) => setForm({ ...form, departmentId: e.target.value })}
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                >
                  <option value="">Unassigned</option>
                  {departments.map((d) => (
                    <option key={d._id} value={d._id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {wizardStep === 2 && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold mb-1.5">Attendance Method</label>
                  <select
                    value={form.attendanceMethod}
                    onChange={(e) =>
                      setForm({ ...form, attendanceMethod: e.target.value as AttendanceMethod })
                    }
                    className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                  >
                    <option value="location-restricted">Location Restricted (Geofence)</option>
                    <option value="non-restricted">Non-Restricted (Anywhere)</option>
                    <option value="face">Face Recognition (Stored for Phase 2)</option>
                    <option value="qr">QR Code (Stored for Phase 2)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1.5">Geofence Radius (m)</label>
                  <input
                    type="number"
                    min={20}
                    max={50000}
                    value={form.attendanceRadius}
                    onChange={(e) =>
                      setForm({ ...form, attendanceRadius: Number(e.target.value) })
                    }
                    className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1.5">Attendance Lat</label>
                  <input
                    type="text"
                    value={form.attendanceLat}
                    onChange={(e) => setForm({ ...form, attendanceLat: e.target.value })}
                    className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1.5">Attendance Lng</label>
                  <input
                    type="text"
                    value={form.attendanceLng}
                    onChange={(e) => setForm({ ...form, attendanceLng: e.target.value })}
                    className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1.5">Work Start Time</label>
                  <input
                    type="time"
                    value={form.workStartTime}
                    onChange={(e) => setForm({ ...form, workStartTime: e.target.value })}
                    className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1.5">Work End Time</label>
                  <input
                    type="time"
                    value={form.workEndTime}
                    onChange={(e) => setForm({ ...form, workEndTime: e.target.value })}
                    className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-tabular"
                  />
                </div>
              </div>

              <div className="rounded-2xl p-4 bg-white/40 dark:bg-white/6 border border-slate-900/10 dark:border-white/12 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-sm font-bold">GPS Route Tracking</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      Collect GPS batches during active shift hours
                    </div>
                  </div>
                  <AppleSwitch
                    checked={form.trackingEnabled}
                    onChange={(val) => setForm({ ...form, trackingEnabled: val })}
                    label="Enable GPS route tracking"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                  <div>
                    <label className="block text-xs font-semibold mb-1">Tracking Mode</label>
                    <select
                      value={form.trackingMode}
                      onChange={(e) =>
                        setForm({ ...form, trackingMode: e.target.value as TrackingMode })
                      }
                      className="glass-input w-full rounded-xl px-3 py-2 text-sm"
                    >
                      <option value="interval">Interval</option>
                      <option value="continuous">Continuous</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Ping Interval (sec)</label>
                    <input
                      type="number"
                      min={15}
                      max={1800}
                      value={form.trackingIntervalSeconds}
                      onChange={(e) =>
                        setForm({ ...form, trackingIntervalSeconds: Number(e.target.value) })
                      }
                      className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono-tabular"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2">
                  <span className="text-xs font-semibold">Allow Offline GPS Batch Sync</span>
                  <AppleSwitch
                    checked={form.offlineTrackingAllowed}
                    onChange={(val) => setForm({ ...form, offlineTrackingAllowed: val })}
                    label="Allow offline tracking sync"
                  />
                </div>
              </div>
            </div>
          )}

          {wizardStep === 3 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold mb-1.5">Employee Code</label>
                <input
                  type="text"
                  value={form.employeeCode}
                  onChange={(e) => setForm({ ...form, employeeCode: e.target.value })}
                  placeholder="Auto-generated if blank"
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5">Job Title</label>
                <input
                  type="text"
                  value={form.jobTitle}
                  onChange={(e) => setForm({ ...form, jobTitle: e.target.value })}
                  placeholder="Field Technician"
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5">Joining Date</label>
                <input
                  type="date"
                  value={form.joiningDate}
                  onChange={(e) => setForm({ ...form, joiningDate: e.target.value })}
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5">Employment Type</label>
                <select
                  value={form.employmentType}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      employmentType: e.target.value as UserFormState['employmentType'],
                    })
                  }
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                >
                  <option value="field-agent">Field Agent</option>
                  <option value="full-time">Full-Time</option>
                  <option value="part-time">Part-Time</option>
                  <option value="contract">Contract</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5">Account Status</label>
                <select
                  value={form.status}
                  onChange={(e) =>
                    setForm({ ...form, status: e.target.value as UserFormState['status'] })
                  }
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                  <option value="suspended">Suspended</option>
                </select>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between pt-4 border-t border-slate-900/10 dark:border-white/12">
            <div>
              {wizardStep > 1 && (
                <button
                  type="button"
                  onClick={() => setWizardStep((s) => (s - 1) as 1 | 2 | 3)}
                  className="btn-secondary-glass rounded-full px-5 py-2.5 text-sm font-semibold cursor-pointer min-h-[42px]"
                >
                  Back
                </button>
              )}
            </div>
            <div className="flex items-center gap-2.5">
              {wizardStep < 3 ? (
                <button
                  type="button"
                  onClick={() => setWizardStep((s) => (s + 1) as 1 | 2 | 3)}
                  className="btn-primary-glass rounded-full px-6 py-2.5 text-sm font-bold cursor-pointer min-h-[42px]"
                >
                  Next Step
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={saving}
                  className="btn-primary-glass rounded-full px-6 py-2.5 text-sm font-bold cursor-pointer min-h-[42px]"
                >
                  {saving ? 'Saving...' : editingUser ? 'Save Changes' : 'Create User'}
                </button>
              )}
            </div>
          </div>
        </form>
      </GlassModal>

      {/* Bulk Configuration Modal */}
      <GlassModal
        open={bulkOpen}
        onClose={() => setBulkOpen(false)}
        title="Bulk Attendance & Tracking Config"
        subtitle="Apply one configuration across selected users, a branch, or a department"
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleBulkSubmit} className="space-y-4">
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { id: 'selected', label: `Selected (${selectedIds.length})` },
                { id: 'branch', label: 'By Branch' },
                { id: 'department', label: 'By Dept' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setBulkScope(tab.id)}
                className={`rounded-xl py-2 text-xs font-bold cursor-pointer min-h-[40px] ${
                  bulkScope === tab.id ? 'nav-pill-active' : 'btn-secondary-glass'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {bulkScope === 'branch' && (
            <div>
              <label className="block text-xs font-semibold mb-1">Target Branch</label>
              <select
                value={bulkBranchId}
                onChange={(e) => setBulkBranchId(e.target.value)}
                required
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
              <label className="block text-xs font-semibold mb-1">Target Department</label>
              <select
                value={bulkDeptId}
                onChange={(e) => setBulkDeptId(e.target.value)}
                required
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
            <label className="block text-xs font-semibold mb-1">Attendance Method</label>
            <select
              value={bulkMethod}
              onChange={(e) => setBulkMethod(e.target.value as AttendanceMethod)}
              className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
            >
              <option value="location-restricted">Location Restricted</option>
              <option value="non-restricted">Non-Restricted</option>
              <option value="face">Face (Phase 2)</option>
              <option value="qr">QR (Phase 2)</option>
            </select>
          </div>

          <div className="flex items-center justify-between py-1">
            <span className="text-sm font-semibold">Enable GPS Tracking</span>
            <AppleSwitch
              checked={bulkTrackingEnabled}
              onChange={setBulkTrackingEnabled}
              label="Bulk enable tracking"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Tracking Mode</label>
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
              <label className="block text-xs font-semibold mb-1">Interval (sec)</label>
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

          <div className="hidden">
            <input
              type="number"
              value={bulkRadius}
              onChange={(e) => setBulkRadius(Number(e.target.value))}
            />
          </div>

          <div className="flex justify-end gap-2 pt-3">
            <button
              type="button"
              onClick={() => setBulkOpen(false)}
              className="btn-secondary-glass rounded-full px-5 py-2.5 text-sm font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={bulkScope === 'selected' && selectedIds.length === 0}
              className="btn-primary-glass rounded-full px-6 py-2.5 text-sm font-bold cursor-pointer"
            >
              Apply Bulk Config
            </button>
          </div>
        </form>
      </GlassModal>

      {/* One-time Device PIN Display Modal */}
      <GlassModal
        open={Boolean(pinModal)}
        onClose={() => setPinModal(null)}
        title="Device Binding PIN"
        subtitle="Share this one-time PIN securely with the employee for mobile registration"
        maxWidth="max-w-md"
      >
        {pinModal && (
          <div className="text-center space-y-4 py-2">
            <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-emerald-500">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <div className="text-sm text-slate-600 dark:text-slate-300">
              Device PIN for <strong className="text-slate-900 dark:text-white">{pinModal.userName}</strong>
            </div>
            <div className="font-mono-tabular text-4xl font-extrabold tracking-[0.28em] py-4 rounded-2xl bg-slate-900/5 dark:bg-white/10 border border-slate-900/10 dark:border-white/15 text-indigo-600 dark:text-indigo-300">
              {pinModal.pin}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              The PIN is stored hashed on the server and cannot be viewed again after closing.
            </p>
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

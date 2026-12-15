import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Building2,
  Check,
  History,
  Layers,
  MapPin,
  Plus,
  Shield,
  Trash2,
} from 'lucide-react';
import { ApiError, apiRequest } from '../api/client';
import { AppleSwitch, GlassModal, formatTimeInTz } from '../components/GlassUI';
import { MapPinPicker } from '../components/MapPinPicker';
import { useAuth } from '../context/AuthContext';
import { useRealtimeSubscription } from '../context/RealtimeContext';
import { useToast } from '../context/ToastContext';
import type {
  AttendanceMethod,
  AuditLogDoc,
  BranchDoc,
  CompanyDoc,
  DepartmentDoc,
} from '../../server/types';

interface RoleDef {
  role: string;
  label: string;
  description: string;
  scope: string;
  permissions: Record<string, string[]>;
}

type SettingsTab = 'company' | 'defaults' | 'branches' | 'departments' | 'roles' | 'audit';

export function SettingsPage() {
  const { can, refreshMe } = useAuth();
  const { pushToast } = useToast();

  const canEditSettings = can('settings', 'edit');
  const [tab, setTab] = useState<SettingsTab>(canEditSettings ? 'company' : 'roles');

  const [companyData, setCompanyData] = useState<CompanyDoc | null>(null);
  const [branches, setBranches] = useState<BranchDoc[]>([]);
  const [departments, setDepartments] = useState<DepartmentDoc[]>([]);
  const [roles, setRoles] = useState<RoleDef[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogDoc[]>([]);
  const [saving, setSaving] = useState(false);

  // Branch Modal
  const [branchModal, setBranchModal] = useState(false);
  const [branchError, setBranchError] = useState<string | null>(null);
  const [branchForm, setBranchForm] = useState({
    id: '',
    name: '',
    address: '',
    latitude: '12.9716',
    longitude: '77.5946',
    radiusMeters: '100',
    workStartTime: '09:00',
    workEndTime: '18:00',
    timezone: 'Asia/Kolkata',
  });

  // Department Modal
  const [deptModal, setDeptModal] = useState(false);
  const [deptForm, setDeptForm] = useState({ id: '', name: '', description: '' });

  const loadAll = useCallback(async () => {
    try {
      const [cRes, bRes, dRes, rRes] = await Promise.all([
        apiRequest<CompanyDoc>('/api/company'),
        apiRequest<{ data: BranchDoc[] }>('/api/branches'),
        apiRequest<{ data: DepartmentDoc[] }>('/api/departments'),
        apiRequest<{ data: RoleDef[] }>('/api/roles'),
      ]);
      setCompanyData(cRes);
      setBranches(bRes.data);
      setDepartments(dRes.data);
      setRoles(rRes.data);

      if (can('auditLogs', 'view')) {
        const aRes = await apiRequest<{ data: AuditLogDoc[] }>('/api/audit-logs');
        setAuditLogs(aRes.data);
      }
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Failed to load settings', 'error');
    }
  }, [can, pushToast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Keep branches synced live without clobbering unsaved company profile edits
  useRealtimeSubscription(
    ['branch'],
    () => {
      apiRequest<{ data: BranchDoc[] }>('/api/branches')
        .then((bRes) => setBranches(bRes.data))
        .catch(() => {});
    },
    () => {
      apiRequest<{ data: BranchDoc[] }>('/api/branches')
        .then((bRes) => setBranches(bRes.data))
        .catch(() => {});
    }
  );

  const handleSaveCompany = async () => {
    if (!companyData) return;
    setSaving(true);
    try {
      const updated = await apiRequest<CompanyDoc>('/api/company', {
        method: 'PUT',
        body: JSON.stringify({
          name: companyData.name,
          timezone: companyData.timezone,
          featureSwitches: companyData.featureSwitches,
          customTaskTypes: companyData.customTaskTypes ?? [],
          defaultUserSettings: companyData.defaultUserSettings,
        }),
      });
      setCompanyData(updated);
      await refreshMe();
      pushToast('Company settings saved', 'success');
      if (can('auditLogs', 'view')) {
        const aRes = await apiRequest<{ data: AuditLogDoc[] }>('/api/audit-logs');
        setAuditLogs(aRes.data);
      }
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Failed to save settings', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    setBranchError(null);

    if (!branchForm.name.trim() || branchForm.name.trim().length < 2) {
      setBranchError('Branch Name is required (at least 2 characters).');
      return;
    }

    const latRaw = branchForm.latitude.trim();
    const lngRaw = branchForm.longitude.trim();
    if (!latRaw || !lngRaw) {
      setBranchError(
        'Latitude and Longitude are required. Search for a location, click/drag the map pin, or enter valid coordinates.'
      );
      return;
    }

    const latNum = Number(latRaw);
    const lngNum = Number(lngRaw);
    if (!Number.isFinite(latNum) || latNum < -90 || latNum > 90) {
      setBranchError('Latitude must be a valid number between -90 and 90.');
      return;
    }
    if (!Number.isFinite(lngNum) || lngNum < -180 || lngNum > 180) {
      setBranchError('Longitude must be a valid number between -180 and 180.');
      return;
    }

    const radNum = Number(branchForm.radiusMeters);
    if (!Number.isFinite(radNum) || radNum < 20 || radNum > 50000) {
      setBranchError('Radius must be between 20 and 50,000 meters.');
      return;
    }

    try {
      const payload = {
        name: branchForm.name.trim(),
        address: branchForm.address.trim(),
        latitude: latNum,
        longitude: lngNum,
        radiusMeters: radNum,
        workStartTime: branchForm.workStartTime,
        workEndTime: branchForm.workEndTime,
        timezone: branchForm.timezone,
      };
      if (branchForm.id) {
        await apiRequest(`/api/branches/${branchForm.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        pushToast('Branch updated', 'success');
      } else {
        await apiRequest('/api/branches', { method: 'POST', body: JSON.stringify(payload) });
        pushToast('Branch created', 'success');
      }
      setBranchModal(false);
      await loadAll();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not save branch';
      setBranchError(msg);
      pushToast(msg, 'error');
    }
  };

  const handleDeleteBranch = async (id: string) => {
    try {
      await apiRequest(`/api/branches/${id}`, { method: 'DELETE' });
      pushToast('Branch deleted', 'info');
      await loadAll();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Delete failed', 'error');
    }
  };

  const handleSaveDept = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        name: deptForm.name.trim(),
        description: deptForm.description.trim(),
      };
      if (deptForm.id) {
        await apiRequest(`/api/departments/${deptForm.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        pushToast('Department updated', 'success');
      } else {
        await apiRequest('/api/departments', { method: 'POST', body: JSON.stringify(payload) });
        pushToast('Department created', 'success');
      }
      setDeptModal(false);
      await loadAll();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Could not save department', 'error');
    }
  };

  const handleDeleteDept = async (id: string) => {
    try {
      await apiRequest(`/api/departments/${id}`, { method: 'DELETE' });
      pushToast('Department deleted', 'info');
      await loadAll();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Delete failed', 'error');
    }
  };

  const allTabs: Array<{ id: SettingsTab; label: string; visible: boolean }> = [
    { id: 'company', label: 'Company', visible: true },
    { id: 'defaults', label: 'Defaults', visible: true },
    { id: 'branches', label: `Branches (${branches.length})`, visible: true },
    { id: 'departments', label: `Departments (${departments.length})`, visible: true },
    { id: 'roles', label: 'Roles', visible: true },
    { id: 'audit', label: 'Audit Log', visible: can('auditLogs', 'view') },
  ];
  const tabs = allTabs.filter((t) => t.visible);

  return (
    <div className="space-y-6 max-w-[1360px] mx-auto">
      <div>
        <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white">
          Settings
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-300/80 mt-1">
          Configure company defaults, geofenced branches, departments, role permissions, and audit trails
        </p>
      </div>

      {/* Apple-style Segmented Tabs */}
      <div className="flex flex-wrap gap-2">
        {tabs.map((t) => (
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

      {/* Company & Defaults Combined / Focused Views */}
      {(tab === 'company' || tab === 'defaults') && companyData && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Company Profile & Feature Switches */}
          <section className="glass-panel rounded-[26px] p-6 space-y-5">
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">Company Profile</h2>

            <div>
              <label className="block text-xs font-semibold mb-1.5">Company Name</label>
              <input
                type="text"
                disabled={!canEditSettings}
                value={companyData.name}
                onChange={(e) => setCompanyData({ ...companyData, name: e.target.value })}
                className="glass-input w-full rounded-xl px-4 py-2.5 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1.5">Timezone</label>
              <select
                disabled={!canEditSettings}
                value={companyData.timezone}
                onChange={(e) => setCompanyData({ ...companyData, timezone: e.target.value })}
                className="glass-input w-full rounded-xl px-4 py-2.5 text-sm"
              >
                <option value="Asia/Kolkata">Asia/Kolkata (UTC+05:30)</option>
                <option value="UTC">UTC</option>
                <option value="America/New_York">America/New_York</option>
                <option value="America/Los_Angeles">America/Los_Angeles</option>
                <option value="Europe/London">Europe/London</option>
                <option value="Asia/Singapore">Asia/Singapore</option>
              </select>
            </div>

            <div className="space-y-3 pt-2">
              <div className="text-xs font-bold text-slate-500 dark:text-slate-400">
                Feature Switches
              </div>

              {[
                {
                  key: 'tracking' as const,
                  title: 'Tracking',
                  desc: 'Real-time GPS route collection & gap analysis for field staff',
                  locked: false,
                },
                {
                  key: 'visits' as const,
                  title: 'Visits',
                  desc: 'Enable customer visit check-in and check-out logging',
                  locked: false,
                },
                {
                  key: 'photoProof' as const,
                  title: 'Photo Proof',
                  desc: 'Allow photo upload verification during field visits',
                  locked: false,
                },
                {
                  key: 'tasks' as const,
                  title: 'Tasks & Scheduling',
                  desc: 'Enable task assignments, Kanban board, recurring tasks, and overdue alerts',
                  locked: false,
                },
                {
                  key: 'employeeCanCreateTasks' as const,
                  title: 'Employees Can Create Own Tasks',
                  desc: 'Allow field staff to create self-assigned tasks via mobile API',
                  locked: false,
                },
                {
                  key: 'employeeCanAddCustomers' as const,
                  title: 'Employees Can Add Customers',
                  desc: 'Allow field staff to register new customer accounts on the go',
                  locked: false,
                },
              ].map((sw) => (
                <div
                  key={sw.key}
                  className="rounded-2xl p-3.5 bg-white/45 dark:bg-white/6 border border-slate-900/8 dark:border-white/10 flex items-center justify-between gap-3"
                >
                  <div>
                    <div className="text-sm font-bold text-slate-900 dark:text-white">
                      {sw.title}
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-400">{sw.desc}</div>
                  </div>
                  <AppleSwitch
                    checked={Boolean(companyData.featureSwitches[sw.key])}
                    disabled={!canEditSettings || sw.locked}
                    label={`Toggle ${sw.title}`}
                    onChange={(val) =>
                      setCompanyData({
                        ...companyData,
                        featureSwitches: {
                          ...companyData.featureSwitches,
                          [sw.key]: val,
                        },
                      })
                    }
                  />
                </div>
              ))}

              <div className="pt-2">
                <label className="block text-xs font-semibold mb-1.5">
                  Custom Task Types (comma-separated, added to default visit/meeting/delivery/service/other)
                </label>
                <input
                  type="text"
                  disabled={!canEditSettings}
                  value={(companyData.customTaskTypes ?? []).join(', ')}
                  onChange={(e) =>
                    setCompanyData({
                      ...companyData,
                      customTaskTypes: e.target.value
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean),
                    })
                  }
                  placeholder="installation, audit, collection"
                  className="glass-input w-full rounded-xl px-4 py-2.5 text-sm"
                />
              </div>
            </div>
          </section>

          {/* Default User Settings */}
          <section className="glass-panel rounded-[26px] p-6 flex flex-col justify-between space-y-5">
            <div className="space-y-4">
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                Default User Settings
              </h2>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1.5">Work Start</label>
                  <input
                    type="time"
                    disabled={!canEditSettings}
                    value={companyData.defaultUserSettings.workStartTime}
                    onChange={(e) =>
                      setCompanyData({
                        ...companyData,
                        defaultUserSettings: {
                          ...companyData.defaultUserSettings,
                          workStartTime: e.target.value,
                        },
                      })
                    }
                    className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1.5">Work End</label>
                  <input
                    type="time"
                    disabled={!canEditSettings}
                    value={companyData.defaultUserSettings.workEndTime}
                    onChange={(e) =>
                      setCompanyData({
                        ...companyData,
                        defaultUserSettings: {
                          ...companyData.defaultUserSettings,
                          workEndTime: e.target.value,
                        },
                      })
                    }
                    className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-tabular"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1.5">
                  Tracking Interval (seconds)
                </label>
                <select
                  disabled={!canEditSettings}
                  value={companyData.defaultUserSettings.trackingIntervalSeconds}
                  onChange={(e) =>
                    setCompanyData({
                      ...companyData,
                      defaultUserSettings: {
                        ...companyData.defaultUserSettings,
                        trackingIntervalSeconds: Number(e.target.value),
                      },
                    })
                  }
                  className="glass-input w-full rounded-xl px-4 py-2.5 text-sm"
                >
                  <option value={30}>30 seconds</option>
                  <option value={60}>60 seconds (Recommended)</option>
                  <option value={180}>3 minutes</option>
                  <option value={300}>5 minutes</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1.5">Attendance Method</label>
                <select
                  disabled={!canEditSettings}
                  value={companyData.defaultUserSettings.attendanceMethod}
                  onChange={(e) =>
                    setCompanyData({
                      ...companyData,
                      defaultUserSettings: {
                        ...companyData.defaultUserSettings,
                        attendanceMethod: e.target.value as AttendanceMethod,
                      },
                    })
                  }
                  className="glass-input w-full rounded-xl px-4 py-2.5 text-sm"
                >
                  <option value="location-restricted">Location Restricted (Geofence)</option>
                  <option value="non-restricted">Non-Restricted</option>
                  <option value="face">Face (Phase 2)</option>
                  <option value="qr">QR (Phase 2)</option>
                </select>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5">
                  Location Restricted enforces branch or per-employee geofence radius on mobile IN.
                </p>
              </div>
            </div>

            {canEditSettings && (
              <button
                type="button"
                onClick={handleSaveCompany}
                disabled={saving}
                className="btn-primary-glass w-full rounded-full py-3.5 text-sm font-bold flex items-center justify-center gap-2 cursor-pointer min-h-[46px]"
              >
                <Check className="w-4 h-4" />
                <span>{saving ? 'Saving Changes...' : 'Save Changes'}</span>
              </button>
            )}
          </section>
        </div>
      )}

      {/* Summary Quick Jump Cards under Company Tab */}
      {tab === 'company' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <button
            type="button"
            onClick={() => setTab('branches')}
            className="glass-card glass-card-hover rounded-[22px] p-5 text-left flex items-center gap-4 cursor-pointer"
          >
            <div className="w-12 h-12 rounded-full bg-teal-500/18 border border-teal-400/35 flex items-center justify-center">
              <Building2 className="w-5 h-5 text-teal-500 dark:text-teal-400" />
            </div>
            <div>
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Branches
              </div>
              <div className="text-2xl font-extrabold tabular-num">{branches.length}</div>
              <div className="text-xs text-slate-500 dark:text-slate-400">Active geofence hubs</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setTab('departments')}
            className="glass-card glass-card-hover rounded-[22px] p-5 text-left flex items-center gap-4 cursor-pointer"
          >
            <div className="w-12 h-12 rounded-full bg-indigo-500/18 border border-indigo-400/35 flex items-center justify-center">
              <Layers className="w-5 h-5 text-indigo-500 dark:text-indigo-400" />
            </div>
            <div>
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Departments
              </div>
              <div className="text-2xl font-extrabold tabular-num">{departments.length}</div>
              <div className="text-xs text-slate-500 dark:text-slate-400">Configured teams</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setTab('roles')}
            className="glass-card glass-card-hover rounded-[22px] p-5 text-left flex items-center gap-4 cursor-pointer"
          >
            <div className="w-12 h-12 rounded-full bg-sky-500/18 border border-sky-400/35 flex items-center justify-center">
              <Shield className="w-5 h-5 text-sky-500 dark:text-sky-400" />
            </div>
            <div>
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Roles &amp; Permissions
              </div>
              <div className="text-2xl font-extrabold tabular-num">{roles.length}</div>
              <div className="text-xs text-slate-500 dark:text-slate-400">RBAC access tiers</div>
            </div>
          </button>
        </div>
      )}

      {/* Branches CRUD */}
      {tab === 'branches' && (
        <div className="glass-panel rounded-[26px] p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-xl font-bold">Branches &amp; Geofences</h2>
            {can('branches', 'create') && (
              <button
                type="button"
                data-testid="add-branch-btn"
                onClick={() => {
                  setBranchError(null);
                  setBranchForm({
                    id: '',
                    name: '',
                    address: '',
                    latitude: '12.9716',
                    longitude: '77.5946',
                    radiusMeters: '100',
                    workStartTime: '09:00',
                    workEndTime: '18:00',
                    timezone: companyData?.timezone || 'Asia/Kolkata',
                  });
                  setBranchModal(true);
                }}
                className="btn-primary-glass rounded-full px-4 py-2 text-xs font-bold flex items-center gap-1.5 min-h-[40px] cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Add Branch</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {branches.map((b) => (
              <div
                key={b._id}
                className="rounded-2xl p-4 bg-white/45 dark:bg-white/6 border border-slate-900/8 dark:border-white/12 flex flex-col justify-between gap-3"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-bold text-base text-slate-900 dark:text-white flex items-center gap-2">
                      <MapPin className="w-4 h-4 text-indigo-500" />
                      {b.name}
                    </div>
                    <span className="font-mono-tabular text-xs font-bold px-2.5 py-0.5 rounded-full bg-indigo-500/15 text-indigo-700 dark:text-indigo-300">
                      {b.radiusMeters}m radius
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">{b.address}</p>
                  <div className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400 mt-2">
                    {b.latitude.toFixed(4)}, {b.longitude.toFixed(4)} · Shift {b.workStartTime}–
                    {b.workEndTime} ({b.timezone})
                  </div>
                </div>
                {can('branches', 'edit') && (
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setBranchError(null);
                        setBranchForm({
                          id: b._id,
                          name: b.name,
                          address: b.address,
                          latitude: String(b.latitude),
                          longitude: String(b.longitude),
                          radiusMeters: String(b.radiusMeters),
                          workStartTime: b.workStartTime,
                          workEndTime: b.workEndTime,
                          timezone: b.timezone,
                        });
                        setBranchModal(true);
                      }}
                      className="btn-secondary-glass rounded-xl px-3 py-1.5 text-xs font-semibold cursor-pointer"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteBranch(b._id)}
                      aria-label={`Delete branch ${b.name}`}
                      className="p-2 rounded-xl btn-secondary-glass hover:text-rose-500 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Departments CRUD */}
      {tab === 'departments' && (
        <div className="glass-panel rounded-[26px] p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-xl font-bold">Departments</h2>
            {can('departments', 'create') && (
              <button
                type="button"
                onClick={() => {
                  setDeptForm({ id: '', name: '', description: '' });
                  setDeptModal(true);
                }}
                className="btn-primary-glass rounded-full px-4 py-2 text-xs font-bold flex items-center gap-1.5 min-h-[40px] cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Add Department</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {departments.map((d) => (
              <div
                key={d._id}
                className="rounded-2xl p-4 bg-white/45 dark:bg-white/6 border border-slate-900/8 dark:border-white/12 flex items-start justify-between gap-3"
              >
                <div>
                  <div className="font-bold text-base text-slate-900 dark:text-white">{d.name}</div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                    {d.description || 'No description'}
                  </p>
                </div>
                {can('departments', 'edit') && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setDeptForm({ id: d._id, name: d.name, description: d.description });
                        setDeptModal(true);
                      }}
                      className="btn-secondary-glass rounded-xl px-3 py-1.5 text-xs font-semibold cursor-pointer"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteDept(d._id)}
                      aria-label={`Delete department ${d.name}`}
                      className="p-2 rounded-xl btn-secondary-glass hover:text-rose-500 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Roles & Permission Matrix */}
      {tab === 'roles' && (
        <div className="glass-panel rounded-[26px] p-6 space-y-4">
          <h2 className="text-xl font-bold">Roles &amp; Permission Matrix</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {roles.map((r) => (
              <div
                key={r.role}
                className="rounded-2xl p-4 bg-white/45 dark:bg-white/6 border border-slate-900/8 dark:border-white/12 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="font-bold text-base text-slate-900 dark:text-white">
                    {r.label}
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 capitalize">
                    Scope: {r.scope}
                  </span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400">{r.description}</p>
                <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                  {Object.entries(r.permissions).map(([res, actions]) => (
                    <div
                      key={res}
                      className="rounded-lg px-2.5 py-1.5 bg-white/50 dark:bg-white/6 flex items-center justify-between gap-1"
                    >
                      <span className="font-semibold capitalize">{res}</span>
                      <span className="font-mono-tabular text-slate-500 dark:text-slate-400 truncate">
                        {actions.length > 0 ? actions.join(', ') : 'none'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Audit Logs */}
      {tab === 'audit' && (
        <div className="glass-panel rounded-[26px] p-6 space-y-4">
          <div className="flex items-center gap-2">
            <History className="w-5 h-5 text-indigo-500" />
            <h2 className="text-xl font-bold">Security &amp; Settings Audit Log</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-900/10 dark:border-white/12 text-slate-600 dark:text-slate-300">
                  <th className="py-2.5 pr-3">Timestamp</th>
                  <th className="py-2.5 px-3">Actor</th>
                  <th className="py-2.5 px-3">Action</th>
                  <th className="py-2.5 px-3">Entity</th>
                  <th className="py-2.5 pl-3">Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-900/6 dark:divide-white/8">
                {auditLogs.map((l) => (
                  <tr key={l._id}>
                    <td className="py-2.5 pr-3 font-mono-tabular whitespace-nowrap">
                      {l.createdAt.slice(0, 10)}{' '}
                      {formatTimeInTz(l.createdAt, companyData?.timezone || 'Asia/Kolkata')}
                    </td>
                    <td className="py-2.5 px-3 font-semibold">{l.actorName}</td>
                    <td className="py-2.5 px-3 capitalize font-bold text-indigo-600 dark:text-indigo-300">
                      {l.action}
                    </td>
                    <td className="py-2.5 px-3 capitalize">{l.entity}</td>
                    <td className="py-2.5 pl-3 font-mono-tabular text-slate-600 dark:text-slate-300 max-w-md truncate">
                      {JSON.stringify(l.afterSummary ?? l.beforeSummary ?? {})}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Branch CRUD Modal */}
      <GlassModal
        open={branchModal}
        onClose={() => setBranchModal(false)}
        title={branchForm.id ? 'Edit Branch' : 'Add Branch'}
        subtitle="Search an address or click/drag the map pin to auto-fill coordinates and preview the live geofence circle"
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSaveBranch} noValidate className="space-y-4">
          {branchError && (
            <div
              role="alert"
              data-testid="branch-form-error"
              className="rounded-2xl px-4 py-3 text-xs font-semibold bg-rose-500/15 border border-rose-500/40 text-rose-700 dark:text-rose-200 flex items-center gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{branchError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="branch-name" className="block text-xs font-semibold mb-1">
                Branch Name *
              </label>
              <input
                id="branch-name"
                type="text"
                value={branchForm.name}
                onChange={(e) => {
                  setBranchError(null);
                  setBranchForm({ ...branchForm, name: e.target.value });
                }}
                placeholder="Bengaluru Indiranagar Hub"
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
              />
            </div>
            <div>
              <label htmlFor="branch-address" className="block text-xs font-semibold mb-1">
                Address
              </label>
              <input
                id="branch-address"
                type="text"
                value={branchForm.address}
                onChange={(e) => setBranchForm({ ...branchForm, address: e.target.value })}
                placeholder="Auto-filled from map search or type manually"
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
              />
            </div>
          </div>

          <MapPinPicker
            testId="branch-google-map"
            lat={branchForm.latitude.trim() !== '' ? Number(branchForm.latitude) : null}
            lng={branchForm.longitude.trim() !== '' ? Number(branchForm.longitude) : null}
            radiusMeters={Number(branchForm.radiusMeters) || 100}
            onChange={(nextLat, nextLng, formattedAddress) => {
              setBranchError(null);
              setBranchForm((prev) => ({
                ...prev,
                latitude: String(nextLat),
                longitude: String(nextLng),
                address: formattedAddress || prev.address,
              }));
            }}
            heightClass="h-60"
          />

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label htmlFor="branch-lat" className="block text-xs font-semibold mb-1">
                Latitude *
              </label>
              <input
                id="branch-lat"
                type="number"
                step="any"
                value={branchForm.latitude}
                onChange={(e) => {
                  setBranchError(null);
                  setBranchForm({ ...branchForm, latitude: e.target.value });
                }}
                placeholder="12.9716"
                className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono-tabular"
              />
            </div>
            <div>
              <label htmlFor="branch-lng" className="block text-xs font-semibold mb-1">
                Longitude *
              </label>
              <input
                id="branch-lng"
                type="number"
                step="any"
                value={branchForm.longitude}
                onChange={(e) => {
                  setBranchError(null);
                  setBranchForm({ ...branchForm, longitude: e.target.value });
                }}
                placeholder="77.5946"
                className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono-tabular"
              />
            </div>
            <div>
              <label htmlFor="branch-radius" className="block text-xs font-semibold mb-1">
                Radius (m) *
              </label>
              <input
                id="branch-radius"
                type="number"
                min={20}
                max={50000}
                value={branchForm.radiusMeters}
                onChange={(e) => {
                  setBranchError(null);
                  setBranchForm({ ...branchForm, radiusMeters: e.target.value });
                }}
                className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono-tabular"
              />
            </div>
          </div>

          <div className="rounded-xl px-3.5 py-2.5 bg-white/35 dark:bg-white/5 border border-slate-900/8 dark:border-white/10">
            <div className="flex items-center justify-between text-xs mb-1.5">
              <label htmlFor="branch-radius-slider" className="font-semibold text-slate-600 dark:text-slate-300">
                Geofence Radius Slider
              </label>
              <span className="font-mono-tabular font-bold text-indigo-600 dark:text-indigo-300">
                {Number(branchForm.radiusMeters) || 100}m
              </span>
            </div>
            <input
              id="branch-radius-slider"
              data-testid="branch-radius-slider"
              type="range"
              min={20}
              max={2000}
              step={10}
              value={Math.min(2000, Math.max(20, Number(branchForm.radiusMeters) || 100))}
              onChange={(e) => {
                setBranchError(null);
                setBranchForm({ ...branchForm, radiusMeters: e.target.value });
              }}
              className="w-full accent-indigo-500 cursor-pointer"
            />
            <div className="flex justify-between text-[10px] font-mono-tabular text-slate-500 dark:text-slate-400 mt-0.5">
              <span>20m</span>
              <span>100m default</span>
              <span>2,000m</span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="branch-work-start" className="block text-xs font-semibold mb-1">
                Work Start
              </label>
              <input
                id="branch-work-start"
                type="time"
                value={branchForm.workStartTime}
                onChange={(e) => setBranchForm({ ...branchForm, workStartTime: e.target.value })}
                className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono-tabular"
              />
            </div>
            <div>
              <label htmlFor="branch-work-end" className="block text-xs font-semibold mb-1">
                Work End
              </label>
              <input
                id="branch-work-end"
                type="time"
                value={branchForm.workEndTime}
                onChange={(e) => setBranchForm({ ...branchForm, workEndTime: e.target.value })}
                className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono-tabular"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-900/10 dark:border-white/12">
            <button
              type="button"
              onClick={() => setBranchModal(false)}
              className="btn-secondary-glass rounded-full px-5 py-2 text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              data-testid="save-branch-btn"
              className="btn-primary-glass rounded-full px-6 py-2 text-xs font-bold cursor-pointer"
            >
              Save Branch
            </button>
          </div>
        </form>
      </GlassModal>

      {/* Department CRUD Modal */}
      <GlassModal
        open={deptModal}
        onClose={() => setDeptModal(false)}
        title={deptForm.id ? 'Edit Department' : 'Add Department'}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleSaveDept} className="space-y-3.5">
          <div>
            <label className="block text-xs font-semibold mb-1">Department Name *</label>
            <input
              type="text"
              required
              value={deptForm.name}
              onChange={(e) => setDeptForm({ ...deptForm, name: e.target.value })}
              className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Description</label>
            <textarea
              rows={3}
              value={deptForm.description}
              onChange={(e) => setDeptForm({ ...deptForm, description: e.target.value })}
              className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 pt-3">
            <button
              type="button"
              onClick={() => setDeptModal(false)}
              className="btn-secondary-glass rounded-full px-5 py-2 text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn-primary-glass rounded-full px-6 py-2 text-xs font-bold cursor-pointer"
            >
              Save Department
            </button>
          </div>
        </form>
      </GlassModal>
    </div>
  );
}

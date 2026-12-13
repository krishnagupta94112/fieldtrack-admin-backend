import React, { useCallback, useEffect, useState } from 'react';
import {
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
import { useAuth } from '../context/AuthContext';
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
  const [branchForm, setBranchForm] = useState({
    id: '',
    name: '',
    address: '',
    latitude: '12.9716',
    longitude: '77.5946',
    radiusMeters: 300,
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
    loadAll();
  }, [loadAll]);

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
    try {
      const payload = {
        name: branchForm.name.trim(),
        address: branchForm.address.trim(),
        latitude: Number(branchForm.latitude),
        longitude: Number(branchForm.longitude),
        radiusMeters: Number(branchForm.radiusMeters),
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
      pushToast(err instanceof ApiError ? err.message : 'Could not save branch', 'error');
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
                  title: 'Tasks (Phase 2)',
                  desc: 'Reserved schema switch for future release',
                  locked: true,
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
                    checked={companyData.featureSwitches[sw.key]}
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
                onClick={() => {
                  setBranchForm({
                    id: '',
                    name: '',
                    address: '',
                    latitude: '12.9716',
                    longitude: '77.5946',
                    radiusMeters: 300,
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
                        setBranchForm({
                          id: b._id,
                          name: b.name,
                          address: b.address,
                          latitude: String(b.latitude),
                          longitude: String(b.longitude),
                          radiusMeters: b.radiusMeters,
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
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleSaveBranch} className="space-y-3.5">
          <div>
            <label className="block text-xs font-semibold mb-1">Branch Name *</label>
            <input
              type="text"
              required
              value={branchForm.name}
              onChange={(e) => setBranchForm({ ...branchForm, name: e.target.value })}
              className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Address</label>
            <input
              type="text"
              value={branchForm.address}
              onChange={(e) => setBranchForm({ ...branchForm, address: e.target.value })}
              className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
            />
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block text-xs font-semibold mb-1">Latitude *</label>
              <input
                type="number"
                step="any"
                required
                value={branchForm.latitude}
                onChange={(e) => setBranchForm({ ...branchForm, latitude: e.target.value })}
                className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Longitude *</label>
              <input
                type="number"
                step="any"
                required
                value={branchForm.longitude}
                onChange={(e) => setBranchForm({ ...branchForm, longitude: e.target.value })}
                className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Radius (m)</label>
              <input
                type="number"
                min={20}
                max={50000}
                required
                value={branchForm.radiusMeters}
                onChange={(e) =>
                  setBranchForm({ ...branchForm, radiusMeters: Number(e.target.value) })
                }
                className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono-tabular"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs font-semibold mb-1">Work Start</label>
              <input
                type="time"
                value={branchForm.workStartTime}
                onChange={(e) => setBranchForm({ ...branchForm, workStartTime: e.target.value })}
                className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Work End</label>
              <input
                type="time"
                value={branchForm.workEndTime}
                onChange={(e) => setBranchForm({ ...branchForm, workEndTime: e.target.value })}
                className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono-tabular"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3">
            <button
              type="button"
              onClick={() => setBranchModal(false)}
              className="btn-secondary-glass rounded-full px-5 py-2 text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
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

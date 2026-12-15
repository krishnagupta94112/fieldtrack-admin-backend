import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  Edit3,
  History,
  Kanban,
  List,
  MapPin,
  Plus,
  Repeat,
  Search,
  User,
  Users,
  XCircle,
} from 'lucide-react';
import { ApiError, apiRequest } from '../api/client';
import { AvatarCircle, GlassModal, formatTimeInTz } from '../components/GlassUI';
import { useAuth, type SafeUser } from '../context/AuthContext';
import { useFallbackPolling, useRealtimeSubscription } from '../context/RealtimeContext';
import { useToast } from '../context/ToastContext';
import type {
  CustomerDoc,
  LocationDoc,
  TaskDoc,
  TaskPriority,
  TaskRepeat,
  TaskStatus,
} from '../../server/types';

interface EnrichedTask extends TaskDoc {
  assigneeName: string;
  assignedByName: string;
  customerName: string | null;
  locationName: string | null;
  isOverdue: boolean;
}

const STATUS_META: Record<TaskStatus, { label: string; badge: string }> = {
  pending: {
    label: 'Pending',
    badge: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
  },
  'in-progress': {
    label: 'In Progress',
    badge: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30',
  },
  completed: {
    label: 'Completed',
    badge: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  },
  cancelled: {
    label: 'Cancelled',
    badge: 'bg-slate-500/15 text-slate-600 dark:text-slate-400 border-slate-400/30',
  },
};

const PRIORITY_BADGE: Record<TaskPriority, string> = {
  high: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
  medium: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30',
  low: 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-400/30',
};

export function TasksPage() {
  const { can, company } = useAuth();
  const { pushToast } = useToast();

  const [tasks, setTasks] = useState<EnrichedTask[]>([]);
  const [users, setUsers] = useState<SafeUser[]>([]);
  const [customers, setCustomers] = useState<CustomerDoc[]>([]);
  const [locations, setLocations] = useState<LocationDoc[]>([]);
  const [loading, setLoading] = useState(true);

  const [viewMode, setViewMode] = useState<'list' | 'kanban'>('list');
  const [search, setSearch] = useState('');
  const [assigneeFilter, setAssigneeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [dueDateFilter, setDueDateFilter] = useState('');

  // Create / Edit Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<EnrichedTask | null>(null);
  const [bulkMode, setBulkMode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    title: '',
    description: '',
    taskType: 'visit',
    assignedTo: '',
    assignedUserIds: [] as string[],
    customerId: '',
    locationId: '',
    dueDate: new Date().toISOString().slice(0, 10),
    dueTime: '17:00',
    reminderMinutesBefore: 30,
    repeat: 'none' as TaskRepeat,
    priority: 'medium' as TaskPriority,
    status: 'pending' as TaskStatus,
  });

  // Detail Drawer
  const [detailTask, setDetailTask] = useState<EnrichedTask | null>(null);

  const taskTypes = company?.customTaskTypes?.length
    ? company.customTaskTypes
    : ['visit', 'meeting', 'delivery', 'service', 'other'];

  const loadAll = useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = Boolean(options?.silent);
      if (!silent) setLoading(true);
      try {
        const params = new URLSearchParams();
        if (search.trim()) params.set('search', search.trim());
        if (assigneeFilter) params.set('assignee', assigneeFilter);
        if (statusFilter) params.set('status', statusFilter);
        if (priorityFilter) params.set('priority', priorityFilter);
        if (typeFilter) params.set('taskType', typeFilter);
        if (dueDateFilter) params.set('dueDate', dueDateFilter);

        const [tRes, uRes, cRes, lRes] = await Promise.all([
          apiRequest<{ data: EnrichedTask[] }>(`/api/tasks?${params.toString()}`),
          apiRequest<{ data: SafeUser[] }>('/api/users?limit=100'),
          apiRequest<{ data: CustomerDoc[] }>('/api/customers'),
          apiRequest<{ data: LocationDoc[] }>('/api/locations'),
        ]);
        setTasks(tRes.data);
        setUsers(uRes.data.filter((u) => u.status === 'active'));
        setCustomers(cRes.data);
        setLocations(lRes.data);
      } catch (err) {
        if (!silent) {
          pushToast(err instanceof ApiError ? err.message : 'Failed to load tasks', 'error');
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [search, assigneeFilter, statusFilter, priorityFilter, typeFilter, dueDateFilter, pushToast]
  );

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useRealtimeSubscription(
    ['task', 'customer'],
    () => {
      void loadAll({ silent: true });
    },
    () => {
      void loadAll({ silent: true });
    }
  );

  useFallbackPolling(() => {
    void loadAll({ silent: true });
  }, true);

  const openCreate = (bulk = false) => {
    setEditingTask(null);
    setBulkMode(bulk);
    const defaultStaff = users.find((u) => u.role === 'employee') ?? users[0];
    setForm({
      title: '',
      description: '',
      taskType: taskTypes[0] || 'visit',
      assignedTo: defaultStaff?._id ?? '',
      assignedUserIds: [],
      customerId: '',
      locationId: '',
      dueDate: new Date().toISOString().slice(0, 10),
      dueTime: '17:00',
      reminderMinutesBefore: 30,
      repeat: 'none',
      priority: 'medium',
      status: 'pending',
    });
    setModalOpen(true);
  };

  const openEdit = (t: EnrichedTask) => {
    setEditingTask(t);
    setBulkMode(false);
    setForm({
      title: t.title,
      description: t.description,
      taskType: t.taskType,
      assignedTo: t.assignedTo,
      assignedUserIds: [],
      customerId: t.customerId ?? '',
      locationId: t.locationId ?? '',
      dueDate: t.dueDate,
      dueTime: t.dueTime,
      reminderMinutesBefore: t.reminderMinutesBefore,
      repeat: t.repeat,
      priority: t.priority,
      status: t.status,
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (editingTask) {
        await apiRequest(`/api/tasks/${editingTask._id}`, {
          method: 'PUT',
          body: JSON.stringify({
            title: form.title,
            description: form.description,
            taskType: form.taskType,
            assignedTo: form.assignedTo,
            customerId: form.customerId || null,
            locationId: form.locationId || null,
            dueDate: form.dueDate,
            dueTime: form.dueTime,
            reminderMinutesBefore: Number(form.reminderMinutesBefore),
            repeat: form.repeat,
            priority: form.priority,
            status: form.status,
          }),
        });
        pushToast('Task updated', 'success');
      } else {
        if (bulkMode && form.assignedUserIds.length === 0) {
          pushToast('Select at least one employee for bulk task creation', 'error');
          setSaving(false);
          return;
        }
        const payload = {
          title: form.title,
          description: form.description,
          taskType: form.taskType,
          assignedTo: bulkMode ? undefined : form.assignedTo,
          assignedUserIds: bulkMode ? form.assignedUserIds : undefined,
          customerId: form.customerId || null,
          locationId: form.locationId || null,
          dueDate: form.dueDate,
          dueTime: form.dueTime,
          reminderMinutesBefore: Number(form.reminderMinutesBefore),
          repeat: form.repeat,
          priority: form.priority,
        };
        const res = await apiRequest<{ createdCount: number }>('/api/tasks', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        pushToast(
          res.createdCount > 1
            ? `Bulk-created ${res.createdCount} tasks`
            : 'Task created & assignee notified',
          'success'
        );
      }
      setModalOpen(false);
      await loadAll();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Failed to save task', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleCancelTask = async (task: EnrichedTask) => {
    try {
      await apiRequest(`/api/tasks/${task._id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ note: 'Cancelled from admin panel' }),
      });
      pushToast(`Cancelled "${task.title}"`, 'info');
      setDetailTask(null);
      await loadAll();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Cancel failed', 'error');
    }
  };

  const toggleBulkUser = (uid: string) => {
    setForm((prev) => ({
      ...prev,
      assignedUserIds: prev.assignedUserIds.includes(uid)
        ? prev.assignedUserIds.filter((id) => id !== uid)
        : [...prev.assignedUserIds, uid],
    }));
  };

  const counts = {
    pending: tasks.filter((t) => t.status === 'pending').length,
    inProgress: tasks.filter((t) => t.status === 'in-progress').length,
    completed: tasks.filter((t) => t.status === 'completed').length,
    overdue: tasks.filter((t) => t.isOverdue).length,
  };

  return (
    <div className="space-y-5 max-w-[1440px] mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white">
            Tasks
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300/80 mt-1">
            Assign single or bulk field tasks, track repeat schedules, and monitor overdue work
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="glass-panel rounded-full p-1 flex items-center gap-1">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`px-3.5 py-1.5 rounded-full text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                viewMode === 'list' ? 'nav-pill-active' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              List
            </button>
            <button
              type="button"
              onClick={() => setViewMode('kanban')}
              className={`px-3.5 py-1.5 rounded-full text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                viewMode === 'kanban' ? 'nav-pill-active' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Kanban className="w-3.5 h-3.5" />
              Kanban
            </button>
          </div>

          {can('tasks', 'create') && (
            <>
              <button
                type="button"
                onClick={() => openCreate(true)}
                className="btn-secondary-glass rounded-full px-4 py-2.5 text-xs font-bold flex items-center gap-1.5 min-h-[42px] cursor-pointer"
              >
                <Users className="w-4 h-4" />
                <span>Bulk Create</span>
              </button>
              <button
                type="button"
                onClick={() => openCreate(false)}
                className="btn-primary-glass rounded-full px-5 py-2.5 text-xs font-bold flex items-center gap-1.5 min-h-[42px] cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>New Task</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="glass-card rounded-[22px] p-4 flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-full bg-amber-500/15 border border-amber-400/35 flex items-center justify-center">
            <Clock className="w-5 h-5 text-amber-500" />
          </div>
          <div>
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Pending</div>
            <div className="text-2xl font-extrabold tabular-num">{counts.pending}</div>
          </div>
        </div>
        <div className="glass-card rounded-[22px] p-4 flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-full bg-sky-500/15 border border-sky-400/35 flex items-center justify-center">
            <Repeat className="w-5 h-5 text-sky-500" />
          </div>
          <div>
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              In Progress
            </div>
            <div className="text-2xl font-extrabold tabular-num">{counts.inProgress}</div>
          </div>
        </div>
        <div className="glass-card rounded-[22px] p-4 flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-full bg-emerald-500/15 border border-emerald-400/35 flex items-center justify-center">
            <CheckCircle2 className="w-5 h-5 text-emerald-500" />
          </div>
          <div>
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              Completed
            </div>
            <div className="text-2xl font-extrabold tabular-num">{counts.completed}</div>
          </div>
        </div>
        <div className="glass-card rounded-[22px] p-4 flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-full bg-rose-500/15 border border-rose-400/35 flex items-center justify-center">
            <AlertTriangle className="w-5 h-5 text-rose-500" />
          </div>
          <div>
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Overdue</div>
            <div className="text-2xl font-extrabold tabular-num text-rose-600 dark:text-rose-400">
              {counts.overdue}
            </div>
          </div>
        </div>
      </div>

      {/* Filters Bar */}
      <div className="glass-panel rounded-[22px] p-3.5 flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search tasks, customers, assignees..."
            className="glass-input w-full rounded-full pl-10 pr-4 py-2 text-xs min-h-[38px]"
          />
        </div>
        <select
          value={assigneeFilter}
          onChange={(e) => setAssigneeFilter(e.target.value)}
          aria-label="Filter by assignee"
          className="glass-input rounded-full px-3.5 py-2 text-xs font-semibold min-h-[38px]"
        >
          <option value="">All Assignees</option>
          {users.map((u) => (
            <option key={u._id} value={u._id}>
              {u.name}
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
          <option value="pending">Pending</option>
          <option value="in-progress">In Progress</option>
          <option value="completed">Completed</option>
          <option value="cancelled">Cancelled</option>
        </select>
        <select
          value={priorityFilter}
          onChange={(e) => setPriorityFilter(e.target.value)}
          aria-label="Filter by priority"
          className="glass-input rounded-full px-3.5 py-2 text-xs font-semibold min-h-[38px]"
        >
          <option value="">All Priorities</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          aria-label="Filter by type"
          className="glass-input rounded-full px-3.5 py-2 text-xs font-semibold min-h-[38px]"
        >
          <option value="">All Types</option>
          {taskTypes.map((tp) => (
            <option key={tp} value={tp}>
              {tp}
            </option>
          ))}
        </select>
        <input
          type="date"
          value={dueDateFilter}
          onChange={(e) => setDueDateFilter(e.target.value)}
          aria-label="Filter by due date"
          className="glass-input rounded-full px-3.5 py-2 text-xs font-mono-tabular min-h-[38px]"
        />
      </div>

      {/* Main Content: List OR Kanban */}
      {loading ? (
        <div className="glass-panel rounded-[26px] p-6 space-y-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-14 rounded-2xl glass-skeleton" />
          ))}
        </div>
      ) : viewMode === 'list' ? (
        <div className="glass-panel rounded-[26px] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-900/10 dark:border-white/12 text-xs font-semibold text-slate-600 dark:text-slate-300">
                  <th className="py-3.5 pl-5 pr-3">Task</th>
                  <th className="py-3.5 px-3">Assignee</th>
                  <th className="py-3.5 px-3">Customer / Site</th>
                  <th className="py-3.5 px-3">Due &amp; Repeat</th>
                  <th className="py-3.5 px-3">Priority</th>
                  <th className="py-3.5 px-3">Status</th>
                  <th className="py-3.5 pl-3 pr-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-900/6 dark:divide-white/8">
                {tasks.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-slate-500 dark:text-slate-400">
                      No tasks match your filters.
                    </td>
                  </tr>
                ) : (
                  tasks.map((t) => (
                    <tr
                      key={t._id}
                      onClick={() => setDetailTask(t)}
                      className="hover:bg-white/40 dark:hover:bg-white/6 transition-colors cursor-pointer"
                    >
                      <td className="py-3.5 pl-5 pr-3 max-w-[300px]">
                        <div className="font-bold text-slate-900 dark:text-white flex items-center gap-2">
                          <span className="truncate">{t.title}</span>
                          {t.isOverdue && (
                            <span className="shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500 text-white">
                              OVERDUE
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 capitalize mt-0.5 truncate">
                          {t.taskType}
                          {t.description ? ` · ${t.description}` : ''}
                        </div>
                      </td>
                      <td className="py-3.5 px-3">
                        <div className="flex items-center gap-2">
                          <AvatarCircle name={t.assigneeName} size="sm" />
                          <span className="font-semibold text-xs">{t.assigneeName}</span>
                        </div>
                      </td>
                      <td className="py-3.5 px-3 text-xs text-slate-700 dark:text-slate-300">
                        <div>{t.customerName || '—'}</div>
                        {t.locationName && (
                          <div className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5">
                            <MapPin className="w-3 h-3" />
                            {t.locationName}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-3 text-xs font-mono-tabular whitespace-nowrap">
                        <div className={t.isOverdue ? 'text-rose-500 font-bold' : ''}>
                          {t.dueDate} · {t.dueTime}
                        </div>
                        {t.repeat !== 'none' && (
                          <div className="text-[11px] text-indigo-500 dark:text-indigo-300 capitalize flex items-center gap-1 mt-0.5">
                            <Repeat className="w-3 h-3" />
                            {t.repeat}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-3">
                        <span
                          className={`inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-bold border capitalize ${PRIORITY_BADGE[t.priority]}`}
                        >
                          {t.priority}
                        </span>
                      </td>
                      <td className="py-3.5 px-3">
                        <span
                          className={`inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-bold border whitespace-nowrap ${STATUS_META[t.status].badge}`}
                        >
                          {STATUS_META[t.status].label}
                        </span>
                      </td>
                      <td
                        className="py-3.5 pl-3 pr-5 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="flex items-center justify-end gap-1.5">
                          {can('tasks', 'edit') && t.status !== 'completed' && (
                            <button
                              type="button"
                              onClick={() => openEdit(t)}
                              aria-label={`Edit ${t.title}`}
                              className="p-2 rounded-xl btn-secondary-glass cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {can('tasks', 'edit') &&
                            t.status !== 'completed' &&
                            t.status !== 'cancelled' && (
                              <button
                                type="button"
                                onClick={() => handleCancelTask(t)}
                                aria-label={`Cancel ${t.title}`}
                                className="p-2 rounded-xl btn-secondary-glass hover:text-rose-500 cursor-pointer"
                              >
                                <XCircle className="w-3.5 h-3.5" />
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
      ) : (
        /* Kanban Board */
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {(['pending', 'in-progress', 'completed', 'cancelled'] as TaskStatus[]).map((st) => {
            const colTasks = tasks.filter((t) => t.status === st);
            return (
              <div key={st} className="glass-panel rounded-[24px] p-4 flex flex-col gap-3 min-h-[360px]">
                <div className="flex items-center justify-between pb-2 border-b border-slate-900/10 dark:border-white/10">
                  <span
                    className={`px-2.5 py-1 rounded-full text-xs font-bold border ${STATUS_META[st].badge}`}
                  >
                    {STATUS_META[st].label}
                  </span>
                  <span className="text-xs font-mono-tabular font-bold text-slate-500">
                    {colTasks.length}
                  </span>
                </div>
                <div className="space-y-2.5 flex-1">
                  {colTasks.length === 0 ? (
                    <div className="text-xs text-slate-500 dark:text-slate-400 text-center py-8">
                      No {STATUS_META[st].label.toLowerCase()} tasks
                    </div>
                  ) : (
                    colTasks.map((t) => (
                      <button
                        key={t._id}
                        type="button"
                        onClick={() => setDetailTask(t)}
                        className="w-full text-left glass-card glass-card-hover rounded-2xl p-3.5 space-y-2 cursor-pointer"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="font-bold text-xs text-slate-900 dark:text-white leading-snug">
                            {t.title}
                          </div>
                          <span
                            className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold border capitalize ${PRIORITY_BADGE[t.priority]}`}
                          >
                            {t.priority}
                          </span>
                        </div>
                        {t.customerName && (
                          <div className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                            {t.customerName}
                          </div>
                        )}
                        <div className="flex items-center justify-between pt-1 text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="flex items-center gap-1 truncate">
                            <User className="w-3 h-3" />
                            {t.assigneeName}
                          </span>
                          <span
                            className={`font-mono-tabular ${t.isOverdue ? 'text-rose-500 font-bold' : ''}`}
                          >
                            {t.dueDate}
                          </span>
                        </div>
                      </button>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Bulk-Create / Edit Modal */}
      <GlassModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingTask ? 'Edit Task' : bulkMode ? 'Bulk Create Tasks' : 'Create Task'}
        subtitle={
          bulkMode
            ? 'Creates one individual task for each selected field employee'
            : 'Assign a scheduled task with optional customer, site, and repeat rule'
        }
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold mb-1">Task Title *</label>
            <input
              type="text"
              required
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="e.g. Monthly retail shelf audit"
              className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1">Description</label>
            <textarea
              rows={2}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              placeholder="Detailed checklist or instructions for field staff..."
              className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Task Type</label>
              <select
                value={form.taskType}
                onChange={(e) => setForm({ ...form, taskType: e.target.value })}
                className="glass-input w-full rounded-xl px-3 py-2.5 text-sm capitalize"
              >
                {taskTypes.map((tp) => (
                  <option key={tp} value={tp}>
                    {tp}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Priority</label>
              <select
                value={form.priority}
                onChange={(e) => setForm({ ...form, priority: e.target.value as TaskPriority })}
                className="glass-input w-full rounded-xl px-3 py-2.5 text-sm"
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Repeat Schedule</label>
              <select
                value={form.repeat}
                onChange={(e) => setForm({ ...form, repeat: e.target.value as TaskRepeat })}
                className="glass-input w-full rounded-xl px-3 py-2.5 text-sm"
              >
                <option value="none">No Repeat</option>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </select>
            </div>
          </div>

          {!bulkMode ? (
            <div>
              <label className="block text-xs font-semibold mb-1">Assigned Employee *</label>
              <select
                required
                value={form.assignedTo}
                onChange={(e) => setForm({ ...form, assignedTo: e.target.value })}
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
              >
                <option value="">Select assignee...</option>
                {users.map((u) => (
                  <option key={u._id} value={u._id}>
                    {u.name} ({u.employeeCode})
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div>
              <label className="block text-xs font-semibold mb-1.5">
                Select Employees ({form.assignedUserIds.length} selected) *
              </label>
              <div className="max-h-40 overflow-y-auto rounded-2xl border border-slate-900/12 dark:border-white/15 p-2.5 grid grid-cols-1 sm:grid-cols-2 gap-1.5 bg-white/40 dark:bg-white/5">
                {users.map((u) => (
                  <label
                    key={u._id}
                    className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl hover:bg-white/50 dark:hover:bg-white/10 cursor-pointer text-xs"
                  >
                    <input
                      type="checkbox"
                      checked={form.assignedUserIds.includes(u._id)}
                      onChange={() => toggleBulkUser(u._id)}
                      className="accent-indigo-500"
                    />
                    <span className="font-semibold truncate">{u.name}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Customer (Optional)</label>
              <select
                value={form.customerId}
                onChange={(e) => setForm({ ...form, customerId: e.target.value })}
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
              >
                <option value="">None</option>
                {customers.map((c) => (
                  <option key={c._id} value={c._id}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Location (Optional)</label>
              <select
                value={form.locationId}
                onChange={(e) => setForm({ ...form, locationId: e.target.value })}
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
              >
                <option value="">None</option>
                {locations.map((l) => (
                  <option key={l._id} value={l._id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Due Date *</label>
              <input
                type="date"
                required
                value={form.dueDate}
                onChange={(e) => setForm({ ...form, dueDate: e.target.value })}
                className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Due Time</label>
              <input
                type="time"
                value={form.dueTime}
                onChange={(e) => setForm({ ...form, dueTime: e.target.value })}
                className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Reminder (min before)</label>
              <input
                type="number"
                min={0}
                max={1440}
                value={form.reminderMinutesBefore}
                onChange={(e) =>
                  setForm({ ...form, reminderMinutesBefore: Number(e.target.value) })
                }
                className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono-tabular"
              />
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
              {saving
                ? 'Saving...'
                : editingTask
                  ? 'Save Changes'
                  : bulkMode
                    ? `Create ${form.assignedUserIds.length || ''} Tasks`
                    : 'Create Task'}
            </button>
          </div>
        </form>
      </GlassModal>

      {/* Task Detail & History Modal */}
      <GlassModal
        open={Boolean(detailTask)}
        onClose={() => setDetailTask(null)}
        title={detailTask?.title || 'Task Details'}
        subtitle={
          detailTask
            ? `${detailTask.taskType} · Assigned to ${detailTask.assigneeName} · Due ${detailTask.dueDate} ${detailTask.dueTime}`
            : ''
        }
      >
        {detailTask && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`px-3 py-1 rounded-full text-xs font-bold border ${STATUS_META[detailTask.status].badge}`}
              >
                {STATUS_META[detailTask.status].label}
              </span>
              <span
                className={`px-3 py-1 rounded-full text-xs font-bold border capitalize ${PRIORITY_BADGE[detailTask.priority]}`}
              >
                {detailTask.priority} priority
              </span>
              {detailTask.repeat !== 'none' && (
                <span className="px-3 py-1 rounded-full text-xs font-bold bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-400/30 capitalize">
                  Repeats {detailTask.repeat}
                </span>
              )}
              {detailTask.isOverdue && (
                <span className="px-3 py-1 rounded-full text-xs font-bold bg-rose-500 text-white">
                  Overdue
                </span>
              )}
            </div>

            {detailTask.description && (
              <p className="text-sm text-slate-700 dark:text-slate-300 bg-white/45 dark:bg-white/6 rounded-2xl p-3.5 border border-slate-900/8 dark:border-white/10">
                {detailTask.description}
              </p>
            )}

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-2xl p-3 bg-white/40 dark:bg-white/5 border border-slate-900/8 dark:border-white/10">
                <div className="text-slate-500">Customer</div>
                <div className="font-bold mt-0.5">{detailTask.customerName || '—'}</div>
              </div>
              <div className="rounded-2xl p-3 bg-white/40 dark:bg-white/5 border border-slate-900/8 dark:border-white/10">
                <div className="text-slate-500">Location</div>
                <div className="font-bold mt-0.5">{detailTask.locationName || '—'}</div>
              </div>
            </div>

            {detailTask.completionNote && (
              <div className="rounded-2xl p-3.5 bg-emerald-500/10 border border-emerald-500/25 text-xs space-y-2">
                <div className="font-bold text-emerald-700 dark:text-emerald-300">
                  Completion Note
                </div>
                <p className="text-slate-700 dark:text-slate-200">{detailTask.completionNote}</p>
                {detailTask.completionPhotoUrl && (
                  <img
                    src={detailTask.completionPhotoUrl}
                    alt="Task completion proof"
                    className="rounded-xl max-h-48 object-cover border border-white/20"
                  />
                )}
              </div>
            )}

            {/* History Log */}
            <div className="space-y-2">
              <div className="text-xs font-bold flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                <History className="w-3.5 h-3.5 text-indigo-500" />
                Task Activity History
              </div>
              <div className="space-y-2">
                {detailTask.history.map((h, i) => (
                  <div
                    key={i}
                    className="rounded-xl px-3.5 py-2.5 bg-white/45 dark:bg-white/6 border border-slate-900/8 dark:border-white/10 text-xs flex items-start justify-between gap-3"
                  >
                    <div>
                      <span className="font-bold capitalize text-indigo-600 dark:text-indigo-300">
                        {h.action}
                      </span>{' '}
                      by <span className="font-semibold">{h.actorName}</span>
                      {h.note && <div className="text-slate-600 dark:text-slate-400 mt-0.5">{h.note}</div>}
                    </div>
                    <span className="font-mono-tabular text-[11px] text-slate-500 shrink-0">
                      {h.at.slice(0, 10)} {formatTimeInTz(h.at, company?.timezone || 'Asia/Kolkata')}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-900/10 dark:border-white/12">
              {can('tasks', 'edit') &&
                detailTask.status !== 'completed' &&
                detailTask.status !== 'cancelled' && (
                  <>
                    <button
                      type="button"
                      onClick={() => handleCancelTask(detailTask)}
                      className="btn-secondary-glass rounded-full px-4 py-2 text-xs font-semibold text-rose-600 dark:text-rose-400 cursor-pointer"
                    >
                      Cancel Task
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const target = detailTask;
                        setDetailTask(null);
                        openEdit(target);
                      }}
                      className="btn-primary-glass rounded-full px-5 py-2 text-xs font-bold cursor-pointer"
                    >
                      Edit Task
                    </button>
                  </>
                )}
            </div>
          </div>
        )}
      </GlassModal>
    </div>
  );
}

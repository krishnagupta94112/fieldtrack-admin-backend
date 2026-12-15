import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/store';
import {
  recordAuditLog,
  requireAdminPanelAccess,
  requireAuth,
  requirePermission,
} from '../middleware/auth';
import {
  checkAndNotifyOverdueTasks,
  notifyUsers,
} from '../services/phase2Helpers';
import { emitRealtimeEvent } from '../services/realtimeEvents';
import { formatDateInTimezone } from '../utils/geo';
import { getAccessibleUserIds } from '../utils/permissions';
import { parseCustomerCsv, toCsvString } from '../utils/phase2';

export const tasksCustomersLocationsRouter = Router();

tasksCustomersLocationsRouter.use(requireAuth, requireAdminPanelAccess);

// =====================================================================
// 1. TASKS (Admin + Manager Subtree Scoped)
// =====================================================================

const createTaskSchema = z.object({
  title: z.string().trim().min(2).max(160),
  description: z.string().trim().max(1000).optional().default(''),
  taskType: z.string().trim().min(1).max(60).optional().default('visit'),
  assignedTo: z.string().trim().min(1).optional(),
  assignedToIds: z.array(z.string().trim().min(1)).optional(),
  customerId: z.string().nullable().optional().default(null),
  locationId: z.string().nullable().optional().default(null),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dueTime: z.string().regex(/^\d{2}:\d{2}$/).optional().default('17:00'),
  reminderMinutesBefore: z.number().int().min(0).max(1440).optional().default(30),
  repeat: z.enum(['none', 'daily', 'weekly', 'monthly']).optional().default('none'),
  priority: z.enum(['low', 'medium', 'high']).optional().default('medium'),
});

const updateTaskSchema = z.object({
  title: z.string().trim().min(2).max(160).optional(),
  description: z.string().trim().max(1000).optional(),
  taskType: z.string().trim().min(1).max(60).optional(),
  assignedTo: z.string().trim().min(1).optional(),
  customerId: z.string().nullable().optional(),
  locationId: z.string().nullable().optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  dueTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  reminderMinutesBefore: z.number().int().min(0).max(1440).optional(),
  repeat: z.enum(['none', 'daily', 'weekly', 'monthly']).optional(),
  priority: z.enum(['low', 'medium', 'high']).optional(),
  status: z.enum(['pending', 'in-progress', 'completed', 'cancelled']).optional(),
});

tasksCustomersLocationsRouter.get('/tasks', requirePermission('tasks', 'view'), async (req, res) => {
  const companyId = req.auth!.companyId;
  const company = await db.findById('companies', companyId);
  const timezone = company?.timezone ?? 'Asia/Kolkata';
  await checkAndNotifyOverdueTasks(companyId, timezone);

  const companyUsers = await db.find('users', (u) => u.companyId === companyId);
  const accessibleIds = getAccessibleUserIds(req.auth!, companyUsers);
  const userMap = new Map(companyUsers.map((u) => [u._id, u]));

  const customers = await db.find('customers', (c) => c.companyId === companyId);
  const customerMap = new Map(customers.map((c) => [c._id, c]));

  const locations = await db.find('locations', (l) => l.companyId === companyId);
  const locationMap = new Map(locations.map((l) => [l._id, l]));

  let tasks = await db.find(
    'tasks',
    (t) => t.companyId === companyId && accessibleIds.has(t.assignedTo)
  );

  const search = String(req.query.search ?? '').trim().toLowerCase();
  const status = String(req.query.status ?? '').trim();
  const priority = String(req.query.priority ?? '').trim();
  const assignee = String(req.query.assignee ?? '').trim();
  const dueDate = String(req.query.dueDate ?? '').trim();
  const taskType = String(req.query.taskType ?? '').trim();

  if (status) tasks = tasks.filter((t) => t.status === status);
  if (priority) tasks = tasks.filter((t) => t.priority === priority);
  if (assignee) tasks = tasks.filter((t) => t.assignedTo === assignee);
  if (dueDate) tasks = tasks.filter((t) => t.dueDate === dueDate);
  if (taskType) tasks = tasks.filter((t) => t.taskType === taskType);
  if (search) {
    tasks = tasks.filter((t) => {
      const assigneeName = userMap.get(t.assignedTo)?.name ?? '';
      const custName = t.customerId ? customerMap.get(t.customerId)?.name ?? '' : '';
      return (
        t.title.toLowerCase().includes(search) ||
        t.description.toLowerCase().includes(search) ||
        assigneeName.toLowerCase().includes(search) ||
        custName.toLowerCase().includes(search)
      );
    });
  }

  tasks.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || b.createdAt.localeCompare(a.createdAt));

  const todayStr = formatDateInTimezone(new Date(), timezone);
  const enriched = tasks.map((t) => ({
    ...t,
    assigneeName: userMap.get(t.assignedTo)?.name ?? 'Unknown',
    assignedByName: userMap.get(t.assignedBy)?.name ?? 'System',
    customerName: t.customerId ? customerMap.get(t.customerId)?.name ?? null : null,
    locationName: t.locationId ? locationMap.get(t.locationId)?.name ?? null : null,
    isOverdue: (t.status === 'pending' || t.status === 'in-progress') && t.dueDate < todayStr,
  }));

  res.json({
    data: enriched,
    taskTypes: [
      'visit',
      'meeting',
      'delivery',
      'service',
      'other',
      ...(company?.customTaskTypes ?? []),
    ],
  });
});

tasksCustomersLocationsRouter.post('/tasks', requirePermission('tasks', 'create'), async (req, res) => {
  const parsed = createTaskSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid task payload', details: parsed.error.flatten() });
    return;
  }

  const companyId = req.auth!.companyId;
  const companyUsers = await db.find('users', (u) => u.companyId === companyId && u.status === 'active');
  const accessibleIds = getAccessibleUserIds(req.auth!, companyUsers);

  const targetIds = Array.from(
    new Set(
      parsed.data.assignedToIds && parsed.data.assignedToIds.length > 0
        ? parsed.data.assignedToIds
        : parsed.data.assignedTo
          ? [parsed.data.assignedTo]
          : []
    )
  );

  if (targetIds.length === 0) {
    res.status(400).json({ error: 'At least one assignee is required.' });
    return;
  }

  for (const uid of targetIds) {
    if (!accessibleIds.has(uid)) {
      res.status(403).json({ error: 'One or more assignees are outside your company or reporting subtree.' });
      return;
    }
  }

  // Validate customer / location ownership
  if (parsed.data.customerId) {
    const cust = await db.findById('customers', parsed.data.customerId);
    if (!cust || cust.companyId !== companyId) {
      res.status(404).json({ error: 'Selected customer not found.' });
      return;
    }
  }
  if (parsed.data.locationId) {
    const loc = await db.findById('locations', parsed.data.locationId);
    if (!loc || loc.companyId !== companyId) {
      res.status(404).json({ error: 'Selected location not found.' });
      return;
    }
  }

  const nowIso = new Date().toISOString();
  const createdTasks = [];

  for (const uid of targetIds) {
    const task = await db.insert('tasks', {
      companyId,
      title: parsed.data.title,
      description: parsed.data.description,
      taskType: parsed.data.taskType,
      assignedTo: uid,
      assignedBy: req.auth!.userId,
      customerId: parsed.data.customerId,
      locationId: parsed.data.locationId,
      dueDate: parsed.data.dueDate,
      dueTime: parsed.data.dueTime,
      reminderMinutesBefore: parsed.data.reminderMinutesBefore,
      repeat: parsed.data.repeat,
      priority: parsed.data.priority,
      status: 'pending',
      completedAt: null,
      completionNote: '',
      completionPhotoUrl: null,
      visitId: null,
      overdueNotifiedDate: null,
      history: [
        {
          at: nowIso,
          actorId: req.auth!.userId,
          actorName: req.currentUser!.name,
          action: 'created',
          note: `Assigned task due ${parsed.data.dueDate} ${parsed.data.dueTime}`,
        },
      ],
    });
    createdTasks.push(task);

    await notifyUsers(companyId, [uid], {
      type: 'task-assigned',
      title: 'New task assigned',
      body: `${req.currentUser!.name} assigned "${task.title}" (due ${task.dueDate} ${task.dueTime}).`,
      relatedId: task._id,
    });

    emitRealtimeEvent({
      entity: 'task',
      id: task._id,
      action: createdTasks.length > 1 ? 'assigned' : 'created',
      payload: {
        title: task.title,
        assignedTo: task.assignedTo,
        status: task.status,
        dueDate: task.dueDate,
        priority: task.priority,
      },
      audience: {
        companyId,
        subjectUserIds: [task.assignedTo],
        recipientUserIds: [task.assignedTo],
      },
    });
  }

  await recordAuditLog({
    companyId,
    actorId: req.auth!.userId,
    actorName: req.currentUser!.name,
    action: createdTasks.length > 1 ? 'bulk-create' : 'create',
    entity: 'task',
    entityId: createdTasks[0]._id,
    afterSummary: {
      title: parsed.data.title,
      createdCount: createdTasks.length,
      dueDate: parsed.data.dueDate,
      repeat: parsed.data.repeat,
    },
  });

  if (createdTasks.length === 1) {
    res.status(201).json({ task: createdTasks[0], createdCount: 1, tasks: createdTasks });
  } else {
    res.status(201).json({ tasks: createdTasks, createdCount: createdTasks.length });
  }
});

tasksCustomersLocationsRouter.get('/tasks/:id', requirePermission('tasks', 'view'), async (req, res) => {
  const companyId = req.auth!.companyId;
  const task = await db.findById('tasks', req.params.id);
  if (!task || task.companyId !== companyId) {
    res.status(404).json({ error: 'Task not found.' });
    return;
  }
  const companyUsers = await db.find('users', (u) => u.companyId === companyId);
  const accessibleIds = getAccessibleUserIds(req.auth!, companyUsers);
  if (!accessibleIds.has(task.assignedTo)) {
    res.status(403).json({ error: 'Task is outside your reporting scope.' });
    return;
  }
  const assignee = companyUsers.find((u) => u._id === task.assignedTo);
  const assigner = companyUsers.find((u) => u._id === task.assignedBy);
  const customer = task.customerId ? await db.findById('customers', task.customerId) : null;
  const location = task.locationId ? await db.findById('locations', task.locationId) : null;
  const visit = task.visitId ? await db.findById('visits', task.visitId) : null;

  res.json({
    task: {
      ...task,
      assigneeName: assignee?.name ?? 'Unknown',
      assignedByName: assigner?.name ?? 'System',
      customerName: customer?.name ?? null,
      locationName: location?.name ?? null,
    },
    visit,
  });
});

tasksCustomersLocationsRouter.put('/tasks/:id', requirePermission('tasks', 'edit'), async (req, res) => {
  const parsed = updateTaskSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid task update', details: parsed.error.flatten() });
    return;
  }
  const companyId = req.auth!.companyId;
  const existing = await db.findById('tasks', req.params.id);
  if (!existing || existing.companyId !== companyId) {
    res.status(404).json({ error: 'Task not found.' });
    return;
  }
  const companyUsers = await db.find('users', (u) => u.companyId === companyId);
  const accessibleIds = getAccessibleUserIds(req.auth!, companyUsers);
  if (!accessibleIds.has(existing.assignedTo)) {
    res.status(403).json({ error: 'Task is outside your reporting scope.' });
    return;
  }
  if (parsed.data.assignedTo && !accessibleIds.has(parsed.data.assignedTo)) {
    res.status(403).json({ error: 'New assignee is outside your reporting scope.' });
    return;
  }

  const nextHistory = [
    ...(existing.history ?? []),
    {
      at: new Date().toISOString(),
      actorId: req.auth!.userId,
      actorName: req.currentUser!.name,
      action: parsed.data.status && parsed.data.status !== existing.status
        ? `status -> ${parsed.data.status}`
        : 'updated',
    },
  ];

  const patch = {
    ...parsed.data,
    completedAt:
      parsed.data.status === 'completed'
        ? existing.completedAt ?? new Date().toISOString()
        : existing.completedAt,
    history: nextHistory,
  };

  const updated = await db.updateById('tasks', existing._id, patch);
  await recordAuditLog({
    companyId,
    actorId: req.auth!.userId,
    actorName: req.currentUser!.name,
    action: 'update',
    entity: 'task',
    entityId: existing._id,
    beforeSummary: { status: existing.status, priority: existing.priority, assignedTo: existing.assignedTo },
    afterSummary: { status: updated?.status, priority: updated?.priority, assignedTo: updated?.assignedTo },
  });

  const affectedAssignees = Array.from(
    new Set([existing.assignedTo, updated?.assignedTo].filter((v): v is string => Boolean(v)))
  );
  emitRealtimeEvent({
    entity: 'task',
    id: existing._id,
    action: updated?.assignedTo !== existing.assignedTo ? 'assigned' : 'updated',
    payload: {
      title: updated?.title ?? existing.title,
      assignedTo: updated?.assignedTo ?? existing.assignedTo,
      previousAssignedTo: existing.assignedTo,
      status: updated?.status ?? existing.status,
      priority: updated?.priority ?? existing.priority,
    },
    audience: {
      companyId,
      subjectUserIds: affectedAssignees,
      recipientUserIds: affectedAssignees,
    },
  });

  res.json({ task: updated });
});

tasksCustomersLocationsRouter.post('/tasks/:id/cancel', requirePermission('tasks', 'edit'), async (req, res) => {
  const companyId = req.auth!.companyId;
  const existing = await db.findById('tasks', req.params.id);
  if (!existing || existing.companyId !== companyId) {
    res.status(404).json({ error: 'Task not found.' });
    return;
  }
  const companyUsers = await db.find('users', (u) => u.companyId === companyId);
  if (!getAccessibleUserIds(req.auth!, companyUsers).has(existing.assignedTo)) {
    res.status(403).json({ error: 'Task is outside your reporting scope.' });
    return;
  }
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  const updated = await db.updateById('tasks', existing._id, {
    status: 'cancelled',
    history: [
      ...(existing.history ?? []),
      {
        at: new Date().toISOString(),
        actorId: req.auth!.userId,
        actorName: req.currentUser!.name,
        action: 'cancelled',
        note: reason || 'Cancelled by administrator',
      },
    ],
  });
  await recordAuditLog({
    companyId,
    actorId: req.auth!.userId,
    actorName: req.currentUser!.name,
    action: 'update',
    entity: 'task',
    entityId: existing._id,
    beforeSummary: { status: existing.status },
    afterSummary: { status: 'cancelled' },
  });
  emitRealtimeEvent({
    entity: 'task',
    id: existing._id,
    action: 'updated',
    payload: {
      title: existing.title,
      assignedTo: existing.assignedTo,
      status: 'cancelled',
    },
    audience: {
      companyId,
      subjectUserIds: [existing.assignedTo],
      recipientUserIds: [existing.assignedTo],
    },
  });
  res.json({ task: updated });
});

tasksCustomersLocationsRouter.delete('/tasks/:id', requirePermission('tasks', 'delete'), async (req, res) => {
  const companyId = req.auth!.companyId;
  const existing = await db.findById('tasks', req.params.id);
  if (!existing || existing.companyId !== companyId) {
    res.status(404).json({ error: 'Task not found.' });
    return;
  }
  await db.deleteById('tasks', existing._id);
  await recordAuditLog({
    companyId,
    actorId: req.auth!.userId,
    actorName: req.currentUser!.name,
    action: 'delete',
    entity: 'task',
    entityId: existing._id,
    beforeSummary: { title: existing.title },
  });
  emitRealtimeEvent({
    entity: 'task',
    id: existing._id,
    action: 'deleted',
    payload: {
      title: existing.title,
      assignedTo: existing.assignedTo,
    },
    audience: {
      companyId,
      subjectUserIds: [existing.assignedTo],
      recipientUserIds: [existing.assignedTo],
    },
  });
  res.json({ deleted: true });
});

// =====================================================================
// 2. CUSTOMERS (Light CRM)
// =====================================================================

const customerSchema = z.object({
  name: z.string().trim().min(2).max(160),
  code: z.string().trim().max(40).optional(),
  contactPerson: z.string().trim().max(120).optional().default(''),
  phone: z.string().trim().min(7).max(24),
  email: z.string().trim().email().or(z.literal('')).optional().default(''),
  address: z.string().trim().min(3).max(400),
  latitude: z.number().min(-90).max(90).nullable().optional().default(null),
  longitude: z.number().min(-180).max(180).nullable().optional().default(null),
  radiusMeters: z.number().min(30).max(5000).optional().default(150),
  assignedTo: z.string().nullable().optional().default(null),
  tags: z.array(z.string().trim().min(1).max(40)).optional().default([]),
  status: z.enum(['active', 'inactive']).optional().default('active'),
  notes: z.string().trim().max(1000).optional().default(''),
});

tasksCustomersLocationsRouter.get('/customers', requirePermission('customers', 'view'), async (req, res) => {
  const companyId = req.auth!.companyId;
  const companyUsers = await db.find('users', (u) => u.companyId === companyId);
  const accessibleIds = getAccessibleUserIds(req.auth!, companyUsers);
  const userMap = new Map(companyUsers.map((u) => [u._id, u]));

  let customers = await db.find('customers', (c) => c.companyId === companyId);
  if (req.auth!.role === 'manager') {
    customers = customers.filter((c) => !c.assignedTo || accessibleIds.has(c.assignedTo));
  }

  const search = String(req.query.search ?? '').trim().toLowerCase();
  const status = String(req.query.status ?? '').trim();
  const assignee = String(req.query.assignee ?? '').trim();
  const tag = String(req.query.tag ?? '').trim().toLowerCase();

  if (status) customers = customers.filter((c) => c.status === status);
  if (assignee === 'unassigned') {
    customers = customers.filter((c) => !c.assignedTo);
  } else if (assignee) {
    customers = customers.filter((c) => c.assignedTo === assignee);
  }
  if (tag) customers = customers.filter((c) => c.tags.some((t) => t.toLowerCase() === tag));
  if (search) {
    customers = customers.filter(
      (c) =>
        c.name.toLowerCase().includes(search) ||
        c.code.toLowerCase().includes(search) ||
        c.phone.toLowerCase().includes(search) ||
        c.contactPerson.toLowerCase().includes(search) ||
        c.address.toLowerCase().includes(search)
    );
  }

  const nowMs = Date.now();
  const day7Ms = 7 * 86_400_000;
  const day30Ms = 30 * 86_400_000;

  let visited7d = 0;
  let visited30d = 0;
  const allTags = new Set<string>();

  const enriched = customers
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((c) => {
      c.tags.forEach((t) => allTags.add(t));
      const lastMs = c.lastVisitAt ? new Date(c.lastVisitAt).getTime() : 0;
      const in7 = Boolean(lastMs && nowMs - lastMs <= day7Ms);
      const in30 = Boolean(lastMs && nowMs - lastMs <= day30Ms);
      if (in7) visited7d++;
      if (in30) visited30d++;
      return {
        ...c,
        assignedTo: c.assignedTo ?? null,
        assignedUserId: c.assignedTo ?? null,
        unassigned: !c.assignedTo,
        assignmentStatus: c.assignedTo ? ('assigned' as const) : ('unassigned' as const),
        assignedToName: c.assignedTo ? userMap.get(c.assignedTo)?.name ?? null : null,
        visitedLast7Days: in7,
        visitedLast30Days: in30,
      };
    });

  res.json({
    data: enriched,
    tags: Array.from(allTags).sort(),
    coverage: {
      total: enriched.length,
      visitedLast7Days: visited7d,
      visitedLast30Days: visited30d,
      coverage7dPercent: enriched.length > 0 ? Math.round((visited7d / enriched.length) * 100) : 0,
      coverage30dPercent: enriched.length > 0 ? Math.round((visited30d / enriched.length) * 100) : 0,
    },
  });
});

tasksCustomersLocationsRouter.get('/customers/export.csv', requirePermission('customers', 'export'), async (req, res) => {
  const companyId = req.auth!.companyId;
  const companyUsers = await db.find('users', (u) => u.companyId === companyId);
  const accessibleIds = getAccessibleUserIds(req.auth!, companyUsers);
  const userMap = new Map(companyUsers.map((u) => [u._id, u]));

  let customers = await db.find('customers', (c) => c.companyId === companyId);
  if (req.auth!.role === 'manager') {
    customers = customers.filter((c) => !c.assignedTo || accessibleIds.has(c.assignedTo));
  }

  const csv = toCsvString(
    [
      'Code',
      'Name',
      'Contact Person',
      'Phone',
      'Email',
      'Address',
      'Latitude',
      'Longitude',
      'Radius (m)',
      'Assigned Employee',
      'Tags',
      'Status',
      'Total Visits',
      'Last Visit At',
    ],
    customers.map((c) => [
      c.code,
      c.name,
      c.contactPerson,
      c.phone,
      c.email,
      c.address,
      c.latitude ?? '',
      c.longitude ?? '',
      c.radiusMeters,
      c.assignedTo ? userMap.get(c.assignedTo)?.name ?? '' : '',
      c.tags.join('; '),
      c.status,
      c.totalVisits,
      c.lastVisitAt ?? '',
    ])
  );

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="fieldtrack-customers.csv"');
  res.send(csv);
});

tasksCustomersLocationsRouter.post('/customers/import-csv', requirePermission('customers', 'create'), async (req, res) => {
  const csvText = typeof req.body?.csvText === 'string' ? req.body.csvText : '';
  if (!csvText.trim()) {
    res.status(400).json({ error: 'csvText is required.' });
    return;
  }

  const companyId = req.auth!.companyId;
  const parsed = parseCustomerCsv(csvText);
  const existingCustomers = await db.find('customers', (c) => c.companyId === companyId);
  const existingCodes = new Set(existingCustomers.map((c) => c.code.toUpperCase()));

  const companyUsers = await db.find('users', (u) => u.companyId === companyId && u.status === 'active');
  const accessibleIds = getAccessibleUserIds(req.auth!, companyUsers);
  const normalizePhone = (p: string) => p.replace(/[^0-9]/g, '').slice(-10);
  const userByPhone = new Map<string, string>();
  for (const u of companyUsers) {
    if (accessibleIds.has(u._id)) {
      userByPhone.set(normalizePhone(u.phone), u._id);
    }
  }

  const imported = [];
  const errors = [...parsed.errors];
  let seq = existingCustomers.length + 1;

  for (const row of parsed.validRows) {
    let code = row.code.trim().toUpperCase();
    if (!code) {
      do {
        code = `CUST-${String(seq++).padStart(4, '0')}`;
      } while (existingCodes.has(code));
    } else if (existingCodes.has(code)) {
      errors.push({
        rowNumber: row.rowNumber,
        raw: row.name,
        error: `Duplicate customer code "${code}".`,
      });
      continue;
    }

    let assignedTo: string | null = null;
    if (row.assignedEmployeePhone) {
      const matched = userByPhone.get(normalizePhone(row.assignedEmployeePhone));
      if (!matched) {
        errors.push({
          rowNumber: row.rowNumber,
          raw: row.name,
          error: `No active employee found matching phone "${row.assignedEmployeePhone}".`,
        });
        continue;
      }
      assignedTo = matched;
    }

    existingCodes.add(code);
    const created = await db.insert('customers', {
      companyId,
      name: row.name,
      code,
      contactPerson: row.contactPerson,
      phone: row.phone,
      email: row.email,
      address: row.address,
      latitude: row.latitude,
      longitude: row.longitude,
      radiusMeters: row.radiusMeters,
      assignedTo,
      tags: row.tags,
      status: 'active',
      notes: row.notes,
      lastVisitAt: null,
      totalVisits: 0,
    });
    imported.push(created);
  }

  await recordAuditLog({
    companyId,
    actorId: req.auth!.userId,
    actorName: req.currentUser!.name,
    action: 'import',
    entity: 'customer',
    entityId: imported[0]?._id ?? 'csv-import',
    afterSummary: { importedCount: imported.length, errorCount: errors.length },
  });

  if (imported.length > 0) {
    emitRealtimeEvent({
      entity: 'customer',
      id: imported[0]._id,
      action: 'imported',
      payload: { importedCount: imported.length },
      audience: {
        companyId,
        companyWide: true,
      },
    });
  }

  res.status(201).json({
    importedCount: imported.length,
    errorCount: errors.length,
    imported,
    errors,
  });
});

tasksCustomersLocationsRouter.post('/customers', requirePermission('customers', 'create'), async (req, res) => {
  const parsed = customerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid customer payload', details: parsed.error.flatten() });
    return;
  }

  const companyId = req.auth!.companyId;
  const existingCustomers = await db.find('customers', (c) => c.companyId === companyId);
  const existingCodes = new Set(existingCustomers.map((c) => c.code.toUpperCase()));
  let code = (parsed.data.code?.trim() || '').toUpperCase();
  if (!code) {
    let seq = existingCustomers.length + 1;
    do {
      code = `CUST-${String(seq++).padStart(4, '0')}`;
    } while (existingCodes.has(code));
  } else if (existingCodes.has(code)) {
    res.status(409).json({ error: `Customer code "${code}" already exists in your company.` });
    return;
  }

  if (parsed.data.assignedTo) {
    const companyUsers = await db.find('users', (u) => u.companyId === companyId);
    if (!getAccessibleUserIds(req.auth!, companyUsers).has(parsed.data.assignedTo)) {
      res.status(403).json({ error: 'Assigned employee is outside your reporting scope.' });
      return;
    }
  }

  const created = await db.insert('customers', {
    companyId,
    name: parsed.data.name,
    code,
    contactPerson: parsed.data.contactPerson,
    phone: parsed.data.phone,
    email: parsed.data.email,
    address: parsed.data.address,
    latitude: parsed.data.latitude,
    longitude: parsed.data.longitude,
    radiusMeters: parsed.data.radiusMeters,
    assignedTo: parsed.data.assignedTo,
    tags: parsed.data.tags,
    status: parsed.data.status,
    notes: parsed.data.notes,
    lastVisitAt: null,
    totalVisits: 0,
  });

  await recordAuditLog({
    companyId,
    actorId: req.auth!.userId,
    actorName: req.currentUser!.name,
    action: 'create',
    entity: 'customer',
    entityId: created._id,
    afterSummary: { name: created.name, code: created.code },
  });

  emitRealtimeEvent({
    entity: 'customer',
    id: created._id,
    action: 'created',
    payload: {
      name: created.name,
      code: created.code,
      assignedTo: created.assignedTo ?? null,
      assignedUserId: created.assignedTo ?? null,
      unassigned: !created.assignedTo,
    },
    audience: {
      companyId,
      companyWide: !created.assignedTo,
      subjectUserIds: created.assignedTo ? [created.assignedTo] : [],
      recipientUserIds: created.assignedTo ? [created.assignedTo] : [],
    },
  });

  res.status(201).json({
    customer: {
      ...created,
      assignedTo: created.assignedTo ?? null,
      assignedUserId: created.assignedTo ?? null,
      unassigned: !created.assignedTo,
      assignmentStatus: created.assignedTo ? 'assigned' : 'unassigned',
    },
  });
});

tasksCustomersLocationsRouter.get('/customers/:id', requirePermission('customers', 'view'), async (req, res) => {
  const companyId = req.auth!.companyId;
  const customer = await db.findById('customers', req.params.id);
  if (!customer || customer.companyId !== companyId) {
    res.status(404).json({ error: 'Customer not found.' });
    return;
  }
  const companyUsers = await db.find('users', (u) => u.companyId === companyId);
  const accessibleIds = getAccessibleUserIds(req.auth!, companyUsers);
  if (req.auth!.role === 'manager' && customer.assignedTo && !accessibleIds.has(customer.assignedTo)) {
    res.status(403).json({ error: 'Customer is outside your reporting scope.' });
    return;
  }
  const userMap = new Map(companyUsers.map((u) => [u._id, u]));

  const visits = await db.find(
    'visits',
    (v) =>
      v.companyId === companyId &&
      (v.customerId === customer._id ||
        v.customerName.toLowerCase() === customer.name.toLowerCase())
  );
  visits.sort((a, b) => new Date(b.checkinTime).getTime() - new Date(a.checkinTime).getTime());

  res.json({
    customer: {
      ...customer,
      assignedTo: customer.assignedTo ?? null,
      assignedUserId: customer.assignedTo ?? null,
      unassigned: !customer.assignedTo,
      assignmentStatus: customer.assignedTo ? 'assigned' : 'unassigned',
      assignedToName: customer.assignedTo ? userMap.get(customer.assignedTo)?.name ?? null : null,
    },
    visits: visits.map((v) => ({
      ...v,
      employeeName: userMap.get(v.userId)?.name ?? 'Unknown',
    })),
  });
});

tasksCustomersLocationsRouter.put('/customers/:id', requirePermission('customers', 'edit'), async (req, res) => {
  const parsed = customerSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid customer update', details: parsed.error.flatten() });
    return;
  }
  const companyId = req.auth!.companyId;
  const existing = await db.findById('customers', req.params.id);
  if (!existing || existing.companyId !== companyId) {
    res.status(404).json({ error: 'Customer not found.' });
    return;
  }
  const companyUsers = await db.find('users', (u) => u.companyId === companyId);
  const accessibleIds = getAccessibleUserIds(req.auth!, companyUsers);
  if (req.auth!.role === 'manager' && existing.assignedTo && !accessibleIds.has(existing.assignedTo)) {
    res.status(403).json({ error: 'Customer is outside your reporting scope.' });
    return;
  }

  if (parsed.data.assignedTo !== undefined && parsed.data.assignedTo !== null) {
    const targetUser = companyUsers.find((u) => u._id === parsed.data.assignedTo);
    if (!targetUser) {
      res.status(400).json({ error: 'Assigned employee not found in this company.' });
      return;
    }
    if (!accessibleIds.has(targetUser._id)) {
      res.status(403).json({ error: 'Assigned employee is outside your reporting scope.' });
      return;
    }
  }

  const patch = { ...parsed.data };
  if (patch.code !== undefined) {
    const trimmedCode = patch.code.trim().toUpperCase();
    if (trimmedCode) {
      const companyCustomers = await db.find('customers', (c) => c.companyId === companyId);
      if (
        companyCustomers.some(
          (c) => c._id !== existing._id && c.code.toUpperCase() === trimmedCode
        )
      ) {
        res.status(409).json({ error: `Customer code "${trimmedCode}" already exists in your company.` });
        return;
      }
      patch.code = trimmedCode;
    } else {
      delete patch.code;
    }
  }

  const updated = await db.updateById('customers', existing._id, patch);
  await recordAuditLog({
    companyId,
    actorId: req.auth!.userId,
    actorName: req.currentUser!.name,
    action: 'update',
    entity: 'customer',
    entityId: existing._id,
    beforeSummary: { name: existing.name, status: existing.status, assignedTo: existing.assignedTo },
    afterSummary: { name: updated?.name, status: updated?.status, assignedTo: updated?.assignedTo },
  });
  const prevAssigned = existing.assignedTo ?? null;
  const nextAssigned = updated?.assignedTo ?? null;
  const assignmentChanged = prevAssigned !== nextAssigned;
  const custAction = assignmentChanged ? (nextAssigned ? 'assigned' : 'unassigned') : 'updated';
  const affectedUsers = Array.from(
    new Set([prevAssigned, nextAssigned].filter((v): v is string => Boolean(v)))
  );

  emitRealtimeEvent({
    entity: 'customer',
    id: existing._id,
    action: custAction,
    payload: {
      name: updated?.name ?? existing.name,
      code: updated?.code ?? existing.code,
      assignedTo: nextAssigned,
      assignedUserId: nextAssigned,
      previousAssignedTo: prevAssigned,
      unassigned: !nextAssigned,
      status: updated?.status ?? existing.status,
    },
    audience: {
      companyId,
      companyWide: !prevAssigned || !nextAssigned,
      subjectUserIds: affectedUsers,
      recipientUserIds: affectedUsers,
    },
  });

  res.json({
    customer: updated
      ? {
          ...updated,
          assignedTo: updated.assignedTo ?? null,
          assignedUserId: updated.assignedTo ?? null,
          unassigned: !updated.assignedTo,
          assignmentStatus: updated.assignedTo ? 'assigned' : 'unassigned',
        }
      : null,
  });
});

tasksCustomersLocationsRouter.delete('/customers/:id', requirePermission('customers', 'delete'), async (req, res) => {
  const companyId = req.auth!.companyId;
  const existing = await db.findById('customers', req.params.id);
  if (!existing || existing.companyId !== companyId) {
    res.status(404).json({ error: 'Customer not found.' });
    return;
  }
  await db.deleteById('customers', existing._id);
  await recordAuditLog({
    companyId,
    actorId: req.auth!.userId,
    actorName: req.currentUser!.name,
    action: 'delete',
    entity: 'customer',
    entityId: existing._id,
    beforeSummary: { name: existing.name, code: existing.code },
  });
  emitRealtimeEvent({
    entity: 'customer',
    id: existing._id,
    action: 'deleted',
    payload: {
      name: existing.name,
      code: existing.code,
      assignedTo: existing.assignedTo ?? null,
    },
    audience: {
      companyId,
      companyWide: !existing.assignedTo,
      subjectUserIds: existing.assignedTo ? [existing.assignedTo] : [],
      recipientUserIds: existing.assignedTo ? [existing.assignedTo] : [],
    },
  });
  res.json({ deleted: true });
});

// =====================================================================
// 3. LOCATIONS (Named Geofence Sites)
// =====================================================================

const locationSchema = z.object({
  name: z.string().trim().min(2).max(160),
  address: z.string().trim().max(400).optional().default(''),
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
  radiusMeters: z.number().finite().min(20).max(20000).optional().default(100),
  assignedUserIds: z.array(z.string()).optional().default([]),
  notes: z.string().trim().max(600).optional().default(''),
  status: z.enum(['active', 'inactive']).optional().default('active'),
});

tasksCustomersLocationsRouter.get('/locations', requirePermission('locations', 'view'), async (req, res) => {
  const companyId = req.auth!.companyId;
  const companyUsers = await db.find('users', (u) => u.companyId === companyId);
  const accessibleIds = getAccessibleUserIds(req.auth!, companyUsers);
  const userMap = new Map(companyUsers.map((u) => [u._id, u.name]));

  const locations = await db.find('locations', (l) => l.companyId === companyId);
  const filtered =
    req.auth!.role === 'manager'
      ? locations.filter(
          (l) => l.assignedUserIds.length === 0 || l.assignedUserIds.some((id) => accessibleIds.has(id))
        )
      : locations;

  res.json({
    data: filtered.map((l) => ({
      ...l,
      assignedUsers: l.assignedUserIds
        .filter((id) => userMap.has(id))
        .map((id) => ({ _id: id, name: userMap.get(id)! })),
    })),
  });
});

tasksCustomersLocationsRouter.post('/locations', requirePermission('locations', 'create'), async (req, res) => {
  const parsed = locationSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid location payload', details: parsed.error.flatten() });
    return;
  }
  const companyId = req.auth!.companyId;
  const companyUsers = await db.find('users', (u) => u.companyId === companyId);
  const validUserIds = new Set(companyUsers.map((u) => u._id));
  const assignedUserIds = parsed.data.assignedUserIds.filter((id) => validUserIds.has(id));

  const created = await db.insert('locations', {
    companyId,
    ...parsed.data,
    assignedUserIds,
  });

  await recordAuditLog({
    companyId,
    actorId: req.auth!.userId,
    actorName: req.currentUser!.name,
    action: 'create',
    entity: 'location',
    entityId: created._id,
    afterSummary: { name: created.name, radiusMeters: created.radiusMeters },
  });

  emitRealtimeEvent({
    entity: 'saved_location',
    id: created._id,
    action: 'created',
    payload: { name: created.name, radiusMeters: created.radiusMeters },
    audience: { companyId, companyWide: true },
  });

  res.status(201).json({ location: created });
});

tasksCustomersLocationsRouter.put('/locations/:id', requirePermission('locations', 'edit'), async (req, res) => {
  const parsed = locationSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid location update', details: parsed.error.flatten() });
    return;
  }
  const companyId = req.auth!.companyId;
  const existing = await db.findById('locations', req.params.id);
  if (!existing || existing.companyId !== companyId) {
    res.status(404).json({ error: 'Location not found.' });
    return;
  }

  let assignedUserIds = existing.assignedUserIds;
  if (parsed.data.assignedUserIds) {
    const companyUsers = await db.find('users', (u) => u.companyId === companyId);
    const validUserIds = new Set(companyUsers.map((u) => u._id));
    assignedUserIds = parsed.data.assignedUserIds.filter((id) => validUserIds.has(id));
  }

  const updated = await db.updateById('locations', existing._id, {
    ...parsed.data,
    assignedUserIds,
  });

  await recordAuditLog({
    companyId,
    actorId: req.auth!.userId,
    actorName: req.currentUser!.name,
    action: 'update',
    entity: 'location',
    entityId: existing._id,
    beforeSummary: { name: existing.name, radiusMeters: existing.radiusMeters },
    afterSummary: { name: updated?.name, radiusMeters: updated?.radiusMeters },
  });
  emitRealtimeEvent({
    entity: 'saved_location',
    id: existing._id,
    action: 'updated',
    payload: { name: updated?.name ?? existing.name, radiusMeters: updated?.radiusMeters },
    audience: { companyId, companyWide: true },
  });
  res.json({ location: updated });
});

tasksCustomersLocationsRouter.delete('/locations/:id', requirePermission('locations', 'delete'), async (req, res) => {
  const companyId = req.auth!.companyId;
  const existing = await db.findById('locations', req.params.id);
  if (!existing || existing.companyId !== companyId) {
    res.status(404).json({ error: 'Location not found.' });
    return;
  }
  await db.deleteById('locations', existing._id);
  await recordAuditLog({
    companyId,
    actorId: req.auth!.userId,
    actorName: req.currentUser!.name,
    action: 'delete',
    entity: 'location',
    entityId: existing._id,
    beforeSummary: { name: existing.name },
  });
  emitRealtimeEvent({
    entity: 'saved_location',
    id: existing._id,
    action: 'deleted',
    payload: { name: existing.name },
    audience: { companyId, companyWide: true },
  });
  res.json({ deleted: true });
});

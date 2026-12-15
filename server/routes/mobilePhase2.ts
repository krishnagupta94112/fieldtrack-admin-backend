import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/store';
import { requireAuth } from '../middleware/auth';
import {
  checkAndNotifyOverdueTasks,
  ensureDefaultLeaveTypes,
  ensureReimbursementSettings,
  ensureUserLeaveBalances,
  notifyManagersAndAdminsOfUser,
} from '../services/phase2Helpers';
import { emitRealtimeEvent } from '../services/realtimeEvents';
import {
  MAX_UPLOAD_BYTES,
  MAX_UPLOAD_MB,
  attachmentUploadMiddleware,
  formFilesUploadMiddleware,
  photoUploadMiddleware,
  storageProvider,
} from '../services/storage';
import type {
  CustomerDoc,
  GeoPoint,
  LeaveRequestDoc,
  TaskDoc,
  VehicleType,
  VisitDoc,
} from '../types';
import { formatDateInTimezone, haversineDistanceKm, isWithinGeofence } from '../utils/geo';
import { logMobileValidationRejection } from '../utils/mobileValidation';
import {
  canDeductLeaveBalance,
  computeKmReimbursement,
  computeLeaveDays,
  computeNextRepeatDate,
  getAvailableLeaveBalance,
} from '../utils/phase2';

export const mobilePhase2Router = Router();

mobilePhase2Router.use(requireAuth);

function parseOptionalLocation(body: Record<string, unknown>): GeoPoint | null {
  const raw = body.location;
  if (raw) {
    if (typeof raw === 'string') {
      try {
        const parsed = JSON.parse(raw) as { lat?: unknown; lng?: unknown; address?: unknown };
        if (Number.isFinite(Number(parsed.lat)) && Number.isFinite(Number(parsed.lng))) {
          return {
            lat: Number(parsed.lat),
            lng: Number(parsed.lng),
            address: parsed.address ? String(parsed.address) : undefined,
          };
        }
      } catch {
        return null;
      }
    } else if (typeof raw === 'object') {
      const obj = raw as { lat?: unknown; lng?: unknown; address?: unknown };
      if (Number.isFinite(Number(obj.lat)) && Number.isFinite(Number(obj.lng))) {
        return {
          lat: Number(obj.lat),
          lng: Number(obj.lng),
          address: obj.address ? String(obj.address) : undefined,
        };
      }
    }
  }
  if (body.lat !== undefined && body.lng !== undefined) {
    const lat = Number(body.lat);
    const lng = Number(body.lng);
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      return {
        lat,
        lng,
        address: body.address ? String(body.address) : undefined,
      };
    }
  }
  return null;
}

// =========================================================================
// 1. MOBILE TASKS
// =========================================================================

// GET /api/mobile/tasks
mobilePhase2Router.get('/tasks', async (req, res) => {
  const user = req.currentUser!;
  const company = await db.findById('companies', user.companyId);
  const timezone = company?.timezone ?? 'Asia/Kolkata';

  await checkAndNotifyOverdueTasks(user.companyId, timezone);

  const dateFilter = String(req.query.date ?? '').trim();
  const statusFilter = String(req.query.status ?? '').trim();
  const priorityFilter = String(req.query.priority ?? '').trim();

  const tasks = await db.find(
    'tasks',
    (t) => t.companyId === user.companyId && t.assignedTo === user._id
  );

  const customers = await db.find('customers', (c) => c.companyId === user.companyId);
  const locations = await db.find('locations', (l) => l.companyId === user.companyId);
  const custMap = new Map(customers.map((c) => [c._id, c]));
  const locMap = new Map(locations.map((l) => [l._id, l]));

  const filtered = tasks
    .filter((t) => {
      if (dateFilter && t.dueDate !== dateFilter) return false;
      if (statusFilter && t.status !== statusFilter) return false;
      if (priorityFilter && t.priority !== priorityFilter) return false;
      return true;
    })
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.dueTime.localeCompare(b.dueTime))
    .map((t) => ({
      ...t,
      customerName: t.customerId ? custMap.get(t.customerId)?.name ?? null : null,
      locationName: t.locationId ? locMap.get(t.locationId)?.name ?? null : null,
    }));

  res.json({ data: filtered });
});

// POST /api/mobile/tasks (employee creates own task if allowed)
const mobileCreateTaskSchema = z.object({
  title: z.string().trim().min(2).max(160),
  description: z.string().trim().max(1500).optional().default(''),
  taskType: z.string().trim().min(2).max(60).optional().default('visit'),
  customerId: z.string().nullable().optional().default(null),
  locationId: z.string().nullable().optional().default(null),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dueTime: z.string().regex(/^\d{2}:\d{2}$/).optional().default('17:00'),
  reminderMinutesBefore: z.coerce.number().int().min(0).max(1440).optional().default(30),
  repeat: z.enum(['none', 'daily', 'weekly', 'monthly']).optional().default('none'),
  priority: z.enum(['low', 'medium', 'high']).optional().default('medium'),
});

mobilePhase2Router.post('/tasks', async (req, res) => {
  const user = req.currentUser!;
  const company = await db.findById('companies', user.companyId);
  if (company?.featureSwitches.employeeCanCreateTasks === false) {
    res.status(403).json({ error: 'Company policy does not allow employees to create tasks.' });
    return;
  }

  const parsed = mobileCreateTaskSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid task payload', details: parsed.error.flatten() });
    return;
  }
  const d = parsed.data;

  if (d.customerId) {
    const c = await db.findById('customers', d.customerId);
    if (!c || c.companyId !== user.companyId) {
      res.status(400).json({ error: 'Invalid customerId for this company.' });
      return;
    }
  }
  if (d.locationId) {
    const l = await db.findById('locations', d.locationId);
    if (!l || l.companyId !== user.companyId) {
      res.status(400).json({ error: 'Invalid locationId for this company.' });
      return;
    }
  }

  const now = new Date().toISOString();
  const created = await db.insert('tasks', {
    companyId: user.companyId,
    title: d.title,
    description: d.description,
    taskType: d.taskType,
    assignedTo: user._id,
    assignedBy: user._id,
    customerId: d.customerId ?? null,
    locationId: d.locationId ?? null,
    dueDate: d.dueDate,
    dueTime: d.dueTime,
    reminderMinutesBefore: d.reminderMinutesBefore,
    repeat: d.repeat,
    priority: d.priority,
    status: 'pending',
    completedAt: null,
    completionNote: '',
    completionPhotoUrl: null,
    visitId: null,
    overdueNotifiedDate: null,
    history: [
      {
        at: now,
        actorId: user._id,
        actorName: user.name,
        action: 'created',
        note: 'Self-created via mobile app',
      },
    ],
  });

  emitRealtimeEvent({
    entity: 'task',
    id: created._id,
    action: 'created',
    payload: {
      title: created.title,
      assignedTo: created.assignedTo,
      status: created.status,
      dueDate: created.dueDate,
      priority: created.priority,
    },
    audience: {
      companyId: user.companyId,
      subjectUserIds: [user._id],
      recipientUserIds: [user._id],
    },
  });

  res.status(201).json({ task: created });
});

// POST /api/mobile/tasks/:id/start
mobilePhase2Router.post('/tasks/:id/start', async (req, res) => {
  const user = req.currentUser!;
  const task = await db.findById('tasks', req.params.id);
  if (!task || task.companyId !== user.companyId || task.assignedTo !== user._id) {
    res.status(404).json({ error: 'Task not found.' });
    return;
  }
  if (task.status === 'completed' || task.status === 'cancelled') {
    res.status(409).json({ error: `Cannot start a task that is already ${task.status}.` });
    return;
  }

  const updated = (await db.updateById('tasks', task._id, {
    status: 'in-progress',
    history: [
      ...task.history,
      {
        at: new Date().toISOString(),
        actorId: user._id,
        actorName: user.name,
        action: 'started',
        note: 'Marked in-progress',
      },
    ],
  }))!;

  emitRealtimeEvent({
    entity: 'task',
    id: updated._id,
    action: 'started',
    payload: {
      title: updated.title,
      assignedTo: updated.assignedTo,
      status: updated.status,
    },
    audience: {
      companyId: user.companyId,
      subjectUserIds: [user._id],
      recipientUserIds: [user._id],
    },
  });

  res.json({ task: updated });
});

// POST /api/mobile/tasks/:id/complete
mobilePhase2Router.post(
  '/tasks/:id/complete',
  photoUploadMiddleware.single('photo'),
  async (req, res) => {
    const user = req.currentUser!;
    const task = await db.findById('tasks', req.params.id);
    if (!task || task.companyId !== user.companyId || task.assignedTo !== user._id) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    if (task.status === 'completed') {
      res.status(409).json({ error: 'Task is already completed.' });
      return;
    }
    if (task.status === 'cancelled') {
      res.status(409).json({ error: 'Cancelled task cannot be completed.' });
      return;
    }

    const note = String(req.body.completionNote ?? req.body.note ?? '').trim().slice(0, 1500);
    const location = parseOptionalLocation(req.body as Record<string, unknown>);
    const now = new Date().toISOString();

    let completionPhotoUrl = task.completionPhotoUrl;
    if (req.file) {
      const stored = await storageProvider.saveBuffer(
        req.file.buffer,
        req.file.originalname,
        req.file.mimetype,
        'task'
      );
      completionPhotoUrl = stored.publicUrl;
    }

    // If linked to a customer or location, create or close an associated Visit when AttendanceDay exists
    let linkedVisit: VisitDoc | null = null;
    let visitId = task.visitId;
    if (task.customerId || task.locationId) {
      const company = await db.findById('companies', user.companyId);
      const timezone = company?.timezone ?? 'Asia/Kolkata';
      const todayStr = formatDateInTimezone(now, timezone);
      const day = await db.findOne(
        'attendanceDays',
        (d) => d.companyId === user.companyId && d.userId === user._id && d.date === todayStr
      );

      if (day && day.inTime) {
        const customer = task.customerId ? await db.findById('customers', task.customerId) : null;
        const savedLoc = task.locationId ? await db.findById('locations', task.locationId) : null;

        // Check for an ongoing visit linked to this task or customer
        const ongoing = await db.findOne(
          'visits',
          (v) =>
            v.companyId === user.companyId &&
            v.userId === user._id &&
            v.attendanceDayId === day._id &&
            v.status === 'ongoing' &&
            (v.taskId === task._id || (Boolean(task.customerId) && v.customerId === task.customerId))
        );

        if (ongoing) {
          const durationMinutes = Math.max(
            1,
            Math.round((new Date(now).getTime() - new Date(ongoing.checkinTime).getTime()) / 60_000)
          );
          linkedVisit = (await db.updateById('visits', ongoing._id, {
            checkoutTime: now,
            checkoutLocation: location ?? ongoing.checkinLocation,
            notes: note || ongoing.notes,
            photoUrl: completionPhotoUrl ?? ongoing.photoUrl,
            taskId: task._id,
            status: 'completed',
            durationMinutes,
          }))!;
          visitId = linkedVisit._id;
        } else if (location) {
          let geofenceFlagged = false;
          let geofenceDistanceMeters: number | null = null;
          if (customer && customer.latitude !== null && customer.longitude !== null) {
            const check = isWithinGeofence(
              location,
              { lat: customer.latitude, lng: customer.longitude },
              customer.radiusMeters || 150
            );
            geofenceDistanceMeters = check.distanceMeters;
            if (!check.within) {
              geofenceFlagged = true;
            }
          }

          const prevVisits = await db.find(
            'visits',
            (v) => v.companyId === user.companyId && v.attendanceDayId === day._id
          );
          prevVisits.sort(
            (a, b) => new Date(a.checkinTime).getTime() - new Date(b.checkinTime).getTime()
          );
          const prevCoord =
            prevVisits.length > 0
              ? prevVisits[prevVisits.length - 1].checkinLocation
              : day.inLocation ?? location;
          const distanceFromPreviousKm =
            Math.round(
              haversineDistanceKm(prevCoord.lat, prevCoord.lng, location.lat, location.lng) * 100
            ) / 100;

          const eventType =
            task.taskType === 'meeting' ||
            task.taskType === 'delivery' ||
            task.taskType === 'service'
              ? task.taskType
              : 'visit';

          linkedVisit = await db.insert('visits', {
            companyId: user.companyId,
            userId: user._id,
            attendanceDayId: day._id,
            customerId: customer?._id ?? null,
            locationId: savedLoc?._id ?? null,
            taskId: task._id,
            customerName: customer?.name ?? savedLoc?.name ?? task.title,
            checkinTime: now,
            checkinLocation: location,
            checkoutTime: now,
            checkoutLocation: location,
            eventType,
            peopleMetCount: 1,
            notes: note || `Completed task: ${task.title}`,
            photoUrl: completionPhotoUrl,
            status: 'completed',
            durationMinutes: 15,
            distanceFromPreviousKm,
            geofenceFlagged,
            geofenceDistanceMeters,
            approvalStatus: 'not-required',
            approvedBy: null,
          });
          visitId = linkedVisit._id;

          await db.updateById('attendanceDays', day._id, {
            checkinCount: prevVisits.length + 1,
          });
        }

        if (customer && linkedVisit) {
          await db.updateById('customers', customer._id, {
            lastVisitAt: now,
            totalVisits: (customer.totalVisits ?? 0) + 1,
          });
        }
      }
    }

    const completedTask = (await db.updateById('tasks', task._id, {
      status: 'completed',
      completedAt: now,
      completionNote: note,
      completionPhotoUrl,
      visitId,
      history: [
        ...task.history,
        {
          at: now,
          actorId: user._id,
          actorName: user.name,
          action: 'completed',
          note: note || 'Completed via mobile app',
        },
      ],
    }))!;

    // Spawn next repeating occurrence if repeat !== 'none'
    let nextOccurrence: TaskDoc | null = null;
    if (task.repeat !== 'none') {
      const nextDueDate = computeNextRepeatDate(task.dueDate, task.repeat);
      if (nextDueDate) {
        nextOccurrence = await db.insert('tasks', {
          companyId: task.companyId,
          title: task.title,
          description: task.description,
          taskType: task.taskType,
          assignedTo: task.assignedTo,
          assignedBy: task.assignedBy,
          customerId: task.customerId,
          locationId: task.locationId,
          dueDate: nextDueDate,
          dueTime: task.dueTime,
          reminderMinutesBefore: task.reminderMinutesBefore,
          repeat: task.repeat,
          priority: task.priority,
          status: 'pending',
          completedAt: null,
          completionNote: '',
          completionPhotoUrl: null,
          visitId: null,
          overdueNotifiedDate: null,
          history: [
            {
              at: now,
              actorId: user._id,
              actorName: 'FieldTrack Repeat Scheduler',
              action: 'created',
              note: `Auto-generated (${task.repeat}) upon completion of task ${task._id}`,
            },
          ],
        });
      }
    }

    await notifyManagersAndAdminsOfUser(user.companyId, user, {
      type: 'task-completed',
      title: 'Task completed',
      body: `${user.name} completed "${task.title}"${note ? `: ${note.slice(0, 80)}` : ''}.`,
      relatedId: completedTask._id,
    });

    emitRealtimeEvent({
      entity: 'task',
      id: completedTask._id,
      action: 'completed',
      payload: {
        title: completedTask.title,
        assignedTo: completedTask.assignedTo,
        status: completedTask.status,
        completedAt: completedTask.completedAt,
        nextOccurrenceId: nextOccurrence?._id ?? null,
        visitId: linkedVisit?._id ?? null,
      },
      audience: {
        companyId: user.companyId,
        subjectUserIds: [user._id],
        recipientUserIds: [user._id],
      },
    });

    res.json({
      task: completedTask,
      nextOccurrence,
      visit: linkedVisit,
    });
  }
);

// =========================================================================
// 2. MOBILE CUSTOMERS & LOCATIONS
// =========================================================================

function formatMobileCustomer(c: CustomerDoc) {
  return {
    ...c,
    assignedTo: c.assignedTo ?? null,
    assignedUserId: c.assignedTo ?? null,
    unassigned: !c.assignedTo,
    assignmentStatus: c.assignedTo ? ('assigned' as const) : ('unassigned' as const),
  };
}

// GET /api/mobile/customers
mobilePhase2Router.get('/customers', async (req, res) => {
  const user = req.currentUser!;
  const mineOnly = String(req.query.mine ?? 'false') === 'true';
  const unassignedOnly = String(req.query.unassigned ?? 'false') === 'true';
  const search = String(req.query.search ?? '').trim().toLowerCase();
  const tag = String(req.query.tag ?? '').trim().toLowerCase();

  const customers = await db.find(
    'customers',
    (c) => c.companyId === user.companyId && c.status === 'active'
  );

  const filtered = customers
    .filter((c) => {
      const isUnassigned = !c.assignedTo;
      const isMine = c.assignedTo === user._id;
      // Strict assignment visibility: only customers assigned to this user OR unassigned in the same company
      if (!isUnassigned && !isMine) return false;
      if (mineOnly && !isMine) return false;
      if (unassignedOnly && !isUnassigned) return false;
      if (tag && !c.tags.some((t) => t.toLowerCase() === tag)) return false;
      if (search) {
        const hay = `${c.name} ${c.code} ${c.contactPerson} ${c.phone} ${c.address}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  res.json({ data: filtered.map(formatMobileCustomer) });
});

// POST /api/mobile/customers
const mobileCustomerSchema = z.object({
  name: z.string().trim().min(2).max(160),
  code: z.string().trim().max(40).optional().default(''),
  contactPerson: z.string().trim().max(120).optional().default(''),
  phone: z.string().trim().min(7).max(24),
  email: z.string().trim().email().or(z.literal('')).optional().default(''),
  address: z.string().trim().min(3).max(300),
  latitude: z.number().min(-90).max(90).nullable().optional().default(null),
  longitude: z.number().min(-180).max(180).nullable().optional().default(null),
  radiusMeters: z.number().min(30).max(5000).optional().default(150),
  tags: z.array(z.string().trim().max(40)).optional().default([]),
  notes: z.string().trim().max(1000).optional().default(''),
});

mobilePhase2Router.post('/customers', async (req, res) => {
  const user = req.currentUser!;
  const company = await db.findById('companies', user.companyId);
  if (company?.featureSwitches.employeeCanAddCustomers === false) {
    res.status(403).json({ error: 'Company policy does not allow employees to add customers.' });
    return;
  }

  const parsed = mobileCustomerSchema.safeParse(req.body);
  if (!parsed.success) {
    const flattened = parsed.error.flatten();
    logMobileValidationRejection({
      endpoint: '/api/mobile/customers',
      userId: user._id,
      details: flattened,
    });
    res.status(400).json({ error: 'Invalid customer payload', details: flattened });
    return;
  }

  const companyCustomers = await db.find('customers', (c) => c.companyId === user.companyId);
  const existingCodes = new Set(companyCustomers.map((c) => c.code.toLowerCase()));
  let code = parsed.data.code.trim().toUpperCase();
  if (!code) {
    let seq = companyCustomers.length + 101;
    do {
      code = `CUST-${String(seq++).padStart(4, '0')}`;
    } while (existingCodes.has(code.toLowerCase()));
  } else if (existingCodes.has(code.toLowerCase())) {
    res.status(409).json({ error: `Customer code "${code}" already exists.` });
    return;
  }

  const created = await db.insert('customers', {
    companyId: user.companyId,
    name: parsed.data.name,
    code,
    contactPerson: parsed.data.contactPerson,
    phone: parsed.data.phone,
    email: parsed.data.email,
    address: parsed.data.address,
    latitude: parsed.data.latitude ?? null,
    longitude: parsed.data.longitude ?? null,
    radiusMeters: parsed.data.radiusMeters,
    assignedTo: user._id,
    tags: parsed.data.tags,
    status: 'active',
    notes: parsed.data.notes,
    lastVisitAt: null,
    totalVisits: 0,
  });

  emitRealtimeEvent({
    entity: 'customer',
    id: created._id,
    action: 'created',
    payload: {
      name: created.name,
      code: created.code,
      assignedTo: created.assignedTo,
      assignedUserId: created.assignedTo,
      unassigned: false,
    },
    audience: {
      companyId: user.companyId,
      subjectUserIds: [user._id],
      recipientUserIds: [user._id],
    },
  });

  res.status(201).json({ customer: formatMobileCustomer(created) });
});

// POST /api/mobile/customers/:id/claim (atomic claim of an unassigned customer)
mobilePhase2Router.post('/customers/:id/claim', async (req, res) => {
  const user = req.currentUser!;
  const result = await db.claimCustomerAtomic(user.companyId, req.params.id, user._id);

  if (result.status === 'not_found') {
    res.status(404).json({ error: 'Customer not found.' });
    return;
  }

  if (result.status === 'already_assigned') {
    res.status(409).json({
      error: 'Customer is already assigned to a user.',
      code: 'ALREADY_ASSIGNED',
      assignedUserId: result.assignedTo,
    });
    return;
  }

  emitRealtimeEvent({
    entity: 'customer',
    id: result.customer._id,
    action: 'claimed',
    payload: {
      name: result.customer.name,
      code: result.customer.code,
      assignedTo: user._id,
      assignedUserId: user._id,
      unassigned: false,
    },
    audience: {
      companyId: user.companyId,
      companyWide: true,
      subjectUserIds: [user._id],
      recipientUserIds: [user._id],
    },
  });

  res.json({ customer: formatMobileCustomer(result.customer) });
});

// GET /api/mobile/customers/:id/history
mobilePhase2Router.get('/customers/:id/history', async (req, res) => {
  const user = req.currentUser!;
  const customer = await db.findById('customers', req.params.id);
  if (!customer || customer.companyId !== user.companyId) {
    res.status(404).json({ error: 'Customer not found.' });
    return;
  }

  const visits = await db.find(
    'visits',
    (v) =>
      v.companyId === user.companyId &&
      (v.customerId === customer._id ||
        v.customerName.toLowerCase() === customer.name.toLowerCase())
  );
  visits.sort((a, b) => new Date(b.checkinTime).getTime() - new Date(a.checkinTime).getTime());

  res.json({ customer: formatMobileCustomer(customer), visits });
});

// GET /api/mobile/locations
mobilePhase2Router.get('/locations', async (req, res) => {
  const user = req.currentUser!;
  const all = String(req.query.all ?? 'false') === 'true';
  const locations = await db.find(
    'locations',
    (l) =>
      l.companyId === user.companyId &&
      l.status === 'active' &&
      (all || l.assignedUserIds.length === 0 || l.assignedUserIds.includes(user._id))
  );
  res.json({ data: locations });
});

// =========================================================================
// 3. MOBILE LEAVE & PERMISSION
// =========================================================================

// GET /api/mobile/leave/balance
mobilePhase2Router.get('/leave/balance', async (req, res) => {
  const user = req.currentUser!;
  const year = Number(req.query.year) || new Date().getFullYear();
  const types = await ensureDefaultLeaveTypes(user.companyId);
  const balances = await ensureUserLeaveBalances(user.companyId, user._id, year);
  const typeMap = new Map(types.map((t) => [t._id, t]));

  const data = balances.map((b) => {
    const lt = typeMap.get(b.leaveTypeId);
    return {
      ...b,
      leaveTypeName: lt?.name ?? 'Leave',
      leaveTypeCode: lt?.code ?? 'LV',
      paid: lt?.paid ?? true,
      halfDayAllowed: lt?.halfDayAllowed ?? true,
      attachmentRequired: lt?.attachmentRequired ?? false,
      available: getAvailableLeaveBalance(b),
    };
  });

  res.json({ year, data, leaveTypes: types });
});

// POST /api/mobile/leave/apply
const applyLeaveSchema = z.object({
  leaveTypeId: z.string().min(1),
  kind: z.enum(['leave', 'permission']).optional().default('leave'),
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  halfDay: z.enum(['none', 'first', 'second']).optional().default('none'),
  permissionFromTime: z.string().max(10).optional().default(''),
  permissionToTime: z.string().max(10).optional().default(''),
  reason: z.string().trim().min(3).max(1000),
});

mobilePhase2Router.post(
  '/leave/apply',
  attachmentUploadMiddleware.single('attachment'),
  async (req, res) => {
    const user = req.currentUser!;
    const parsed = applyLeaveSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid leave application', details: parsed.error.flatten() });
      return;
    }

    const d = parsed.data;
    if (d.toDate < d.fromDate) {
      res.status(400).json({ error: 'toDate cannot be earlier than fromDate.' });
      return;
    }

    const leaveType = await db.findById('leaveTypes', d.leaveTypeId);
    if (!leaveType || leaveType.companyId !== user.companyId) {
      res.status(400).json({ error: 'Invalid leaveTypeId for this company.' });
      return;
    }

    if (d.halfDay !== 'none' && !leaveType.halfDayAllowed) {
      res.status(400).json({ error: `Half-day requests are not allowed for ${leaveType.name}.` });
      return;
    }
    if (d.halfDay !== 'none' && d.fromDate !== d.toDate) {
      res.status(400).json({ error: 'Half-day leave must have the same fromDate and toDate.' });
      return;
    }

    if (leaveType.attachmentRequired && !req.file) {
      res.status(400).json({ error: `${leaveType.name} requires a supporting attachment.` });
      return;
    }

    const daysCount = computeLeaveDays(d.fromDate, d.toDate, d.halfDay, d.kind);
    const year = Number(d.fromDate.slice(0, 4)) || new Date().getFullYear();

    if (d.kind === 'leave') {
      const balances = await ensureUserLeaveBalances(user.companyId, user._id, year);
      const balance = balances.find((b) => b.leaveTypeId === leaveType._id);
      if (!balance) {
        res.status(400).json({ error: 'No leave balance configured for this leave type.' });
        return;
      }
      const check = canDeductLeaveBalance(balance, daysCount);
      if (!check.ok) {
        res.status(400).json({
          error: check.reason,
          code: 'INSUFFICIENT_BALANCE',
          availableDays: check.available,
          requestedDays: daysCount,
        });
        return;
      }

      await db.updateById('leaveBalances', balance._id, {
        pending: Math.round((balance.pending + daysCount) * 100) / 100,
      });
    }

    let attachmentUrl: string | null = null;
    if (req.file) {
      const stored = await storageProvider.saveBuffer(
        req.file.buffer,
        req.file.originalname,
        req.file.mimetype,
        'leave'
      );
      attachmentUrl = stored.publicUrl;
    }

    const created: LeaveRequestDoc = await db.insert('leaveRequests', {
      companyId: user.companyId,
      userId: user._id,
      leaveTypeId: leaveType._id,
      kind: d.kind,
      fromDate: d.fromDate,
      toDate: d.toDate,
      daysCount,
      halfDay: d.halfDay,
      permissionFromTime: d.permissionFromTime,
      permissionToTime: d.permissionToTime,
      reason: d.reason,
      attachmentUrl,
      approverId: user.reportingTo,
      status: 'pending',
      decidedBy: null,
      decidedAt: null,
      decisionNote: '',
    });

    await notifyManagersAndAdminsOfUser(user.companyId, user, {
      type: 'leave-applied',
      title: `New ${d.kind} request`,
      body: `${user.name} applied for ${leaveType.name} (${d.fromDate} to ${d.toDate}, ${daysCount} day${daysCount === 1 ? '' : 's'}).`,
      relatedId: created._id,
    });

    emitRealtimeEvent({
      entity: 'leave',
      id: created._id,
      action: 'applied',
      payload: {
        userId: user._id,
        kind: created.kind,
        fromDate: created.fromDate,
        toDate: created.toDate,
        daysCount: created.daysCount,
        status: created.status,
      },
      audience: {
        companyId: user.companyId,
        subjectUserIds: [user._id],
        recipientUserIds: [user._id],
      },
    });

    res.status(201).json({ request: created });
  }
);

// GET /api/mobile/leave/mine
mobilePhase2Router.get('/leave/mine', async (req, res) => {
  const user = req.currentUser!;
  const types = await db.find('leaveTypes', (lt) => lt.companyId === user.companyId);
  const typeMap = new Map(types.map((t) => [t._id, t]));
  const items = await db.find(
    'leaveRequests',
    (r) => r.companyId === user.companyId && r.userId === user._id
  );
  items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  res.json({
    data: items.map((r) => ({
      ...r,
      leaveTypeName: typeMap.get(r.leaveTypeId)?.name ?? 'Leave',
      leaveTypeCode: typeMap.get(r.leaveTypeId)?.code ?? 'LV',
    })),
  });
});

// POST /api/mobile/leave/:id/cancel
mobilePhase2Router.post('/leave/:id/cancel', async (req, res) => {
  const user = req.currentUser!;
  const request = await db.findById('leaveRequests', req.params.id);
  if (!request || request.companyId !== user.companyId || request.userId !== user._id) {
    res.status(404).json({ error: 'Leave request not found.' });
    return;
  }
  if (request.status !== 'pending') {
    res.status(409).json({ error: `Only pending requests can be cancelled (current: ${request.status}).` });
    return;
  }

  if (request.kind === 'leave' && request.daysCount > 0) {
    const year = Number(request.fromDate.slice(0, 4)) || new Date().getFullYear();
    const balance = await db.findOne(
      'leaveBalances',
      (b) =>
        b.companyId === user.companyId &&
        b.userId === user._id &&
        b.leaveTypeId === request.leaveTypeId &&
        b.year === year
    );
    if (balance) {
      await db.updateById('leaveBalances', balance._id, {
        pending: Math.max(0, Math.round((balance.pending - request.daysCount) * 100) / 100),
      });
    }
  }

  const updated = await db.updateById('leaveRequests', request._id, {
    status: 'cancelled',
    decidedAt: new Date().toISOString(),
    decisionNote: 'Cancelled by employee',
  });

  emitRealtimeEvent({
    entity: 'leave',
    id: request._id,
    action: 'cancelled',
    payload: {
      userId: user._id,
      status: 'cancelled',
    },
    audience: {
      companyId: user.companyId,
      subjectUserIds: [user._id],
      recipientUserIds: [user._id],
    },
  });

  res.json({ request: updated });
});

// =========================================================================
// 4. MOBILE REIMBURSEMENT & KM CLAIMS
// =========================================================================

// GET /api/mobile/reimbursement/rates
mobilePhase2Router.get('/reimbursement/rates', async (req, res) => {
  const settings = await ensureReimbursementSettings(req.currentUser!.companyId);
  res.json(settings);
});

// POST /api/mobile/reimbursement
const createClaimSchema = z.object({
  type: z.enum(['travel', 'food', 'stay', 'other']),
  vehicleType: z.enum(['bike', 'car', 'bus', 'train', 'flight']).nullable().optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  amount: z.coerce.number().min(0).max(500000).optional(),
  distanceKm: z.coerce.number().min(0).max(10000).optional().default(0),
  fromPlace: z.string().trim().max(160).optional().default(''),
  toPlace: z.string().trim().max(160).optional().default(''),
  description: z.string().trim().max(1000).optional().default(''),
  attendanceDayId: z.string().nullable().optional().default(null),
});

mobilePhase2Router.post(
  '/reimbursement',
  attachmentUploadMiddleware.single('receipt'),
  async (req, res) => {
    const user = req.currentUser!;
    const parsed = createClaimSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid reimbursement claim', details: parsed.error.flatten() });
      return;
    }

    const d = parsed.data;
    const settings = await ensureReimbursementSettings(user.companyId);

    let receiptUrl: string | null = null;
    if (req.file) {
      const stored = await storageProvider.saveBuffer(
        req.file.buffer,
        req.file.originalname,
        req.file.mimetype,
        'receipt'
      );
      receiptUrl = stored.publicUrl;
    }

    let amount = d.amount ?? 0;
    let ratePerKm = 0;
    let distanceKm = d.distanceKm ?? 0;
    let vehicleType: VehicleType | null = d.vehicleType ?? null;
    let attendanceDayId: string | null = d.attendanceDayId ?? null;
    let trackedDistanceKm: number | null = null;
    let exceedsTrackedFlag = false;

    // Resolve attendance day (explicit or by date)
    let linkedDay = null;
    if (attendanceDayId) {
      const candidate = await db.findById('attendanceDays', attendanceDayId);
      if (!candidate || candidate.companyId !== user.companyId || candidate.userId !== user._id) {
        res.status(400).json({ error: 'Invalid attendanceDayId for this employee.' });
        return;
      }
      linkedDay = candidate;
    } else if (d.type === 'travel') {
      linkedDay = await db.findOne(
        'attendanceDays',
        (day) => day.companyId === user.companyId && day.userId === user._id && day.date === d.date
      );
      attendanceDayId = linkedDay?._id ?? null;
    }

    if (d.type === 'travel' && distanceKm > 0) {
      if (!vehicleType) {
        res.status(400).json({ error: 'vehicleType is required for KM-based travel claims.' });
        return;
      }
      ratePerKm = settings.perKmRateByVehicle[vehicleType] ?? 0;
      trackedDistanceKm = linkedDay ? linkedDay.totalDistanceKm : null;

      // Always compute amount strictly on the server (never trust client-sent amount for KM claims)
      const calc = computeKmReimbursement(distanceKm, ratePerKm, trackedDistanceKm);
      amount = calc.amount;
      exceedsTrackedFlag = calc.exceedsTrackedFlag;
    } else {
      distanceKm = 0;
      ratePerKm = 0;
      if (!amount || amount <= 0) {
        res.status(400).json({ error: 'A positive claim amount is required.' });
        return;
      }
      amount = Math.round(amount * 100) / 100;
    }

    const claim = await db.insert('reimbursementClaims', {
      companyId: user.companyId,
      userId: user._id,
      type: d.type,
      vehicleType,
      date: d.date,
      amount,
      distanceKm,
      ratePerKm,
      fromPlace: d.fromPlace,
      toPlace: d.toPlace,
      description: d.description,
      receiptUrl,
      attendanceDayId,
      trackedDistanceKm,
      exceedsTrackedFlag,
      approverId: user.reportingTo,
      status: 'pending',
      decidedBy: null,
      decidedAt: null,
      decisionNote: '',
      paidAt: null,
    });

    await notifyManagersAndAdminsOfUser(user.companyId, user, {
      type: 'reimbursement-submitted',
      title: exceedsTrackedFlag
        ? 'Flagged KM reimbursement claim'
        : 'New reimbursement claim submitted',
      body: `${user.name} submitted a ${d.type} claim of ${settings.currency} ${amount}${
        exceedsTrackedFlag
          ? ` (claimed ${distanceKm} km vs tracked ${trackedDistanceKm ?? 0} km — exceeds +20% threshold)`
          : ''
      }.`,
      relatedId: claim._id,
    });

    emitRealtimeEvent({
      entity: 'reimbursement',
      id: claim._id,
      action: 'submitted',
      payload: {
        userId: user._id,
        type: claim.type,
        amount: claim.amount,
        date: claim.date,
        exceedsTrackedFlag: claim.exceedsTrackedFlag,
        status: claim.status,
      },
      audience: {
        companyId: user.companyId,
        subjectUserIds: [user._id],
        recipientUserIds: [user._id],
      },
    });

    res.status(201).json({ claim });
  }
);

// GET /api/mobile/reimbursement/mine
mobilePhase2Router.get('/reimbursement/mine', async (req, res) => {
  const user = req.currentUser!;
  const claims = await db.find(
    'reimbursementClaims',
    (c) => c.companyId === user.companyId && c.userId === user._id
  );
  claims.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  res.json({ data: claims });
});

// =========================================================================
// 5. MOBILE FORMS
// =========================================================================

// GET /api/mobile/forms
mobilePhase2Router.get('/forms', async (req, res) => {
  const user = req.currentUser!;
  const templates = await db.find(
    'formTemplates',
    (f) =>
      f.companyId === user.companyId &&
      f.status === 'active' &&
      (f.assignedRoles.length === 0 || f.assignedRoles.includes(user.role))
  );
  res.json({ data: templates });
});

// GET /api/mobile/forms/submissions/mine
mobilePhase2Router.get('/forms/submissions/mine', async (req, res) => {
  const user = req.currentUser!;
  const templates = await db.find('formTemplates', (f) => f.companyId === user.companyId);
  const templateMap = new Map(templates.map((t) => [t._id, t.name]));

  const submissions = await db.find(
    'formSubmissions',
    (s) => s.companyId === user.companyId && s.userId === user._id
  );
  submissions.sort(
    (a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime()
  );

  res.json({
    data: submissions.map((s) => ({
      ...s,
      formName: templateMap.get(s.formId) ?? 'Form',
    })),
  });
});

// POST /api/mobile/forms/:id/submit
mobilePhase2Router.post(
  '/forms/:id/submit',
  formFilesUploadMiddleware.any(),
  async (req, res) => {
    const user = req.currentUser!;
    const template = await db.findById('formTemplates', req.params.id);
    if (!template || template.companyId !== user.companyId || template.status !== 'active') {
      res.status(404).json({ error: 'Active form template not found.' });
      return;
    }

    let answers: Record<string, unknown> = {};
    if (typeof req.body.answers === 'string') {
      try {
        answers = JSON.parse(req.body.answers) as Record<string, unknown>;
      } catch {
        res.status(400).json({ error: 'answers must be valid JSON.' });
        return;
      }
    } else if (req.body.answers && typeof req.body.answers === 'object') {
      answers = { ...(req.body.answers as Record<string, unknown>) };
    } else {
      // Allow flat fields matching field.id directly in multipart body
      for (const field of template.fields) {
        if (req.body[field.id] !== undefined) {
          answers[field.id] = req.body[field.id];
        }
      }
    }

    // Store any uploaded files (photos / signatures)
    const files = Array.isArray(req.files) ? req.files : [];
    for (const file of files) {
      const prefix = file.fieldname.toLowerCase().includes('sig') ? 'sig' : 'form';
      const stored = await storageProvider.saveBuffer(
        file.buffer,
        file.originalname,
        file.mimetype,
        prefix
      );
      answers[file.fieldname] = stored.publicUrl;
    }

    // Persist base64 PNG data URLs for signature/photo fields cleanly onto local storage
    for (const field of template.fields) {
      const val = answers[field.id];
      if (
        (field.type === 'signature' || field.type === 'photo') &&
        typeof val === 'string' &&
        /^data:image\/(png|jpeg|jpg|webp);base64,/.test(val)
      ) {
        const mimeMatch = /^data:(image\/(?:png|jpeg|jpg|webp));base64,(.+)$/.exec(val);
        if (mimeMatch) {
          const mime = mimeMatch[1];
          const buf = Buffer.from(mimeMatch[2], 'base64');
          if (buf.length > MAX_UPLOAD_BYTES) {
            res.status(413).json({
              error: `Field "${field.label}" exceeds the maximum upload size of ${MAX_UPLOAD_MB}MB.`,
              code: 'FILE_TOO_LARGE',
              maxSizeBytes: MAX_UPLOAD_BYTES,
            });
            return;
          }
          const stored = await storageProvider.saveBuffer(
            buf,
            `${field.id}.png`,
            mime,
            field.type === 'signature' ? 'sig' : 'form'
          );
          answers[field.id] = stored.publicUrl;
        }
      }
    }

    // Validate required fields
    const missingFields: string[] = [];
    for (const field of template.fields) {
      if (!field.required) continue;
      const val = answers[field.id];
      const isEmpty =
        val === undefined ||
        val === null ||
        val === '' ||
        (Array.isArray(val) && val.length === 0);
      if (isEmpty) {
        missingFields.push(field.label);
      }
    }
    if (missingFields.length > 0) {
      res.status(400).json({
        error: `Missing required form fields: ${missingFields.join(', ')}.`,
        missingFields,
      });
      return;
    }

    const visitId = req.body.visitId ? String(req.body.visitId) : null;
    if (visitId) {
      const visit = await db.findById('visits', visitId);
      if (!visit || visit.companyId !== user.companyId) {
        res.status(400).json({ error: 'Invalid visitId for this company.' });
        return;
      }
    }

    const location = parseOptionalLocation(req.body as Record<string, unknown>);
    const submittedAt = new Date().toISOString();

    const submission = await db.insert('formSubmissions', {
      companyId: user.companyId,
      formId: template._id,
      userId: user._id,
      visitId,
      answers,
      location,
      submittedAt,
    });

    await notifyManagersAndAdminsOfUser(user.companyId, user, {
      type: 'form-submitted',
      title: `Form submitted · ${template.name}`,
      body: `${user.name} submitted "${template.name}".`,
      relatedId: submission._id,
    });

    res.status(201).json({ submission });
  }
);

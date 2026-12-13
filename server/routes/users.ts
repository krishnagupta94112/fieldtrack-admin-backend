import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/store';
import {
  recordAuditLog,
  requireAdminPanelAccess,
  requireAuth,
  requirePermission,
  sanitizeUserForClient,
} from '../middleware/auth';
import type { UserConfig, UserDoc } from '../types';
import { formatDateInTimezone } from '../utils/geo';
import { canAccessUser, getAccessibleUserIds } from '../utils/permissions';

export const usersRouter = Router();

const userConfigSchema = z.object({
  attendanceMethod: z.enum(['location-restricted', 'non-restricted', 'face', 'qr']).optional(),
  attendanceLocation: z
    .object({
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180),
      radiusMeters: z.number().min(20).max(50000),
    })
    .nullable()
    .optional(),
  workStartTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  workEndTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  workDays: z.array(z.number().int().min(0).max(6)).optional(),
  trackingEnabled: z.boolean().optional(),
  trackingStartTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  trackingEndTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  trackingMode: z.enum(['interval', 'continuous']).optional(),
  trackingIntervalSeconds: z.number().int().min(10).max(3600).optional(),
  offlineTrackingAllowed: z.boolean().optional(),
});

const createUserSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email(),
  phone: z.string().trim().min(7).max(20),
  password: z.string().min(6).max(128),
  role: z.enum(['super_admin', 'admin', 'manager', 'employee']).default('employee'),
  reportingTo: z.string().nullable().optional().default(null),
  branchId: z.string().nullable().optional().default(null),
  departmentId: z.string().nullable().optional().default(null),
  employeeCode: z.string().trim().max(40).optional().default(''),
  jobTitle: z.string().trim().max(100).optional().default(''),
  joiningDate: z.string().trim().max(20).optional().default(() => new Date().toISOString().slice(0, 10)),
  employmentType: z
    .enum(['full-time', 'part-time', 'contract', 'field-agent'])
    .optional()
    .default('field-agent'),
  status: z.enum(['active', 'inactive', 'suspended']).optional().default('active'),
  devicePin: z.string().regex(/^\d{4,6}$/).optional(),
  config: userConfigSchema.optional(),
});

const updateUserSchema = createUserSchema.partial().omit({ password: true }).extend({
  password: z.string().min(6).max(128).optional(),
});

usersRouter.use(requireAuth, requireAdminPanelAccess);

// GET /api/users/org-tree
usersRouter.get('/org-tree', requirePermission('orgTree', 'view'), async (req, res) => {
  const companyId = req.auth!.companyId;
  const company = await db.findById('companies', companyId);
  const todayDate = formatDateInTimezone(new Date(), company?.timezone ?? 'Asia/Kolkata');

  const companyUsers = await db.find('users', (u) => u.companyId === companyId);
  const accessibleIds = getAccessibleUserIds(req.auth!, companyUsers);
  const visibleUsers = companyUsers.filter((u) => accessibleIds.has(u._id) && u.status !== 'inactive');

  const todayAttendance = await db.find(
    'attendanceDays',
    (d) => d.companyId === companyId && d.date === todayDate
  );
  const attendanceByUser = new Map(todayAttendance.map((d) => [d.userId, d]));

  const branches = await db.find('branches', (b) => b.companyId === companyId);
  const branchNameMap = new Map(branches.map((b) => [b._id, b.name]));
  const departments = await db.find('departments', (d) => d.companyId === companyId);
  const deptNameMap = new Map(departments.map((d) => [d._id, d.name]));

  interface OrgNode {
    id: string;
    name: string;
    role: UserDoc['role'];
    jobTitle: string;
    employeeCode: string;
    branchName: string | null;
    departmentName: string | null;
    status: UserDoc['status'];
    isOnlineToday: boolean;
    directReportsCount: number;
    totalReportsCount: number;
    children: OrgNode[];
  }

  const byId = new Map<string, OrgNode>();
  for (const u of visibleUsers) {
    const att = attendanceByUser.get(u._id);
    byId.set(u._id, {
      id: u._id,
      name: u.name,
      role: u.role,
      jobTitle: u.jobTitle,
      employeeCode: u.employeeCode,
      branchName: u.branchId ? branchNameMap.get(u.branchId) ?? null : null,
      departmentName: u.departmentId ? deptNameMap.get(u.departmentId) ?? null : null,
      status: u.status,
      isOnlineToday: Boolean(att && att.status === 'present'),
      directReportsCount: 0,
      totalReportsCount: 0,
      children: [],
    });
  }

  const roots: OrgNode[] = [];
  for (const u of visibleUsers) {
    const node = byId.get(u._id)!;
    if (u.reportingTo && byId.has(u.reportingTo) && u.reportingTo !== u._id) {
      byId.get(u.reportingTo)!.children.push(node);
    } else {
      roots.push(node);
    }
  }

  function computeCounts(node: OrgNode): number {
    node.directReportsCount = node.children.length;
    let total = 0;
    for (const child of node.children) {
      total += 1 + computeCounts(child);
    }
    node.totalReportsCount = total;
    return total;
  }

  for (const r of roots) {
    computeCounts(r);
  }

  const onlineCount = visibleUsers.filter((u) => attendanceByUser.get(u._id)?.status === 'present').length;
  res.json({
    roots,
    summary: {
      totalUsers: visibleUsers.length,
      onlineToday: onlineCount,
      offlineToday: Math.max(0, visibleUsers.length - onlineCount),
    },
  });
});

// GET /api/users
usersRouter.get('/', requirePermission('users', 'view'), async (req, res) => {
  const companyId = req.auth!.companyId;
  const companyUsers = await db.find('users', (u) => u.companyId === companyId);
  const accessibleIds = getAccessibleUserIds(req.auth!, companyUsers);

  const search = String(req.query.search ?? '').trim().toLowerCase();
  const status = String(req.query.status ?? '').trim();
  const role = String(req.query.role ?? '').trim();
  const manager = String(req.query.manager ?? '').trim();
  const branch = String(req.query.branch ?? '').trim();
  const department = String(req.query.department ?? '').trim();
  const deviceSetupStatus = String(req.query.deviceSetupStatus ?? '').trim();
  const page = Math.max(1, Number(req.query.page ?? 1) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 25) || 25));

  const filtered = companyUsers.filter((u) => {
    if (!accessibleIds.has(u._id)) return false;
    if (status && u.status !== status) return false;
    if (role && u.role !== role) return false;
    if (manager && u.reportingTo !== manager) return false;
    if (branch && u.branchId !== branch) return false;
    if (department && u.departmentId !== department) return false;
    if (deviceSetupStatus && u.deviceSetupStatus !== deviceSetupStatus) return false;
    if (search) {
      const hay = `${u.name} ${u.email} ${u.phone} ${u.employeeCode} ${u.jobTitle}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  const branches = await db.find('branches', (b) => b.companyId === companyId);
  const departments = await db.find('departments', (d) => d.companyId === companyId);
  const branchMap = new Map(branches.map((b) => [b._id, b.name]));
  const deptMap = new Map(departments.map((d) => [d._id, d.name]));
  const userNameMap = new Map(companyUsers.map((u) => [u._id, u.name]));

  const total = filtered.length;
  const start = (page - 1) * limit;
  const items = filtered.slice(start, start + limit).map((u) => ({
    ...sanitizeUserForClient(u),
    branchName: u.branchId ? branchMap.get(u.branchId) ?? null : null,
    departmentName: u.departmentId ? deptMap.get(u.departmentId) ?? null : null,
    reportingToName: u.reportingTo ? userNameMap.get(u.reportingTo) ?? null : null,
  }));

  res.json({
    data: items,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  });
});

// POST /api/users
usersRouter.post('/', requirePermission('users', 'create'), async (req, res) => {
  const parsed = createUserSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid user payload', details: parsed.error.flatten() });
    return;
  }

  const companyId = req.auth!.companyId;
  const data = parsed.data;
  const emailLower = data.email.toLowerCase();

  const dup = await db.findOne(
    'users',
    (u) => u.companyId === companyId && u.email.toLowerCase() === emailLower
  );
  if (dup) {
    res.status(409).json({ error: 'A user with this email already exists in your company.' });
    return;
  }

  // Validate foreign references stay within the same company
  if (data.branchId) {
    const b = await db.findById('branches', data.branchId);
    if (!b || b.companyId !== companyId) {
      res.status(400).json({ error: 'Invalid branchId for this company.' });
      return;
    }
  }
  if (data.departmentId) {
    const d = await db.findById('departments', data.departmentId);
    if (!d || d.companyId !== companyId) {
      res.status(400).json({ error: 'Invalid departmentId for this company.' });
      return;
    }
  }
  if (data.reportingTo) {
    const mgr = await db.findById('users', data.reportingTo);
    if (!mgr || mgr.companyId !== companyId) {
      res.status(400).json({ error: 'Invalid reportingTo manager for this company.' });
      return;
    }
  }

  const company = await db.findById('companies', companyId);
  const branch = data.branchId ? await db.findById('branches', data.branchId) : null;

  const mergedConfig: UserConfig = {
    ...(company?.defaultUserSettings ?? {
      attendanceMethod: 'location-restricted',
      attendanceLocation: null,
      workStartTime: '09:00',
      workEndTime: '18:00',
      workDays: [1, 2, 3, 4, 5, 6],
      trackingEnabled: true,
      trackingStartTime: '09:00',
      trackingEndTime: '18:30',
      trackingMode: 'interval',
      trackingIntervalSeconds: 60,
      offlineTrackingAllowed: true,
    }),
    ...(branch
      ? {
          attendanceLocation: {
            lat: branch.latitude,
            lng: branch.longitude,
            radiusMeters: branch.radiusMeters,
          },
          workStartTime: branch.workStartTime,
          workEndTime: branch.workEndTime,
          workDays: branch.workDays,
        }
      : {}),
    ...(data.config ?? {}),
  };

  const passwordHash = await bcrypt.hash(data.password, 10);
  const generatedPin = data.devicePin || String(crypto.randomInt(1000, 9999));
  const devicePinHash = await bcrypt.hash(generatedPin, 10);

  const companyUsers = await db.find('users', (u) => u.companyId === companyId);
  const employeeCode = data.employeeCode || `FT-${String(companyUsers.length + 101).padStart(3, '0')}`;

  const created = await db.insert('users', {
    companyId,
    name: data.name,
    email: emailLower,
    phone: data.phone,
    passwordHash,
    role: data.role,
    reportingTo: data.reportingTo || null,
    branchId: data.branchId || null,
    departmentId: data.departmentId || null,
    employeeCode,
    jobTitle: data.jobTitle,
    joiningDate: data.joiningDate,
    employmentType: data.employmentType,
    status: data.status,
    deviceId: null,
    pendingDeviceId: null,
    devicePinHash,
    deviceSetupStatus: 'pending',
    config: mergedConfig,
  });

  await recordAuditLog({
    companyId,
    actorId: req.auth!.userId,
    actorName: req.currentUser!.name,
    action: 'create',
    entity: 'user',
    entityId: created._id,
    afterSummary: {
      name: created.name,
      email: created.email,
      role: created.role,
      attendanceMethod: created.config.attendanceMethod,
    },
  });

  res.status(201).json({
    user: sanitizeUserForClient(created),
    generatedDevicePin: generatedPin,
  });
});

// POST /api/users/bulk-config
const bulkConfigSchema = z.object({
  userIds: z.array(z.string()).optional(),
  filter: z
    .object({
      branchId: z.string().optional(),
      departmentId: z.string().optional(),
      managerId: z.string().optional(),
    })
    .optional(),
  config: userConfigSchema,
});

usersRouter.post('/bulk-config', requirePermission('users', 'edit'), async (req, res) => {
  const parsed = bulkConfigSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid bulk-config payload', details: parsed.error.flatten() });
    return;
  }

  const companyId = req.auth!.companyId;
  const companyUsers = await db.find('users', (u) => u.companyId === companyId);
  const { userIds, filter, config } = parsed.data;

  let targets = companyUsers;
  if (userIds && userIds.length > 0) {
    const idSet = new Set(userIds);
    targets = companyUsers.filter((u) => idSet.has(u._id));
  } else if (filter && (filter.branchId || filter.departmentId || filter.managerId)) {
    targets = companyUsers.filter((u) => {
      if (filter.branchId && u.branchId !== filter.branchId) return false;
      if (filter.departmentId && u.departmentId !== filter.departmentId) return false;
      if (filter.managerId && u.reportingTo !== filter.managerId) return false;
      return true;
    });
  } else {
    res.status(400).json({ error: 'Provide either userIds or a filter (branchId/departmentId/managerId).' });
    return;
  }

  let updatedCount = 0;
  for (const target of targets) {
    await db.updateById('users', target._id, {
      config: {
        ...target.config,
        ...config,
      },
    });
    updatedCount++;
  }

  await recordAuditLog({
    companyId,
    actorId: req.auth!.userId,
    actorName: req.currentUser!.name,
    action: 'bulk-config',
    entity: 'users',
    entityId: `${updatedCount}-users`,
    beforeSummary: { targetCount: updatedCount, filter: filter ?? null },
    afterSummary: config as Record<string, unknown>,
  });

  res.json({ updatedCount, appliedConfig: config });
});

// GET /api/users/:id
usersRouter.get('/:id', requirePermission('users', 'view'), async (req, res) => {
  const companyUsers = await db.find('users', (u) => u.companyId === req.auth!.companyId);
  const target = companyUsers.find((u) => u._id === req.params.id);
  if (!target || !canAccessUser(req.auth!, target, companyUsers)) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  res.json(sanitizeUserForClient(target));
});

// PUT /api/users/:id
usersRouter.put('/:id', requirePermission('users', 'edit'), async (req, res) => {
  const parsed = updateUserSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid user update', details: parsed.error.flatten() });
    return;
  }

  const companyId = req.auth!.companyId;
  const existing = await db.findById('users', req.params.id);
  if (!existing || existing.companyId !== companyId) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }

  const patch: Partial<UserDoc> = {};
  const d = parsed.data;
  if (d.name !== undefined) patch.name = d.name;
  if (d.email !== undefined) patch.email = d.email.toLowerCase();
  if (d.phone !== undefined) patch.phone = d.phone;
  if (d.role !== undefined) patch.role = d.role;
  if (d.reportingTo !== undefined) patch.reportingTo = d.reportingTo === existing._id ? null : d.reportingTo;
  if (d.branchId !== undefined) patch.branchId = d.branchId;
  if (d.departmentId !== undefined) patch.departmentId = d.departmentId;
  if (d.employeeCode !== undefined) patch.employeeCode = d.employeeCode;
  if (d.jobTitle !== undefined) patch.jobTitle = d.jobTitle;
  if (d.joiningDate !== undefined) patch.joiningDate = d.joiningDate;
  if (d.employmentType !== undefined) patch.employmentType = d.employmentType;
  if (d.status !== undefined) patch.status = d.status;
  if (d.password) {
    patch.passwordHash = await bcrypt.hash(d.password, 10);
  }
  if (d.config) {
    patch.config = {
      ...existing.config,
      ...d.config,
    };
  }

  const updated = await db.updateById('users', existing._id, patch);

  await recordAuditLog({
    companyId,
    actorId: req.auth!.userId,
    actorName: req.currentUser!.name,
    action: 'update',
    entity: 'user',
    entityId: existing._id,
    beforeSummary: {
      name: existing.name,
      role: existing.role,
      status: existing.status,
      attendanceMethod: existing.config.attendanceMethod,
    },
    afterSummary: {
      name: updated?.name,
      role: updated?.role,
      status: updated?.status,
      attendanceMethod: updated?.config.attendanceMethod,
    },
  });

  res.json(updated ? sanitizeUserForClient(updated) : null);
});

// DELETE /api/users/:id -> soft deactivate to keep full attendance/visit history
usersRouter.delete('/:id', requirePermission('users', 'delete'), async (req, res) => {
  const companyId = req.auth!.companyId;
  const existing = await db.findById('users', req.params.id);
  if (!existing || existing.companyId !== companyId) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  if (existing._id === req.auth!.userId) {
    res.status(400).json({ error: 'You cannot deactivate your own account.' });
    return;
  }

  const updated = await db.updateById('users', existing._id, { status: 'inactive' });

  await recordAuditLog({
    companyId,
    actorId: req.auth!.userId,
    actorName: req.currentUser!.name,
    action: 'delete',
    entity: 'user',
    entityId: existing._id,
    beforeSummary: { status: existing.status },
    afterSummary: { status: 'inactive', historyPreserved: true },
  });

  res.json({ deactivated: true, user: updated ? sanitizeUserForClient(updated) : null });
});

// POST /api/users/:id/device-pin
const devicePinSchema = z.object({
  pin: z.string().regex(/^\d{4,6}$/).optional(),
});

usersRouter.post('/:id/device-pin', requirePermission('users', 'edit'), async (req, res) => {
  const parsed = devicePinSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'PIN must be 4 to 6 digits.' });
    return;
  }

  const companyId = req.auth!.companyId;
  const existing = await db.findById('users', req.params.id);
  if (!existing || existing.companyId !== companyId) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }

  const newPin = parsed.data.pin || String(crypto.randomInt(1000, 9999));
  const devicePinHash = await bcrypt.hash(newPin, 10);

  const updated = await db.updateById('users', existing._id, {
    devicePinHash,
    deviceId: null,
    pendingDeviceId: null,
    deviceSetupStatus: 'pending',
  });

  await recordAuditLog({
    companyId,
    actorId: req.auth!.userId,
    actorName: req.currentUser!.name,
    action: 'device-pin',
    entity: 'user',
    entityId: existing._id,
    beforeSummary: { deviceSetupStatus: existing.deviceSetupStatus, deviceId: existing.deviceId },
    afterSummary: { deviceSetupStatus: 'pending', deviceReset: true },
  });

  res.json({
    pin: newPin,
    user: updated ? sanitizeUserForClient(updated) : null,
  });
});

// POST /api/users/:id/approve-device
usersRouter.post('/:id/approve-device', requirePermission('users', 'edit'), async (req, res) => {
  const companyId = req.auth!.companyId;
  const existing = await db.findById('users', req.params.id);
  if (!existing || existing.companyId !== companyId) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }

  if (existing.deviceSetupStatus !== 'reset-requested' || !existing.pendingDeviceId) {
    res.status(400).json({ error: 'No pending device change request for this user.' });
    return;
  }

  const updated = await db.updateById('users', existing._id, {
    deviceId: existing.pendingDeviceId,
    pendingDeviceId: null,
    deviceSetupStatus: 'active',
  });

  await recordAuditLog({
    companyId,
    actorId: req.auth!.userId,
    actorName: req.currentUser!.name,
    action: 'approve-device',
    entity: 'user',
    entityId: existing._id,
    beforeSummary: {
      deviceId: existing.deviceId,
      pendingDeviceId: existing.pendingDeviceId,
      deviceSetupStatus: existing.deviceSetupStatus,
    },
    afterSummary: {
      deviceId: updated?.deviceId,
      deviceSetupStatus: 'active',
    },
  });

  res.json({ approved: true, user: updated ? sanitizeUserForClient(updated) : null });
});

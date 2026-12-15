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
import { emitRealtimeEvent } from '../services/realtimeEvents';
import type { UserConfig, UserDoc } from '../types';
import { formatDateInTimezone } from '../utils/geo';
import { canAccessUser, getAccessibleUserIds } from '../utils/permissions';
import {
  combineCountryCodeAndPhone,
  isValidPhoneNumber,
  phonesMatch,
} from '../utils/phone';

export const usersRouter = Router();

const meetingNotesSchema = z
  .object({
    loginFormId: z.string().nullable().optional().default(null),
    checkinFormId: z.string().nullable().optional().default(null),
    checkoutFormId: z.string().nullable().optional().default(null),
    logoutFormId: z.string().nullable().optional().default(null),
  })
  .optional();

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
  attendanceLocationId: z.string().nullable().optional(),
  workStartTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  workEndTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  workDays: z.array(z.number().int().min(0).max(6)).optional(),
  trackingEnabled: z.boolean().optional(),
  trackingStartTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  trackingEndTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  trackingMode: z.enum(['interval', 'continuous']).optional(),
  trackingIntervalSeconds: z.number().int().min(10).max(3600).optional(),
  offlineTrackingAllowed: z.boolean().optional(),
  workLocationConfig: z.enum(['fixed', 'flexible', 'auto-geofence']).optional(),
  attendanceCapturing: z.enum(['self', 'manager']).optional(),
  workingHoursLabel: z.string().trim().max(80).optional(),
  timezone: z.string().trim().max(60).optional(),
  selfieAttendance: z.boolean().optional(),
  faceAttendance: z.boolean().optional(),
  deviceBinding: z.boolean().optional(),
  workOffline: z.boolean().optional(),
  markAbsentIfNotCheckedIn: z.boolean().optional(),
  multipleCheckinCheckout: z.boolean().optional(),
  trackLocationFrequencyMinutes: z.number().min(1).max(120).optional(),
  trackBatteryLevel: z.boolean().optional(),
  screenshotTracking: z.boolean().optional(),
  trackAppActivity: z.boolean().optional(),
  allowMockLocation: z.boolean().optional(),
  trackLocationAccuracy: z.boolean().optional(),
  leaveBalancePolicy: z.string().trim().max(120).optional(),
  locationRadiusMeters: z.number().min(20).max(50000).optional(),
  hideClients: z.boolean().optional(),
  notifyOnLoginLogout: z.boolean().optional(),
  allowAddNotes: z.boolean().optional(),
  allowAddClient: z.boolean().optional(),
  allowAddProduct: z.boolean().optional(),
  meetingNotes: meetingNotesSchema,
});

const optionalEmailSchema = z
  .string()
  .trim()
  .refine((val) => val === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val), {
    message: 'Enter a valid email address.',
  });

const createUserSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    firstName: z.string().trim().min(1).max(80).optional(),
    lastName: z.string().trim().max(80).optional().default(''),
    email: optionalEmailSchema.optional().default(''),
    countryCode: z.string().trim().max(8).optional().default('+91'),
    phone: z.string().trim().min(7).max(24),
    password: z.string().min(6).max(128),
    role: z.enum(['super_admin', 'admin', 'manager', 'employee']).default('employee'),
    userType: z.enum(['on-field', 'office', 'vehicle']).optional().default('on-field'),
    reportingTo: z.string().nullable().optional().default(null),
    branchId: z.string().nullable().optional().default(null),
    workLocationId: z.string().nullable().optional().default(null),
    workLocationType: z.enum(['branch', 'location']).nullable().optional().default(null),
    departmentId: z.string().nullable().optional().default(null),
    employeeCode: z.string().trim().max(40).optional().default(''),
    jobTitle: z.string().trim().max(100).optional().default(''),
    joiningDate: z
      .string()
      .trim()
      .max(20)
      .optional()
      .default(() => new Date().toISOString().slice(0, 10)),
    employmentType: z
      .enum(['full-time', 'part-time', 'contract', 'field-agent'])
      .optional()
      .default('full-time'),
    status: z.enum(['active', 'inactive', 'suspended']).optional().default('active'),
    devicePin: z.string().regex(/^\d{4,6}$/).optional(),
    config: userConfigSchema.optional(),
  })
  .refine((d) => Boolean((d.name && d.name.trim()) || (d.firstName && d.firstName.trim())), {
    message: 'First Name or Name is required.',
  });

const updateUserSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  firstName: z.string().trim().min(1).max(80).optional(),
  lastName: z.string().trim().max(80).optional(),
  email: optionalEmailSchema.optional(),
  countryCode: z.string().trim().max(8).optional(),
  phone: z.string().trim().min(7).max(24).optional(),
  password: z.string().min(6).max(128).optional(),
  role: z.enum(['super_admin', 'admin', 'manager', 'employee']).optional(),
  userType: z.enum(['on-field', 'office', 'vehicle']).optional(),
  reportingTo: z.string().nullable().optional(),
  branchId: z.string().nullable().optional(),
  workLocationId: z.string().nullable().optional(),
  workLocationType: z.enum(['branch', 'location']).nullable().optional(),
  departmentId: z.string().nullable().optional(),
  employeeCode: z.string().trim().max(40).optional(),
  jobTitle: z.string().trim().max(100).optional(),
  joiningDate: z.string().trim().max(20).optional(),
  employmentType: z.enum(['full-time', 'part-time', 'contract', 'field-agent']).optional(),
  status: z.enum(['active', 'inactive', 'suspended']).optional(),
  devicePin: z.string().regex(/^\d{4,6}$/).optional(),
  config: userConfigSchema.optional(),
});

function syncDerivedConfigFields(cfg: UserConfig): UserConfig {
  const next: UserConfig = { ...cfg };
  if (typeof next.trackLocationFrequencyMinutes === 'number' && next.trackLocationFrequencyMinutes > 0) {
    next.trackingIntervalSeconds = Math.round(next.trackLocationFrequencyMinutes * 60);
  }
  if (typeof next.workOffline === 'boolean') {
    next.offlineTrackingAllowed = next.workOffline;
  }
  if (next.faceAttendance) {
    next.attendanceMethod = 'face';
  } else if (next.workLocationConfig === 'flexible') {
    next.attendanceMethod = 'non-restricted';
  } else if (next.workLocationConfig === 'fixed' || next.workLocationConfig === 'auto-geofence') {
    if (next.attendanceMethod !== 'qr') {
      next.attendanceMethod = 'location-restricted';
    }
  }
  if (next.attendanceLocation && typeof next.locationRadiusMeters === 'number' && next.locationRadiusMeters >= 20) {
    next.attendanceLocation = {
      ...next.attendanceLocation,
      radiusMeters: next.locationRadiusMeters,
    };
  }
  return next;
}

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
  const locations = await db.find('locations', (l) => l.companyId === companyId);
  const departments = await db.find('departments', (d) => d.companyId === companyId);
  const branchMap = new Map(branches.map((b) => [b._id, b.name]));
  const locationMap = new Map(locations.map((l) => [l._id, l.name]));
  const deptMap = new Map(departments.map((d) => [d._id, d.name]));
  const userNameMap = new Map(companyUsers.map((u) => [u._id, u.name]));

  const total = filtered.length;
  const start = (page - 1) * limit;
  const items = filtered.slice(start, start + limit).map((u) => {
    const branchName = u.branchId ? branchMap.get(u.branchId) ?? null : null;
    const savedLocId = u.workLocationId || u.config?.attendanceLocationId || null;
    const workLocationName =
      (savedLocId ? locationMap.get(savedLocId) ?? branchMap.get(savedLocId) ?? null : null) ||
      branchName;
    return {
      ...sanitizeUserForClient(u),
      branchName,
      workLocationName,
      departmentName: u.departmentId ? deptMap.get(u.departmentId) ?? null : null,
      reportingToName: u.reportingTo ? userNameMap.get(u.reportingTo) ?? null : null,
    };
  });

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
  const emailLower = (data.email ?? '').trim().toLowerCase();
  const countryCode = (data.countryCode || '+91').trim();
  const normalizedPhone = combineCountryCodeAndPhone(countryCode, data.phone);

  if (!isValidPhoneNumber(normalizedPhone, countryCode)) {
    res.status(400).json({ error: 'Please enter a valid mobile number.' });
    return;
  }

  const companyUsers = await db.find('users', (u) => u.companyId === companyId);

  // Enforce unique normalized phone globally across login accounts (and within company)
  const dupPhone = await db.findOne('users', (u) => phonesMatch(u.phone, normalizedPhone));
  if (dupPhone) {
    res.status(409).json({
      error: 'A user with this mobile number already exists.',
      field: 'phone',
    });
    return;
  }

  if (emailLower) {
    const dupEmail = companyUsers.find(
      (u) => Boolean(u.email) && u.email.toLowerCase() === emailLower
    );
    if (dupEmail) {
      res.status(409).json({
        error: 'A user with this email already exists in your company.',
        field: 'email',
      });
      return;
    }
  }

  const requestedCode = data.employeeCode.trim();
  const employeeCode =
    requestedCode || `FT-${String(companyUsers.length + 101).padStart(3, '0')}`;
  if (requestedCode) {
    const dupCode = companyUsers.find(
      (u) => Boolean(u.employeeCode) && u.employeeCode.toLowerCase() === requestedCode.toLowerCase()
    );
    if (dupCode) {
      res.status(409).json({
        error: `Employee ID "${requestedCode}" is already assigned to another user.`,
        field: 'employeeCode',
      });
      return;
    }
  }

  // Resolve branchId / workLocationId cleanly
  let resolvedBranchId: string | null = data.branchId || null;
  let resolvedWorkLocationId: string | null = data.workLocationId || null;
  let resolvedWorkLocationType: 'branch' | 'location' | null = data.workLocationType || null;
  let resolvedAttendanceLocationId: string | null = data.config?.attendanceLocationId ?? null;

  if (resolvedWorkLocationId) {
    const asBranch = await db.findById('branches', resolvedWorkLocationId);
    if (asBranch && asBranch.companyId === companyId) {
      resolvedBranchId = asBranch._id;
      resolvedWorkLocationType = 'branch';
    } else {
      const asLocation = await db.findById('locations', resolvedWorkLocationId);
      if (!asLocation || asLocation.companyId !== companyId) {
        res.status(400).json({ error: 'Invalid work location for this company.' });
        return;
      }
      resolvedAttendanceLocationId = asLocation._id;
      resolvedWorkLocationType = 'location';
    }
  } else if (resolvedBranchId) {
    resolvedWorkLocationId = resolvedBranchId;
    resolvedWorkLocationType = 'branch';
  }

  // Validate foreign references stay within the same company
  if (resolvedBranchId) {
    const b = await db.findById('branches', resolvedBranchId);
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
  const branch = resolvedBranchId ? await db.findById('branches', resolvedBranchId) : null;

  let mergedConfig: UserConfig = {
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
    attendanceLocationId: resolvedAttendanceLocationId,
  };

  if (mergedConfig.attendanceLocationId) {
    const savedLoc = await db.findById('locations', mergedConfig.attendanceLocationId);
    if (!savedLoc || savedLoc.companyId !== companyId) {
      res.status(400).json({ error: 'Invalid attendanceLocationId for this company.' });
      return;
    }
    mergedConfig.attendanceLocation = {
      lat: savedLoc.latitude,
      lng: savedLoc.longitude,
      radiusMeters: mergedConfig.locationRadiusMeters ?? savedLoc.radiusMeters,
    };
  }

  mergedConfig = syncDerivedConfigFields(mergedConfig);

  const firstName = (data.firstName ?? data.name?.split(/\s+/)[0] ?? '').trim();
  const lastName = (
    data.lastName !== undefined
      ? data.lastName
      : data.name
        ? data.name.split(/\s+/).slice(1).join(' ')
        : ''
  ).trim();
  const fullName = (data.name && data.name.trim()) || [firstName, lastName].filter(Boolean).join(' ');

  const passwordHash = await bcrypt.hash(data.password, 10);
  const generatedPin = data.devicePin || String(crypto.randomInt(1000, 9999));
  const devicePinHash = await bcrypt.hash(generatedPin, 10);

  const created = await db.insert('users', {
    companyId,
    name: fullName,
    firstName,
    lastName,
    email: emailLower,
    phone: normalizedPhone,
    countryCode,
    passwordHash,
    role: data.role,
    userType: data.userType,
    reportingTo: data.reportingTo || null,
    branchId: resolvedBranchId,
    workLocationId: resolvedWorkLocationId,
    workLocationType: resolvedWorkLocationType,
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
      phone: created.phone,
      email: created.email,
      employeeCode: created.employeeCode,
      userType: created.userType,
      role: created.role,
      attendanceMethod: created.config.attendanceMethod,
    },
  });

  emitRealtimeEvent({
    entity: 'user',
    id: created._id,
    action: 'created',
    payload: { name: created.name, role: created.role, status: created.status },
    audience: {
      companyId,
      adminsAndManagersOnly: true,
      subjectUserIds: [created._id],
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

  const resolvedBulkConfig = { ...config };
  if (resolvedBulkConfig.attendanceLocationId) {
    const savedLoc = await db.findById('locations', resolvedBulkConfig.attendanceLocationId);
    if (!savedLoc || savedLoc.companyId !== companyId) {
      res.status(400).json({ error: 'Invalid attendanceLocationId for this company.' });
      return;
    }
    resolvedBulkConfig.attendanceLocation = {
      lat: savedLoc.latitude,
      lng: savedLoc.longitude,
      radiusMeters: savedLoc.radiusMeters,
    };
  }

  let updatedCount = 0;
  for (const target of targets) {
    await db.updateById('users', target._id, {
      config: {
        ...target.config,
        ...resolvedBulkConfig,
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

  emitRealtimeEvent({
    entity: 'user',
    id: 'bulk-config',
    action: 'updated',
    payload: { updatedCount },
    audience: {
      companyId,
      adminsAndManagersOnly: true,
      subjectUserIds: targets.map((t) => t._id),
    },
  });

  res.json({ updatedCount, appliedConfig: config });
});

// GET /api/users/:id
usersRouter.get('/:id', requirePermission('users', 'view'), async (req, res) => {
  const companyId = req.auth!.companyId;
  const companyUsers = await db.find('users', (u) => u.companyId === companyId);
  const target = companyUsers.find((u) => u._id === req.params.id);
  if (!target || !canAccessUser(req.auth!, target, companyUsers)) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  const branch = target.branchId ? await db.findById('branches', target.branchId) : null;
  const savedLocId = target.workLocationId || target.config?.attendanceLocationId || null;
  const savedLoc = savedLocId ? await db.findById('locations', savedLocId) : null;
  const dept = target.departmentId ? await db.findById('departments', target.departmentId) : null;
  const mgr = target.reportingTo ? companyUsers.find((u) => u._id === target.reportingTo) : null;

  res.json({
    ...sanitizeUserForClient(target),
    branchName: branch?.name ?? null,
    workLocationName: savedLoc?.name ?? branch?.name ?? null,
    departmentName: dept?.name ?? null,
    reportingToName: mgr?.name ?? null,
  });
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

  const companyUsers = await db.find('users', (u) => u.companyId === companyId);
  const patch: Partial<UserDoc> = {};
  const d = parsed.data;

  if (d.firstName !== undefined) patch.firstName = d.firstName;
  if (d.lastName !== undefined) patch.lastName = d.lastName;
  if (d.name !== undefined) {
    patch.name = d.name;
  } else if (d.firstName !== undefined || d.lastName !== undefined) {
    const fn = d.firstName ?? existing.firstName ?? existing.name.split(/\s+/)[0] ?? '';
    const ln = d.lastName ?? existing.lastName ?? '';
    patch.name = [fn, ln].filter(Boolean).join(' ').trim();
  }

  if (d.email !== undefined) {
    const emailLower = d.email.trim().toLowerCase();
    if (emailLower) {
      const dupEmail = companyUsers.find(
        (u) => u._id !== existing._id && Boolean(u.email) && u.email.toLowerCase() === emailLower
      );
      if (dupEmail) {
        res.status(409).json({
          error: 'A user with this email already exists in your company.',
          field: 'email',
        });
        return;
      }
    }
    patch.email = emailLower;
  }

  if (d.countryCode !== undefined) patch.countryCode = d.countryCode;

  if (d.phone !== undefined) {
    const cc = d.countryCode ?? existing.countryCode ?? '+91';
    const normalizedPhone = combineCountryCodeAndPhone(cc, d.phone);
    if (!isValidPhoneNumber(normalizedPhone, cc)) {
      res.status(400).json({ error: 'Please enter a valid mobile number.' });
      return;
    }
    const dupPhone = await db.findOne(
      'users',
      (u) => u._id !== existing._id && phonesMatch(u.phone, normalizedPhone)
    );
    if (dupPhone) {
      res.status(409).json({
        error: 'A user with this mobile number already exists.',
        field: 'phone',
      });
      return;
    }
    patch.phone = normalizedPhone;
  }

  if (d.employeeCode !== undefined) {
    const trimmedCode = d.employeeCode.trim();
    if (trimmedCode) {
      const dupCode = companyUsers.find(
        (u) =>
          u._id !== existing._id &&
          Boolean(u.employeeCode) &&
          u.employeeCode.toLowerCase() === trimmedCode.toLowerCase()
      );
      if (dupCode) {
        res.status(409).json({
          error: `Employee ID "${trimmedCode}" is already assigned to another user.`,
          field: 'employeeCode',
        });
        return;
      }
    }
    patch.employeeCode = trimmedCode;
  }

  if (d.role !== undefined) patch.role = d.role;
  if (d.userType !== undefined) patch.userType = d.userType;
  if (d.reportingTo !== undefined) patch.reportingTo = d.reportingTo === existing._id ? null : d.reportingTo;
  if (d.branchId !== undefined) patch.branchId = d.branchId;
  if (d.departmentId !== undefined) patch.departmentId = d.departmentId;
  if (d.jobTitle !== undefined) patch.jobTitle = d.jobTitle;
  if (d.joiningDate !== undefined) patch.joiningDate = d.joiningDate;
  if (d.employmentType !== undefined) patch.employmentType = d.employmentType;
  if (d.status !== undefined) patch.status = d.status;
  if (d.password) {
    patch.passwordHash = await bcrypt.hash(d.password, 10);
  }

  let resolvedSavedLocId: string | null | undefined = d.config?.attendanceLocationId;
  if (d.workLocationId !== undefined) {
    patch.workLocationId = d.workLocationId;
    if (d.workLocationId) {
      const asBranch = await db.findById('branches', d.workLocationId);
      if (asBranch && asBranch.companyId === companyId) {
        patch.branchId = asBranch._id;
        patch.workLocationType = 'branch';
        resolvedSavedLocId = null;
      } else {
        const asLoc = await db.findById('locations', d.workLocationId);
        if (!asLoc || asLoc.companyId !== companyId) {
          res.status(400).json({ error: 'Invalid work location for this company.' });
          return;
        }
        patch.workLocationType = 'location';
        resolvedSavedLocId = asLoc._id;
      }
    } else {
      patch.workLocationType = null;
    }
  }

  if (d.config || resolvedSavedLocId !== undefined || patch.branchId !== undefined) {
    let nextConfig: UserConfig = {
      ...existing.config,
      ...(d.config ?? {}),
    };
    if (resolvedSavedLocId !== undefined) {
      nextConfig.attendanceLocationId = resolvedSavedLocId;
    }
    if (nextConfig.attendanceLocationId) {
      const savedLoc = await db.findById('locations', nextConfig.attendanceLocationId);
      if (!savedLoc || savedLoc.companyId !== companyId) {
        res.status(400).json({ error: 'Invalid attendanceLocationId for this company.' });
        return;
      }
      nextConfig.attendanceLocation = {
        lat: savedLoc.latitude,
        lng: savedLoc.longitude,
        radiusMeters: nextConfig.locationRadiusMeters ?? savedLoc.radiusMeters,
      };
    } else if (patch.branchId) {
      const br = await db.findById('branches', patch.branchId);
      if (br && br.companyId === companyId) {
        nextConfig.attendanceLocation = {
          lat: br.latitude,
          lng: br.longitude,
          radiusMeters: nextConfig.locationRadiusMeters ?? br.radiusMeters,
        };
      }
    }
    nextConfig = syncDerivedConfigFields(nextConfig);
    patch.config = nextConfig;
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
      phone: existing.phone,
      role: existing.role,
      status: existing.status,
      attendanceMethod: existing.config.attendanceMethod,
    },
    afterSummary: {
      name: updated?.name,
      phone: updated?.phone,
      role: updated?.role,
      status: updated?.status,
      attendanceMethod: updated?.config.attendanceMethod,
    },
  });

  emitRealtimeEvent({
    entity: 'user',
    id: existing._id,
    action: 'updated',
    payload: {
      name: updated?.name ?? existing.name,
      role: updated?.role ?? existing.role,
      status: updated?.status ?? existing.status,
    },
    audience: {
      companyId,
      adminsAndManagersOnly: true,
      subjectUserIds: [existing._id],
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

  emitRealtimeEvent({
    entity: 'user',
    id: existing._id,
    action: 'deleted',
    payload: { name: existing.name, status: 'inactive' },
    audience: {
      companyId,
      adminsAndManagersOnly: true,
      subjectUserIds: [existing._id],
    },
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

  emitRealtimeEvent({
    entity: 'user',
    id: existing._id,
    action: 'updated',
    payload: { deviceSetupStatus: 'pending' },
    audience: {
      companyId,
      adminsAndManagersOnly: true,
      subjectUserIds: [existing._id],
    },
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

  emitRealtimeEvent({
    entity: 'user',
    id: existing._id,
    action: 'updated',
    payload: { deviceSetupStatus: 'active' },
    audience: {
      companyId,
      adminsAndManagersOnly: true,
      subjectUserIds: [existing._id],
    },
  });

  res.json({ approved: true, user: updated ? sanitizeUserForClient(updated) : null });
});

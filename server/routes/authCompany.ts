import bcrypt from 'bcryptjs';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { db } from '../db/store';
import {
  clearSessionCookie,
  recordAuditLog,
  requireAdminPanelAccess,
  requireAuth,
  requirePermission,
  sanitizeUserForClient,
  setSessionCookie,
  signAuthToken,
} from '../middleware/auth';
import { ensureCompanyPhase2Defaults } from '../services/phase2Helpers';
import { emitRealtimeEvent } from '../services/realtimeEvents';
import type { UserConfig } from '../types';
import { ROLE_PERMISSION_MATRIX } from '../utils/permissions';
import { isValidPhoneNumber, normalizePhoneNumber, phonesMatch } from '../utils/phone';

export const authCompanyRouter = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please try again later.' },
});

const defaultNewCompanyUserConfig: UserConfig = {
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
};

const registerCompanySchema = z.object({
  companyName: z.string().trim().min(2).max(120),
  timezone: z.string().trim().min(3).max(60).optional().default('Asia/Kolkata'),
  adminName: z.string().trim().min(2).max(100),
  email: z.string().trim().email(),
  phone: z.string().trim().min(7).max(20),
  password: z.string().min(8).max(128),
});

authCompanyRouter.post('/auth/register-company', authLimiter, async (req, res) => {
  const parsed = registerCompanySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
    return;
  }

  const { companyName, timezone, adminName, email, phone, password } = parsed.data;
  const emailLower = email.toLowerCase();
  if (!isValidPhoneNumber(phone)) {
    res.status(400).json({ error: 'Please provide a valid mobile number.' });
    return;
  }
  const normalizedPhone = normalizePhoneNumber(phone);

  const existingEmail = await db.findOne(
    'users',
    (u) => Boolean(u.email) && u.email.toLowerCase() === emailLower
  );
  if (existingEmail) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }
  const existingPhone = await db.findOne('users', (u) => phonesMatch(u.phone, normalizedPhone));
  if (existingPhone) {
    res.status(409).json({ error: 'An account with this mobile number already exists.' });
    return;
  }

  const company = await db.insert('companies', {
    name: companyName,
    logo: '',
    timezone,
    featureSwitches: {
      tracking: true,
      visits: true,
      photoProof: true,
      tasks: true,
      employeeCanCreateTasks: true,
      employeeCanAddCustomers: true,
    },
    customTaskTypes: ['visit', 'meeting', 'delivery', 'service', 'other'],
    defaultUserSettings: { ...defaultNewCompanyUserConfig },
  });

  await ensureCompanyPhase2Defaults(company._id);

  const passwordHash = await bcrypt.hash(password, 10);
  const superAdmin = await db.insert('users', {
    companyId: company._id,
    name: adminName,
    email: emailLower,
    phone: normalizedPhone,
    countryCode: '+91',
    userType: 'office',
    passwordHash,
    role: 'super_admin',
    reportingTo: null,
    branchId: null,
    departmentId: null,
    employeeCode: 'FT-001',
    jobTitle: 'Super Admin',
    joiningDate: new Date().toISOString().slice(0, 10),
    employmentType: 'full-time',
    status: 'active',
    deviceId: null,
    pendingDeviceId: null,
    devicePinHash: null,
    deviceSetupStatus: 'active',
    config: {
      ...defaultNewCompanyUserConfig,
      attendanceMethod: 'non-restricted',
      trackingEnabled: false,
    },
  });

  await recordAuditLog({
    companyId: company._id,
    actorId: superAdmin._id,
    actorName: superAdmin.name,
    action: 'create',
    entity: 'company',
    entityId: company._id,
    afterSummary: { name: company.name, timezone: company.timezone },
  });

  const token = signAuthToken({
    userId: superAdmin._id,
    companyId: company._id,
    role: superAdmin.role,
  });

  setSessionCookie(req, res, token);

  res.status(201).json({
    token,
    user: sanitizeUserForClient(superAdmin),
    company,
    permissions: ROLE_PERMISSION_MATRIX[superAdmin.role].permissions,
  });
});

const loginSchema = z
  .object({
    identifier: z.string().trim().min(3).optional(),
    email: z.string().trim().min(3).optional(),
    phone: z.string().trim().min(3).optional(),
    password: z.string().min(1),
  })
  .refine((d) => Boolean(d.identifier || d.email || d.phone), {
    message: 'Email or mobile number is required.',
  });

authCompanyRouter.post('/auth/login', authLimiter, async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Email or mobile number and password are required.' });
    return;
  }
  const rawIdentifier = (parsed.data.identifier || parsed.data.email || parsed.data.phone || '').trim();
  const identifierLower = rawIdentifier.toLowerCase();
  const looksLikeEmail = rawIdentifier.includes('@');

  const user = await db.findOne('users', (u) => {
    if (looksLikeEmail) {
      return Boolean(u.email) && u.email.toLowerCase() === identifierLower;
    }
    return (
      (Boolean(u.email) && u.email.toLowerCase() === identifierLower) ||
      phonesMatch(u.phone, rawIdentifier)
    );
  });
  if (!user) {
    res.status(401).json({ error: 'Invalid credentials.' });
    return;
  }
  const match = await bcrypt.compare(parsed.data.password, user.passwordHash);
  if (!match) {
    res.status(401).json({ error: 'Invalid credentials.' });
    return;
  }
  if (user.status !== 'active') {
    res.status(403).json({ error: `Account is ${user.status}.` });
    return;
  }
  if (user.role === 'employee') {
    res.status(403).json({
      error: 'Employee accounts must sign in using the mobile app (/api/mobile/login).',
    });
    return;
  }

  const company = await db.findById('companies', user.companyId);
  if (!company) {
    res.status(500).json({ error: 'Company record not found.' });
    return;
  }

  const token = signAuthToken({
    userId: user._id,
    companyId: user.companyId,
    role: user.role,
  });

  setSessionCookie(req, res, token);

  res.json({
    token,
    user: sanitizeUserForClient(user),
    company,
    permissions: ROLE_PERMISSION_MATRIX[user.role].permissions,
  });
});

authCompanyRouter.post('/auth/logout', (req, res) => {
  clearSessionCookie(req, res);
  res.json({ ok: true, message: 'Signed out successfully.' });
});

authCompanyRouter.get('/auth/me', requireAuth, async (req, res) => {
  const user = req.currentUser!;
  const company = await db.findById('companies', user.companyId);
  const unreadNotifs = await db.find(
    'notifications',
    (n) => n.companyId === user.companyId && n.userId === user._id && !n.isRead
  );

  res.json({
    user: sanitizeUserForClient(user),
    company,
    permissions: ROLE_PERMISSION_MATRIX[user.role].permissions,
    unreadNotifications: unreadNotifs.length,
  });
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8).max(128),
});

authCompanyRouter.post('/auth/change-password', requireAuth, async (req, res) => {
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'New password must be at least 8 characters.' });
    return;
  }
  const user = req.currentUser!;
  const valid = await bcrypt.compare(parsed.data.currentPassword, user.passwordHash);
  if (!valid) {
    res.status(400).json({ error: 'Current password is incorrect.' });
    return;
  }
  const passwordHash = await bcrypt.hash(parsed.data.newPassword, 10);
  await db.updateById('users', user._id, { passwordHash });
  res.json({ message: 'Password updated successfully.' });
});

// Company profile & settings
authCompanyRouter.get('/company', requireAuth, requireAdminPanelAccess, async (req, res) => {
  const company = await db.findById('companies', req.auth!.companyId);
  if (!company) {
    res.status(404).json({ error: 'Company not found.' });
    return;
  }
  res.json(company);
});

const userConfigPatchSchema = z
  .object({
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
  })
  .optional();

const updateCompanySchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  logo: z.string().max(300).optional(),
  timezone: z.string().trim().min(3).max(60).optional(),
  featureSwitches: z
    .object({
      tracking: z.boolean().optional(),
      visits: z.boolean().optional(),
      photoProof: z.boolean().optional(),
      tasks: z.boolean().optional(),
      employeeCanCreateTasks: z.boolean().optional(),
      employeeCanAddCustomers: z.boolean().optional(),
    })
    .optional(),
  customTaskTypes: z.array(z.string().trim().min(2).max(40)).max(20).optional(),
  defaultUserSettings: userConfigPatchSchema,
});

authCompanyRouter.put(
  '/company',
  requireAuth,
  requireAdminPanelAccess,
  requirePermission('settings', 'edit'),
  async (req, res) => {
    const parsed = updateCompanySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid company payload', details: parsed.error.flatten() });
      return;
    }

    const existing = await db.findById('companies', req.auth!.companyId);
    if (!existing) {
      res.status(404).json({ error: 'Company not found.' });
      return;
    }

    const updated = await db.updateById('companies', existing._id, {
      name: parsed.data.name ?? existing.name,
      logo: parsed.data.logo ?? existing.logo,
      timezone: parsed.data.timezone ?? existing.timezone,
      featureSwitches: {
        ...existing.featureSwitches,
        ...(parsed.data.featureSwitches ?? {}),
      },
      customTaskTypes: parsed.data.customTaskTypes ?? existing.customTaskTypes,
      defaultUserSettings: {
        ...existing.defaultUserSettings,
        ...(parsed.data.defaultUserSettings ?? {}),
      },
    });

    await recordAuditLog({
      companyId: req.auth!.companyId,
      actorId: req.auth!.userId,
      actorName: req.currentUser!.name,
      action: 'update',
      entity: 'company',
      entityId: existing._id,
      beforeSummary: {
        name: existing.name,
        timezone: existing.timezone,
        featureSwitches: existing.featureSwitches,
      },
      afterSummary: {
        name: updated?.name,
        timezone: updated?.timezone,
        featureSwitches: updated?.featureSwitches,
      },
    });

    res.json(updated);
  }
);

// Branches CRUD
const branchSchema = z.object({
  name: z.string().trim().min(2).max(120),
  address: z.string().trim().max(300).optional().default(''),
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
  radiusMeters: z.number().finite().min(20).max(50000).default(100),
  workStartTime: z.string().regex(/^\d{2}:\d{2}$/).default('09:00'),
  workEndTime: z.string().regex(/^\d{2}:\d{2}$/).default('18:00'),
  workDays: z.array(z.number().int().min(0).max(6)).default([1, 2, 3, 4, 5, 6]),
  timezone: z.string().trim().min(3).max(60).default('Asia/Kolkata'),
});

authCompanyRouter.get(
  '/branches',
  requireAuth,
  requireAdminPanelAccess,
  requirePermission('branches', 'view'),
  async (req, res) => {
    const branches = await db.find('branches', (b) => b.companyId === req.auth!.companyId);
    res.json({ data: branches });
  }
);

authCompanyRouter.post(
  '/branches',
  requireAuth,
  requireAdminPanelAccess,
  requirePermission('branches', 'create'),
  async (req, res) => {
    const parsed = branchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid branch fields', details: parsed.error.flatten() });
      return;
    }
    const created = await db.insert('branches', {
      ...parsed.data,
      companyId: req.auth!.companyId,
    });
    await recordAuditLog({
      companyId: req.auth!.companyId,
      actorId: req.auth!.userId,
      actorName: req.currentUser!.name,
      action: 'create',
      entity: 'branch',
      entityId: created._id,
      afterSummary: { name: created.name, radiusMeters: created.radiusMeters },
    });
    void emitRealtimeEvent({
      entity: 'branch',
      id: created._id,
      action: 'created',
      payload: { name: created.name, radiusMeters: created.radiusMeters },
      audience: { companyId: req.auth!.companyId, companyWide: true },
    });
    res.status(201).json(created);
  }
);

authCompanyRouter.put(
  '/branches/:id',
  requireAuth,
  requireAdminPanelAccess,
  requirePermission('branches', 'edit'),
  async (req, res) => {
    const parsed = branchSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid branch update', details: parsed.error.flatten() });
      return;
    }
    const existing = await db.findById('branches', req.params.id);
    if (!existing || existing.companyId !== req.auth!.companyId) {
      res.status(404).json({ error: 'Branch not found.' });
      return;
    }
    const updated = await db.updateById('branches', existing._id, parsed.data);
    await recordAuditLog({
      companyId: req.auth!.companyId,
      actorId: req.auth!.userId,
      actorName: req.currentUser!.name,
      action: 'update',
      entity: 'branch',
      entityId: existing._id,
      beforeSummary: { name: existing.name, radiusMeters: existing.radiusMeters },
      afterSummary: { name: updated?.name, radiusMeters: updated?.radiusMeters },
    });
    void emitRealtimeEvent({
      entity: 'branch',
      id: existing._id,
      action: 'updated',
      payload: { name: updated?.name, radiusMeters: updated?.radiusMeters },
      audience: { companyId: req.auth!.companyId, companyWide: true },
    });
    res.json(updated);
  }
);

authCompanyRouter.delete(
  '/branches/:id',
  requireAuth,
  requireAdminPanelAccess,
  requirePermission('branches', 'delete'),
  async (req, res) => {
    const existing = await db.findById('branches', req.params.id);
    if (!existing || existing.companyId !== req.auth!.companyId) {
      res.status(404).json({ error: 'Branch not found.' });
      return;
    }
    await db.deleteById('branches', existing._id);
    await recordAuditLog({
      companyId: req.auth!.companyId,
      actorId: req.auth!.userId,
      actorName: req.currentUser!.name,
      action: 'delete',
      entity: 'branch',
      entityId: existing._id,
      beforeSummary: { name: existing.name },
    });
    void emitRealtimeEvent({
      entity: 'branch',
      id: existing._id,
      action: 'deleted',
      payload: { name: existing.name },
      audience: { companyId: req.auth!.companyId, companyWide: true },
    });
    res.json({ deleted: true });
  }
);

// Departments CRUD
const departmentSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(400).optional().default(''),
});

authCompanyRouter.get(
  '/departments',
  requireAuth,
  requireAdminPanelAccess,
  requirePermission('departments', 'view'),
  async (req, res) => {
    const departments = await db.find(
      'departments',
      (d) => d.companyId === req.auth!.companyId
    );
    res.json({ data: departments });
  }
);

authCompanyRouter.post(
  '/departments',
  requireAuth,
  requireAdminPanelAccess,
  requirePermission('departments', 'create'),
  async (req, res) => {
    const parsed = departmentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid department fields', details: parsed.error.flatten() });
      return;
    }
    const created = await db.insert('departments', {
      ...parsed.data,
      companyId: req.auth!.companyId,
    });
    await recordAuditLog({
      companyId: req.auth!.companyId,
      actorId: req.auth!.userId,
      actorName: req.currentUser!.name,
      action: 'create',
      entity: 'department',
      entityId: created._id,
      afterSummary: { name: created.name },
    });
    res.status(201).json(created);
  }
);

authCompanyRouter.put(
  '/departments/:id',
  requireAuth,
  requireAdminPanelAccess,
  requirePermission('departments', 'edit'),
  async (req, res) => {
    const parsed = departmentSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid department update', details: parsed.error.flatten() });
      return;
    }
    const existing = await db.findById('departments', req.params.id);
    if (!existing || existing.companyId !== req.auth!.companyId) {
      res.status(404).json({ error: 'Department not found.' });
      return;
    }
    const updated = await db.updateById('departments', existing._id, parsed.data);
    await recordAuditLog({
      companyId: req.auth!.companyId,
      actorId: req.auth!.userId,
      actorName: req.currentUser!.name,
      action: 'update',
      entity: 'department',
      entityId: existing._id,
      beforeSummary: { name: existing.name },
      afterSummary: { name: updated?.name },
    });
    res.json(updated);
  }
);

authCompanyRouter.delete(
  '/departments/:id',
  requireAuth,
  requireAdminPanelAccess,
  requirePermission('departments', 'delete'),
  async (req, res) => {
    const existing = await db.findById('departments', req.params.id);
    if (!existing || existing.companyId !== req.auth!.companyId) {
      res.status(404).json({ error: 'Department not found.' });
      return;
    }
    await db.deleteById('departments', existing._id);
    await recordAuditLog({
      companyId: req.auth!.companyId,
      actorId: req.auth!.userId,
      actorName: req.currentUser!.name,
      action: 'delete',
      entity: 'department',
      entityId: existing._id,
      beforeSummary: { name: existing.name },
    });
    res.json({ deleted: true });
  }
);

// Roles & Permission matrix
authCompanyRouter.get(
  '/roles',
  requireAuth,
  requireAdminPanelAccess,
  requirePermission('roles', 'view'),
  (_req, res) => {
    res.json({ data: Object.values(ROLE_PERMISSION_MATRIX) });
  }
);

// Audit Logs (Admin/Super Admin)
authCompanyRouter.get(
  '/audit-logs',
  requireAuth,
  requireAdminPanelAccess,
  requirePermission('auditLogs', 'view'),
  async (req, res) => {
    const logs = await db.find('auditLogs', (l) => l.companyId === req.auth!.companyId);
    logs.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    res.json({ data: logs.slice(0, 100) });
  }
);

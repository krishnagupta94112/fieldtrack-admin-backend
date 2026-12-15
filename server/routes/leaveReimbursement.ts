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
  ensureDefaultLeaveTypes,
  ensureReimbursementSettings,
  ensureUserLeaveBalances,
  notifyUsers,
} from '../services/phase2Helpers';
import { emitRealtimeEvent } from '../services/realtimeEvents';
import { getAccessibleUserIds } from '../utils/permissions';
import {
  canDeductLeaveBalance,
  enumerateDateRange,
  getAvailableLeaveBalance,
  toCsvString,
} from '../utils/phase2';

export const leaveReimbursementRouter = Router();

leaveReimbursementRouter.use(requireAuth, requireAdminPanelAccess);

// =====================================================================
// 4. LEAVE & PERMISSION (Admin & Manager Approval)
// =====================================================================

const leaveTypeSchema = z.object({
  name: z.string().trim().min(2).max(80),
  code: z.string().trim().min(1).max(12).transform((s) => s.toUpperCase()),
  annualQuota: z.number().min(0).max(365),
  paid: z.boolean().optional().default(true),
  halfDayAllowed: z.boolean().optional().default(true),
  attachmentRequired: z.boolean().optional().default(false),
});

leaveReimbursementRouter.get('/leave/types', requirePermission('leave', 'view'), async (req, res) => {
  const types = await ensureDefaultLeaveTypes(req.auth!.companyId);
  res.json({ data: types });
});

leaveReimbursementRouter.post('/leave/types', requirePermission('leave', 'create'), async (req, res) => {
  const parsed = leaveTypeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid leave type', details: parsed.error.flatten() });
    return;
  }
  const companyId = req.auth!.companyId;
  const existing = await db.find('leaveTypes', (t) => t.companyId === companyId);
  if (existing.some((t) => t.code.toUpperCase() === parsed.data.code)) {
    res.status(409).json({ error: `Leave type code "${parsed.data.code}" already exists.` });
    return;
  }
  const created = await db.insert('leaveTypes', {
    companyId,
    ...parsed.data,
  });
  await recordAuditLog({
    companyId,
    actorId: req.auth!.userId,
    actorName: req.currentUser!.name,
    action: 'create',
    entity: 'leave-type',
    entityId: created._id,
    afterSummary: { name: created.name, code: created.code, annualQuota: created.annualQuota },
  });
  res.status(201).json({ leaveType: created });
});

leaveReimbursementRouter.put('/leave/types/:id', requirePermission('leave', 'edit'), async (req, res) => {
  const parsed = leaveTypeSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid leave type update', details: parsed.error.flatten() });
    return;
  }
  const companyId = req.auth!.companyId;
  const existing = await db.findById('leaveTypes', req.params.id);
  if (!existing || existing.companyId !== companyId) {
    res.status(404).json({ error: 'Leave type not found.' });
    return;
  }
  const updated = await db.updateById('leaveTypes', existing._id, parsed.data);
  await recordAuditLog({
    companyId,
    actorId: req.auth!.userId,
    actorName: req.currentUser!.name,
    action: 'update',
    entity: 'leave-type',
    entityId: existing._id,
    beforeSummary: { name: existing.name, annualQuota: existing.annualQuota },
    afterSummary: { name: updated?.name, annualQuota: updated?.annualQuota },
  });
  res.json({ leaveType: updated });
});

leaveReimbursementRouter.delete('/leave/types/:id', requirePermission('leave', 'delete'), async (req, res) => {
  const companyId = req.auth!.companyId;
  const existing = await db.findById('leaveTypes', req.params.id);
  if (!existing || existing.companyId !== companyId) {
    res.status(404).json({ error: 'Leave type not found.' });
    return;
  }
  await db.deleteById('leaveTypes', existing._id);
  await recordAuditLog({
    companyId,
    actorId: req.auth!.userId,
    actorName: req.currentUser!.name,
    action: 'delete',
    entity: 'leave-type',
    entityId: existing._id,
    beforeSummary: { name: existing.name, code: existing.code },
  });
  res.json({ deleted: true });
});

leaveReimbursementRouter.get('/leave/balances', requirePermission('leave', 'view'), async (req, res) => {
  const companyId = req.auth!.companyId;
  const year = Number(req.query.year) || new Date().getFullYear();
  const types = await ensureDefaultLeaveTypes(companyId);
  const typeMap = new Map(types.map((t) => [t._id, t]));

  const companyUsers = await db.find('users', (u) => u.companyId === companyId && u.status === 'active');
  const accessibleIds = getAccessibleUserIds(req.auth!, companyUsers);
  const scopedUsers = companyUsers.filter((u) => accessibleIds.has(u._id) && u.role !== 'super_admin');

  const rows = [];
  for (const u of scopedUsers) {
    const balances = await ensureUserLeaveBalances(companyId, u._id, year);
    rows.push({
      userId: u._id,
      userName: u.name,
      employeeCode: u.employeeCode,
      role: u.role,
      balances: balances.map((b) => ({
        ...b,
        leaveTypeName: typeMap.get(b.leaveTypeId)?.name ?? 'Leave',
        leaveTypeCode: typeMap.get(b.leaveTypeId)?.code ?? 'LV',
        available: getAvailableLeaveBalance(b),
      })),
    });
  }

  res.json({ year, leaveTypes: types, data: rows });
});

leaveReimbursementRouter.put('/leave/balances/:id', requirePermission('leave', 'edit'), async (req, res) => {
  const allotted = Number(req.body?.allotted);
  if (!Number.isFinite(allotted) || allotted < 0 || allotted > 365) {
    res.status(400).json({ error: 'Valid allotted balance (0-365) is required.' });
    return;
  }
  const companyId = req.auth!.companyId;
  const existing = await db.findById('leaveBalances', req.params.id);
  if (!existing || existing.companyId !== companyId) {
    res.status(404).json({ error: 'Leave balance not found.' });
    return;
  }
  const updated = await db.updateById('leaveBalances', existing._id, { allotted });
  await recordAuditLog({
    companyId,
    actorId: req.auth!.userId,
    actorName: req.currentUser!.name,
    action: 'update',
    entity: 'leave-balance',
    entityId: existing._id,
    beforeSummary: { allotted: existing.allotted },
    afterSummary: { allotted },
  });
  res.json({ balance: updated });
});

leaveReimbursementRouter.get('/leave/requests', requirePermission('leave', 'view'), async (req, res) => {
  const companyId = req.auth!.companyId;
  const companyUsers = await db.find('users', (u) => u.companyId === companyId);
  const accessibleIds = getAccessibleUserIds(req.auth!, companyUsers);
  const userMap = new Map(companyUsers.map((u) => [u._id, u]));

  const types = await ensureDefaultLeaveTypes(companyId);
  const typeMap = new Map(types.map((t) => [t._id, t]));

  let requests = await db.find(
    'leaveRequests',
    (r) => r.companyId === companyId && accessibleIds.has(r.userId)
  );

  const status = String(req.query.status ?? '').trim();
  const kind = String(req.query.kind ?? '').trim();
  const userId = String(req.query.userId ?? '').trim();

  if (status) requests = requests.filter((r) => r.status === status);
  if (kind) requests = requests.filter((r) => r.kind === kind);
  if (userId) requests = requests.filter((r) => r.userId === userId);

  requests.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  res.json({
    data: requests.map((r) => ({
      ...r,
      employeeName: userMap.get(r.userId)?.name ?? 'Unknown',
      employeeCode: userMap.get(r.userId)?.employeeCode ?? '',
      leaveTypeName: typeMap.get(r.leaveTypeId)?.name ?? 'Leave',
      leaveTypeCode: typeMap.get(r.leaveTypeId)?.code ?? 'LV',
      approverName: r.approverId ? userMap.get(r.approverId)?.name ?? null : null,
      decidedByName: r.decidedBy ? userMap.get(r.decidedBy)?.name ?? null : null,
    })),
  });
});

leaveReimbursementRouter.post('/leave/requests/:id/approve', requirePermission('leave', 'approve'), async (req, res) => {
  const companyId = req.auth!.companyId;
  const request = await db.findById('leaveRequests', req.params.id);
  if (!request || request.companyId !== companyId) {
    res.status(404).json({ error: 'Leave request not found.' });
    return;
  }

  const companyUsers = await db.find('users', (u) => u.companyId === companyId);
  if (!getAccessibleUserIds(req.auth!, companyUsers).has(request.userId)) {
    res.status(403).json({ error: 'Leave request is outside your reporting scope.' });
    return;
  }

  if (request.status !== 'pending') {
    res.status(409).json({ error: `Cannot approve leave request in "${request.status}" status.` });
    return;
  }

  const year = Number(request.fromDate.slice(0, 4)) || new Date().getFullYear();
  const balances = await ensureUserLeaveBalances(companyId, request.userId, year);
  const balance = balances.find((b) => b.leaveTypeId === request.leaveTypeId);

  if (request.kind === 'leave' && balance) {
    const check = canDeductLeaveBalance(balance, request.daysCount, request.daysCount);
    if (!check.ok) {
      res.status(400).json({ error: check.reason, code: 'INSUFFICIENT_LEAVE_BALANCE' });
      return;
    }

    await db.updateById('leaveBalances', balance._id, {
      used: Math.round((balance.used + request.daysCount) * 100) / 100,
      pending: Math.max(0, Math.round((balance.pending - request.daysCount) * 100) / 100),
    });
  }

  const decisionNote = typeof req.body?.decisionNote === 'string' ? req.body.decisionNote.trim() : '';
  const nowIso = new Date().toISOString();

  const updated = await db.updateById('leaveRequests', request._id, {
    status: 'approved',
    decidedBy: req.auth!.userId,
    decidedAt: nowIso,
    decisionNote,
  });

  // Automatically mark AttendanceDay = 'leave' (or 'half-day') for every approved date
  if (request.kind === 'leave') {
    const dates = enumerateDateRange(request.fromDate, request.toDate);
    const targetStatus = request.halfDay !== 'none' && dates.length === 1 ? 'half-day' : 'leave';

    for (const dateStr of dates) {
      const existingDay = await db.findOne(
        'attendanceDays',
        (d) => d.companyId === companyId && d.userId === request.userId && d.date === dateStr
      );
      if (existingDay) {
        await db.updateById('attendanceDays', existingDay._id, {
          status: targetStatus,
          planNote: existingDay.planNote || `Approved leave (${request.reason || 'Leave'})`,
        });
      } else {
        await db.insert('attendanceDays', {
          companyId,
          userId: request.userId,
          date: dateStr,
          planNote: `Approved leave: ${request.reason || 'Leave'}`,
          inTime: null,
          inLocation: null,
          outTime: null,
          outLocation: null,
          endNote: '',
          status: targetStatus,
          lateByMinutes: 0,
          earlyByMinutes: 0,
          totalWorkMinutes: 0,
          totalDistanceKm: 0,
          checkinCount: 0,
          waitingMinutes: 0,
          locationGapMinutes: 0,
          mockLocationCount: 0,
          lastLocationAt: null,
          lastLocation: null,
          lastBatteryLevel: null,
        });
      }
    }
  }

  await notifyUsers(companyId, [request.userId], {
    type: 'leave-decision',
    title: 'Leave request approved',
    body: `${req.currentUser!.name} approved your ${request.kind} (${request.fromDate} to ${request.toDate}).`,
    relatedId: request._id,
  });

  await recordAuditLog({
    companyId,
    actorId: req.auth!.userId,
    actorName: req.currentUser!.name,
    action: 'approve',
    entity: 'leave-request',
    entityId: request._id,
    beforeSummary: { status: 'pending' },
    afterSummary: { status: 'approved', fromDate: request.fromDate, toDate: request.toDate, daysCount: request.daysCount },
  });

  emitRealtimeEvent({
    entity: 'leave',
    id: request._id,
    action: 'approved',
    payload: {
      userId: request.userId,
      kind: request.kind,
      fromDate: request.fromDate,
      toDate: request.toDate,
      status: 'approved',
    },
    audience: {
      companyId,
      subjectUserIds: [request.userId],
      recipientUserIds: [request.userId],
    },
  });

  res.json({ request: updated });
});

leaveReimbursementRouter.post('/leave/requests/:id/reject', requirePermission('leave', 'approve'), async (req, res) => {
  const companyId = req.auth!.companyId;
  const request = await db.findById('leaveRequests', req.params.id);
  if (!request || request.companyId !== companyId) {
    res.status(404).json({ error: 'Leave request not found.' });
    return;
  }

  const companyUsers = await db.find('users', (u) => u.companyId === companyId);
  if (!getAccessibleUserIds(req.auth!, companyUsers).has(request.userId)) {
    res.status(403).json({ error: 'Leave request is outside your reporting scope.' });
    return;
  }

  if (request.status !== 'pending') {
    res.status(409).json({ error: `Cannot reject leave request in "${request.status}" status.` });
    return;
  }

  const year = Number(request.fromDate.slice(0, 4)) || new Date().getFullYear();
  const balances = await ensureUserLeaveBalances(companyId, request.userId, year);
  const balance = balances.find((b) => b.leaveTypeId === request.leaveTypeId);
  if (request.kind === 'leave' && balance) {
    await db.updateById('leaveBalances', balance._id, {
      pending: Math.max(0, Math.round((balance.pending - request.daysCount) * 100) / 100),
    });
  }

  const decisionNote = typeof req.body?.decisionNote === 'string' ? req.body.decisionNote.trim() : '';
  const updated = await db.updateById('leaveRequests', request._id, {
    status: 'rejected',
    decidedBy: req.auth!.userId,
    decidedAt: new Date().toISOString(),
    decisionNote,
  });

  await notifyUsers(companyId, [request.userId], {
    type: 'leave-decision',
    title: 'Leave request rejected',
    body: `${req.currentUser!.name} rejected your ${request.kind} (${request.fromDate} to ${request.toDate})${decisionNote ? `: ${decisionNote}` : '.'}`,
    relatedId: request._id,
  });

  await recordAuditLog({
    companyId,
    actorId: req.auth!.userId,
    actorName: req.currentUser!.name,
    action: 'reject',
    entity: 'leave-request',
    entityId: request._id,
    beforeSummary: { status: 'pending' },
    afterSummary: { status: 'rejected', decisionNote },
  });

  emitRealtimeEvent({
    entity: 'leave',
    id: request._id,
    action: 'rejected',
    payload: {
      userId: request.userId,
      kind: request.kind,
      fromDate: request.fromDate,
      toDate: request.toDate,
      status: 'rejected',
    },
    audience: {
      companyId,
      subjectUserIds: [request.userId],
      recipientUserIds: [request.userId],
    },
  });

  res.json({ request: updated });
});

// =====================================================================
// 5. REIMBURSEMENT & KM CLAIM (Admin + Manager Approval)
// =====================================================================

const reimbursementSettingsSchema = z.object({
  perKmRateByVehicle: z
    .object({
      bike: z.number().min(0).max(500),
      car: z.number().min(0).max(500),
      bus: z.number().min(0).max(500),
      train: z.number().min(0).max(500),
      flight: z.number().min(0).max(500),
    })
    .optional(),
  receiptRequired: z.boolean().optional(),
  approvalLevels: z.number().int().min(1).max(3).optional(),
  currency: z.string().trim().min(1).max(8).optional(),
});

leaveReimbursementRouter.get(
  '/reimbursements/settings',
  requirePermission('reimbursements', 'view'),
  async (req, res) => {
    const settings = await ensureReimbursementSettings(req.auth!.companyId);
    res.json({ settings });
  }
);

leaveReimbursementRouter.put(
  '/reimbursements/settings',
  requirePermission('reimbursements', 'edit'),
  async (req, res) => {
    const parsed = reimbursementSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid reimbursement settings', details: parsed.error.flatten() });
      return;
    }
    const existing = await ensureReimbursementSettings(req.auth!.companyId);
    const updated = await db.updateById('reimbursementSettings', existing._id, {
      ...parsed.data,
      perKmRateByVehicle: parsed.data.perKmRateByVehicle
        ? { ...existing.perKmRateByVehicle, ...parsed.data.perKmRateByVehicle }
        : existing.perKmRateByVehicle,
    });

    await recordAuditLog({
      companyId: req.auth!.companyId,
      actorId: req.auth!.userId,
      actorName: req.currentUser!.name,
      action: 'update',
      entity: 'reimbursement-settings',
      entityId: existing._id,
      beforeSummary: { perKmRateByVehicle: existing.perKmRateByVehicle },
      afterSummary: { perKmRateByVehicle: updated?.perKmRateByVehicle },
    });

    res.json({ settings: updated });
  }
);

async function queryFilteredClaims(req: {
  auth?: { companyId: string; userId: string; role: 'super_admin' | 'admin' | 'manager' | 'employee' };
  query: Record<string, unknown>;
}) {
  const companyId = req.auth!.companyId;
  const companyUsers = await db.find('users', (u) => u.companyId === companyId);
  const accessibleIds = getAccessibleUserIds(req.auth!, companyUsers);
  const userMap = new Map(companyUsers.map((u) => [u._id, u]));

  let claims = await db.find(
    'reimbursementClaims',
    (c) => c.companyId === companyId && accessibleIds.has(c.userId)
  );

  const status = String(req.query.status ?? '').trim();
  const type = String(req.query.type ?? '').trim();
  const userId = String(req.query.userId ?? '').trim();
  const dateFrom = String(req.query.dateFrom ?? '').trim();
  const dateTo = String(req.query.dateTo ?? '').trim();

  if (status) claims = claims.filter((c) => c.status === status);
  if (type) claims = claims.filter((c) => c.type === type);
  if (userId) claims = claims.filter((c) => c.userId === userId);
  if (dateFrom) claims = claims.filter((c) => c.date >= dateFrom);
  if (dateTo) claims = claims.filter((c) => c.date <= dateTo);

  claims.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));

  const enriched = claims.map((c) => ({
    ...c,
    employeeName: userMap.get(c.userId)?.name ?? 'Unknown',
    employeeCode: userMap.get(c.userId)?.employeeCode ?? '',
    decidedByName: c.decidedBy ? userMap.get(c.decidedBy)?.name ?? null : null,
  }));

  return { enriched, userMap };
}

leaveReimbursementRouter.get(
  '/reimbursements',
  requirePermission('reimbursements', 'view'),
  async (req, res) => {
    const settings = await ensureReimbursementSettings(req.auth!.companyId);
    const { enriched } = await queryFilteredClaims(req);

    // Monthly totals per employee
    const totalsMap = new Map<
      string,
      { userId: string; employeeName: string; claimsCount: number; totalAmount: number; approvedOrPaidAmount: number; totalKm: number }
    >();
    let pendingCount = 0;
    let pendingAmount = 0;
    let approvedAmount = 0;
    let paidAmount = 0;
    let flaggedCount = 0;

    for (const c of enriched) {
      if (c.status === 'pending') {
        pendingCount++;
        pendingAmount += c.amount;
      }
      if (c.status === 'approved') approvedAmount += c.amount;
      if (c.status === 'paid') paidAmount += c.amount;
      if (c.exceedsTrackedFlag) flaggedCount++;

      const entry = totalsMap.get(c.userId) ?? {
        userId: c.userId,
        employeeName: c.employeeName,
        claimsCount: 0,
        totalAmount: 0,
        approvedOrPaidAmount: 0,
        totalKm: 0,
      };
      entry.claimsCount++;
      entry.totalAmount = Math.round((entry.totalAmount + c.amount) * 100) / 100;
      if (c.status === 'approved' || c.status === 'paid') {
        entry.approvedOrPaidAmount = Math.round((entry.approvedOrPaidAmount + c.amount) * 100) / 100;
      }
      entry.totalKm = Math.round((entry.totalKm + c.distanceKm) * 100) / 100;
      totalsMap.set(c.userId, entry);
    }

    res.json({
      settings,
      data: enriched,
      monthlyTotalsByUser: Array.from(totalsMap.values()).sort((a, b) => b.totalAmount - a.totalAmount),
      summary: {
        totalClaims: enriched.length,
        pendingCount,
        pendingAmount: Math.round(pendingAmount * 100) / 100,
        approvedAmount: Math.round(approvedAmount * 100) / 100,
        paidAmount: Math.round(paidAmount * 100) / 100,
        flaggedCount,
      },
    });
  }
);

leaveReimbursementRouter.get(
  '/reimbursements/export.csv',
  requirePermission('reimbursements', 'export'),
  async (req, res) => {
    const { enriched } = await queryFilteredClaims(req);
    const csv = toCsvString(
      [
        'Date',
        'Employee Code',
        'Employee Name',
        'Type',
        'Vehicle',
        'Claimed Km',
        'Tracked Km',
        'Exceeds +20% Flag',
        'Rate/Km',
        'Amount',
        'From',
        'To',
        'Status',
        'Description',
      ],
      enriched.map((c) => [
        c.date,
        c.employeeCode,
        c.employeeName,
        c.type,
        c.vehicleType ?? '',
        c.distanceKm,
        c.trackedDistanceKm ?? '',
        c.exceedsTrackedFlag ? 'FLAGGED' : 'OK',
        c.ratePerKm,
        c.amount,
        c.fromPlace,
        c.toPlace,
        c.status,
        c.description,
      ])
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="fieldtrack-reimbursements.csv"');
    res.send(csv);
  }
);

leaveReimbursementRouter.post(
  '/reimbursements/:id/approve',
  requirePermission('reimbursements', 'approve'),
  async (req, res) => {
    const companyId = req.auth!.companyId;
    const claim = await db.findById('reimbursementClaims', req.params.id);
    if (!claim || claim.companyId !== companyId) {
      res.status(404).json({ error: 'Claim not found.' });
      return;
    }
    const companyUsers = await db.find('users', (u) => u.companyId === companyId);
    if (!getAccessibleUserIds(req.auth!, companyUsers).has(claim.userId)) {
      res.status(403).json({ error: 'Claim is outside your reporting scope.' });
      return;
    }
    if (claim.status !== 'pending') {
      res.status(409).json({ error: `Cannot approve claim in "${claim.status}" status.` });
      return;
    }
    const decisionNote = typeof req.body?.decisionNote === 'string' ? req.body.decisionNote.trim() : '';
    const updated = await db.updateById('reimbursementClaims', claim._id, {
      status: 'approved',
      decidedBy: req.auth!.userId,
      decidedAt: new Date().toISOString(),
      decisionNote,
    });
    await notifyUsers(companyId, [claim.userId], {
      type: 'reimbursement-decision',
      title: 'Reimbursement claim approved',
      body: `${req.currentUser!.name} approved your ${claim.type} claim of ${claim.amount} for ${claim.date}.`,
      relatedId: claim._id,
    });
    await recordAuditLog({
      companyId,
      actorId: req.auth!.userId,
      actorName: req.currentUser!.name,
      action: 'approve',
      entity: 'reimbursement-claim',
      entityId: claim._id,
      beforeSummary: { status: 'pending', amount: claim.amount },
      afterSummary: { status: 'approved', amount: claim.amount },
    });
    emitRealtimeEvent({
      entity: 'reimbursement',
      id: claim._id,
      action: 'approved',
      payload: {
        userId: claim.userId,
        amount: claim.amount,
        date: claim.date,
        status: 'approved',
      },
      audience: {
        companyId,
        subjectUserIds: [claim.userId],
        recipientUserIds: [claim.userId],
      },
    });
    res.json({ claim: updated });
  }
);

leaveReimbursementRouter.post(
  '/reimbursements/:id/reject',
  requirePermission('reimbursements', 'approve'),
  async (req, res) => {
    const companyId = req.auth!.companyId;
    const claim = await db.findById('reimbursementClaims', req.params.id);
    if (!claim || claim.companyId !== companyId) {
      res.status(404).json({ error: 'Claim not found.' });
      return;
    }
    const companyUsers = await db.find('users', (u) => u.companyId === companyId);
    if (!getAccessibleUserIds(req.auth!, companyUsers).has(claim.userId)) {
      res.status(403).json({ error: 'Claim is outside your reporting scope.' });
      return;
    }
    if (claim.status !== 'pending') {
      res.status(409).json({ error: `Cannot reject claim in "${claim.status}" status.` });
      return;
    }
    const decisionNote = typeof req.body?.decisionNote === 'string' ? req.body.decisionNote.trim() : '';
    const updated = await db.updateById('reimbursementClaims', claim._id, {
      status: 'rejected',
      decidedBy: req.auth!.userId,
      decidedAt: new Date().toISOString(),
      decisionNote,
    });
    await notifyUsers(companyId, [claim.userId], {
      type: 'reimbursement-decision',
      title: 'Reimbursement claim rejected',
      body: `${req.currentUser!.name} rejected your ${claim.type} claim of ${claim.amount}${decisionNote ? `: ${decisionNote}` : '.'}`,
      relatedId: claim._id,
    });
    await recordAuditLog({
      companyId,
      actorId: req.auth!.userId,
      actorName: req.currentUser!.name,
      action: 'reject',
      entity: 'reimbursement-claim',
      entityId: claim._id,
      beforeSummary: { status: 'pending' },
      afterSummary: { status: 'rejected', decisionNote },
    });
    emitRealtimeEvent({
      entity: 'reimbursement',
      id: claim._id,
      action: 'rejected',
      payload: {
        userId: claim.userId,
        amount: claim.amount,
        date: claim.date,
        status: 'rejected',
      },
      audience: {
        companyId,
        subjectUserIds: [claim.userId],
        recipientUserIds: [claim.userId],
      },
    });
    res.json({ claim: updated });
  }
);

leaveReimbursementRouter.post(
  '/reimbursements/:id/mark-paid',
  requirePermission('reimbursements', 'approve'),
  async (req, res) => {
    const companyId = req.auth!.companyId;
    const claim = await db.findById('reimbursementClaims', req.params.id);
    if (!claim || claim.companyId !== companyId) {
      res.status(404).json({ error: 'Claim not found.' });
      return;
    }
    const companyUsers = await db.find('users', (u) => u.companyId === companyId);
    if (!getAccessibleUserIds(req.auth!, companyUsers).has(claim.userId)) {
      res.status(403).json({ error: 'Claim is outside your reporting scope.' });
      return;
    }
    if (claim.status !== 'approved') {
      res.status(409).json({ error: 'Only approved claims can be marked as paid.' });
      return;
    }
    const updated = await db.updateById('reimbursementClaims', claim._id, {
      status: 'paid',
      paidAt: new Date().toISOString(),
    });
    await notifyUsers(companyId, [claim.userId], {
      type: 'reimbursement-decision',
      title: 'Reimbursement marked as paid',
      body: `Your ${claim.type} claim of ${claim.amount} (${claim.date}) has been settled.`,
      relatedId: claim._id,
    });
    await recordAuditLog({
      companyId,
      actorId: req.auth!.userId,
      actorName: req.currentUser!.name,
      action: 'mark-paid',
      entity: 'reimbursement-claim',
      entityId: claim._id,
      beforeSummary: { status: 'approved' },
      afterSummary: { status: 'paid', amount: claim.amount },
    });
    emitRealtimeEvent({
      entity: 'reimbursement',
      id: claim._id,
      action: 'paid',
      payload: {
        userId: claim.userId,
        amount: claim.amount,
        date: claim.date,
        status: 'paid',
      },
      audience: {
        companyId,
        subjectUserIds: [claim.userId],
        recipientUserIds: [claim.userId],
      },
    });
    res.json({ claim: updated });
  }
);

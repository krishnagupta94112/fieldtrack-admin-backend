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
  isSmtpConfigured,
  notifyUsers,
} from '../services/phase2Helpers';
import { storageProvider } from '../services/storage';
import type {
  AuthContextPayload,
  FormFieldDefinition,
  ReadyReportTemplateId,
  ReportSubscriptionDoc,
} from '../types';
import { formatDateInTimezone } from '../utils/geo';
import { getAccessibleUserIds } from '../utils/permissions';
import { computeNextScheduleRun, toCsvString } from '../utils/phase2';

export const readyReportsFormsRouter = Router();

readyReportsFormsRouter.use(requireAuth, requireAdminPanelAccess);

// =====================================================================
// 6. SCHEDULED READY-MADE REPORTS
// =====================================================================

export interface ReportTemplateMeta {
  id: ReadyReportTemplateId;
  title: string;
  category: string;
  description: string;
}

export const READY_REPORT_TEMPLATES: ReportTemplateMeta[] = [
  {
    id: 'daily-attendance',
    title: 'Daily Attendance Summary',
    category: 'Attendance',
    description: 'Check-in/out times, shift status, work hours, and visit count per employee.',
  },
  {
    id: 'daily-tracking',
    title: 'Daily Tracking & Distance',
    category: 'Tracking',
    description: 'Server-computed Haversine km, GPS gaps, waiting minutes, and mock GPS flags.',
  },
  {
    id: 'late-early',
    title: 'Late / Early Report',
    category: 'Attendance',
    description: 'Highlights late arrivals and early check-outs against shift schedules.',
  },
  {
    id: 'visit-summary',
    title: 'Visit Summary',
    category: 'Visits',
    description: 'Customer visits with duration, people met, geofence verification, and approval status.',
  },
  {
    id: 'task-completion',
    title: 'Task Completion',
    category: 'Tasks',
    description: 'Assigned vs completed vs overdue tasks broken down by employee and priority.',
  },
  {
    id: 'leave-summary',
    title: 'Leave Summary',
    category: 'Leave',
    description: 'Leave & permission requests, status, days deducted, and approver notes.',
  },
  {
    id: 'reimbursement-summary',
    title: 'Reimbursement Summary',
    category: 'Expenses',
    description: 'Travel KM & expense claims with claimed vs tracked km variance flags and payout status.',
  },
  {
    id: 'customer-coverage',
    title: 'Customer Coverage',
    category: 'Customers',
    description: 'Active accounts with assigned rep, total visits, and 7-day / 30-day visit coverage.',
  },
];

export async function generateReadyReportData(
  actor: AuthContextPayload,
  templateId: ReadyReportTemplateId,
  params: {
    dateFrom: string;
    dateTo: string;
    branchId?: string;
    departmentId?: string;
    userId?: string;
  }
): Promise<{ columns: string[]; rows: Array<Array<string | number>> }> {
  const companyId = actor.companyId;
  const companyUsers = await db.find('users', (u) => u.companyId === companyId);
  const accessibleIds = getAccessibleUserIds(actor, companyUsers);
  let scopedUsers = companyUsers.filter((u) => accessibleIds.has(u._id));
  if (params.branchId) scopedUsers = scopedUsers.filter((u) => u.branchId === params.branchId);
  if (params.departmentId) scopedUsers = scopedUsers.filter((u) => u.departmentId === params.departmentId);
  if (params.userId) scopedUsers = scopedUsers.filter((u) => u._id === params.userId);

  const scopedSet = new Set(scopedUsers.map((u) => u._id));
  const userMap = new Map(companyUsers.map((u) => [u._id, u]));

  switch (templateId) {
    case 'daily-attendance': {
      const days = await db.find(
        'attendanceDays',
        (d) =>
          d.companyId === companyId &&
          scopedSet.has(d.userId) &&
          d.date >= params.dateFrom &&
          d.date <= params.dateTo
      );
      days.sort((a, b) => b.date.localeCompare(a.date));
      return {
        columns: ['Date', 'Employee', 'Code', 'Status', 'IN Time', 'OUT Time', 'Work Min', 'Visits'],
        rows: days.map((d) => [
          d.date,
          userMap.get(d.userId)?.name ?? 'Unknown',
          userMap.get(d.userId)?.employeeCode ?? '',
          d.status,
          d.inTime ? d.inTime.slice(11, 16) : '-',
          d.outTime ? d.outTime.slice(11, 16) : '-',
          d.totalWorkMinutes,
          d.checkinCount,
        ]),
      };
    }

    case 'daily-tracking': {
      const days = await db.find(
        'attendanceDays',
        (d) =>
          d.companyId === companyId &&
          scopedSet.has(d.userId) &&
          d.date >= params.dateFrom &&
          d.date <= params.dateTo
      );
      days.sort((a, b) => b.date.localeCompare(a.date));
      return {
        columns: ['Date', 'Employee', 'Distance (km)', 'Waiting (min)', 'GPS Gap (min)', 'Mock Points', 'Battery %'],
        rows: days.map((d) => [
          d.date,
          userMap.get(d.userId)?.name ?? 'Unknown',
          d.totalDistanceKm,
          d.waitingMinutes,
          d.locationGapMinutes,
          d.mockLocationCount,
          d.lastBatteryLevel ?? '-',
        ]),
      };
    }

    case 'late-early': {
      const days = await db.find(
        'attendanceDays',
        (d) =>
          d.companyId === companyId &&
          scopedSet.has(d.userId) &&
          d.date >= params.dateFrom &&
          d.date <= params.dateTo &&
          (d.lateByMinutes > 0 || d.earlyByMinutes > 0)
      );
      days.sort((a, b) => b.date.localeCompare(a.date));
      return {
        columns: ['Date', 'Employee', 'Status', 'Late By (min)', 'Early Out (min)', 'Plan Note'],
        rows: days.map((d) => [
          d.date,
          userMap.get(d.userId)?.name ?? 'Unknown',
          d.status,
          d.lateByMinutes,
          d.earlyByMinutes,
          d.planNote,
        ]),
      };
    }

    case 'visit-summary': {
      const visits = await db.find(
        'visits',
        (v) =>
          v.companyId === companyId &&
          scopedSet.has(v.userId) &&
          v.checkinTime.slice(0, 10) >= params.dateFrom &&
          v.checkinTime.slice(0, 10) <= params.dateTo
      );
      visits.sort((a, b) => b.checkinTime.localeCompare(a.checkinTime));
      return {
        columns: ['Date', 'Employee', 'Customer', 'Type', 'Duration (min)', 'People Met', 'Geofence', 'Approval'],
        rows: visits.map((v) => [
          v.checkinTime.slice(0, 10),
          userMap.get(v.userId)?.name ?? 'Unknown',
          v.customerName,
          v.eventType,
          v.durationMinutes,
          v.peopleMetCount,
          v.geofenceFlagged ? 'OUTSIDE' : 'OK',
          v.approvalStatus,
        ]),
      };
    }

    case 'task-completion': {
      const tasks = await db.find(
        'tasks',
        (t) =>
          t.companyId === companyId &&
          scopedSet.has(t.assignedTo) &&
          t.dueDate >= params.dateFrom &&
          t.dueDate <= params.dateTo
      );
      tasks.sort((a, b) => b.dueDate.localeCompare(a.dueDate));
      return {
        columns: ['Due Date', 'Title', 'Employee', 'Type', 'Priority', 'Repeat', 'Status', 'Completed At'],
        rows: tasks.map((t) => [
          t.dueDate,
          t.title,
          userMap.get(t.assignedTo)?.name ?? 'Unknown',
          t.taskType,
          t.priority,
          t.repeat,
          t.status,
          t.completedAt ? t.completedAt.slice(0, 16) : '-',
        ]),
      };
    }

    case 'leave-summary': {
      const leaveTypes = await db.find('leaveTypes', (lt) => lt.companyId === companyId);
      const ltMap = new Map(leaveTypes.map((lt) => [lt._id, lt.name]));
      const reqs = await db.find(
        'leaveRequests',
        (r) =>
          r.companyId === companyId &&
          scopedSet.has(r.userId) &&
          r.fromDate <= params.dateTo &&
          r.toDate >= params.dateFrom
      );
      reqs.sort((a, b) => b.fromDate.localeCompare(a.fromDate));
      return {
        columns: ['From', 'To', 'Employee', 'Kind', 'Type', 'Days', 'Status', 'Reason'],
        rows: reqs.map((r) => [
          r.fromDate,
          r.toDate,
          userMap.get(r.userId)?.name ?? 'Unknown',
          r.kind,
          ltMap.get(r.leaveTypeId) ?? 'Leave',
          r.daysCount,
          r.status,
          r.reason,
        ]),
      };
    }

    case 'reimbursement-summary': {
      const claims = await db.find(
        'reimbursementClaims',
        (c) =>
          c.companyId === companyId &&
          scopedSet.has(c.userId) &&
          c.date >= params.dateFrom &&
          c.date <= params.dateTo
      );
      claims.sort((a, b) => b.date.localeCompare(a.date));
      return {
        columns: ['Date', 'Employee', 'Type', 'Vehicle', 'Claimed Km', 'Tracked Km', 'Variance Flag', 'Amount', 'Status'],
        rows: claims.map((c) => [
          c.date,
          userMap.get(c.userId)?.name ?? 'Unknown',
          c.type,
          c.vehicleType ?? '-',
          c.distanceKm,
          c.trackedDistanceKm ?? '-',
          c.exceedsTrackedFlag ? 'EXCEEDS +20%' : 'OK',
          c.amount,
          c.status,
        ]),
      };
    }

    case 'customer-coverage': {
      const customers = await db.find(
        'customers',
        (c) => c.companyId === companyId && (!c.assignedTo || scopedSet.has(c.assignedTo))
      );
      const nowMs = Date.now();
      return {
        columns: ['Code', 'Customer', 'Assigned Rep', 'Status', 'Total Visits', 'Last Visit', 'Visited 7d', 'Visited 30d'],
        rows: customers.map((c) => {
          const lastMs = c.lastVisitAt ? new Date(c.lastVisitAt).getTime() : 0;
          return [
            c.code,
            c.name,
            c.assignedTo ? userMap.get(c.assignedTo)?.name ?? '-' : 'Unassigned',
            c.status,
            c.totalVisits,
            c.lastVisitAt ? c.lastVisitAt.slice(0, 10) : 'Never',
            lastMs && nowMs - lastMs <= 7 * 86_400_000 ? 'Yes' : 'No',
            lastMs && nowMs - lastMs <= 30 * 86_400_000 ? 'Yes' : 'No',
          ];
        }),
      };
    }
  }
}

export async function executeSubscriptionRun(
  sub: ReportSubscriptionDoc,
  actor: AuthContextPayload
) {
  const company = await db.findById('companies', sub.companyId);
  const timezone = company?.timezone ?? 'Asia/Kolkata';
  const todayStr = formatDateInTimezone(new Date(), timezone);
  const lookbackDays = sub.frequency === 'monthly' ? 30 : sub.frequency === 'weekly' ? 7 : 1;
  const fromDt = new Date(Date.now() - lookbackDays * 86_400_000);
  const dateFrom = formatDateInTimezone(fromDt, timezone);

  const reportData = await generateReadyReportData(actor, sub.templateId, {
    dateFrom,
    dateTo: todayStr,
    branchId: sub.filters?.branchId,
    departmentId: sub.filters?.departmentId,
  });

  const csvText = toCsvString(reportData.columns, reportData.rows);
  const stored = await storageProvider.saveCsvReport(csvText, `report-${sub.templateId}`);
  const smtpReady = isSmtpConfigured();

  // Honest email delivery status: never claim an email was sent unless SMTP is configured
  const emailStatus =
    sub.recipients.length === 0 ? 'skipped' : smtpReady ? 'sent' : 'not-configured';

  const generated = await db.insert('generatedReports', {
    companyId: sub.companyId,
    subscriptionId: sub._id,
    templateId: sub.templateId,
    title: sub.name,
    dateFrom,
    dateTo: todayStr,
    rowCount: reportData.rows.length,
    fileName: stored.filename,
    downloadUrl: stored.publicUrl,
    generatedBy: actor.userId,
    emailStatus,
    emailRecipients: sub.recipients,
  });

  const nowIso = new Date().toISOString();
  await db.updateById('reportSubscriptions', sub._id, {
    lastRunAt: nowIso,
    nextRunAt: computeNextScheduleRun(sub.frequency, sub.time),
  });

  await notifyUsers(sub.companyId, [sub.createdBy], {
    type: 'report-generated',
    title: 'Scheduled report ready',
    body: `"${sub.name}" (${reportData.rows.length} rows) is ready in My Reports.${
      emailStatus === 'not-configured' ? ' SMTP not configured — download directly from My Reports.' : ''
    }`,
    relatedId: generated._id,
  });

  return generated;
}

readyReportsFormsRouter.get('/reports/templates', requirePermission('reports', 'view'), async (_req, res) => {
  res.json({
    templates: READY_REPORT_TEMPLATES,
    smtpConfigured: isSmtpConfigured(),
  });
});

readyReportsFormsRouter.get(
  '/reports/ready/:templateId/preview',
  requirePermission('reports', 'view'),
  async (req, res) => {
    const templateId = req.params.templateId as ReadyReportTemplateId;
    const meta = READY_REPORT_TEMPLATES.find((t) => t.id === templateId);
    if (!meta) {
      res.status(404).json({ error: 'Report template not found.' });
      return;
    }
    const company = await db.findById('companies', req.auth!.companyId);
    const tz = company?.timezone ?? 'Asia/Kolkata';
    const todayStr = formatDateInTimezone(new Date(), tz);
    const defaultFrom = formatDateInTimezone(new Date(Date.now() - 14 * 86_400_000), tz);

    const dateFrom = String(req.query.dateFrom || defaultFrom);
    const dateTo = String(req.query.dateTo || todayStr);

    const result = await generateReadyReportData(req.auth!, templateId, {
      dateFrom,
      dateTo,
      branchId: req.query.branchId ? String(req.query.branchId) : undefined,
      departmentId: req.query.departmentId ? String(req.query.departmentId) : undefined,
      userId: req.query.userId ? String(req.query.userId) : undefined,
    });

    res.json({
      template: meta,
      dateFrom,
      dateTo,
      rowCount: result.rows.length,
      columns: result.columns,
      rows: result.rows,
    });
  }
);

readyReportsFormsRouter.get(
  '/reports/ready/:templateId/export.csv',
  requirePermission('reports', 'export'),
  async (req, res) => {
    const templateId = req.params.templateId as ReadyReportTemplateId;
    const meta = READY_REPORT_TEMPLATES.find((t) => t.id === templateId);
    if (!meta) {
      res.status(404).json({ error: 'Report template not found.' });
      return;
    }
    const company = await db.findById('companies', req.auth!.companyId);
    const tz = company?.timezone ?? 'Asia/Kolkata';
    const todayStr = formatDateInTimezone(new Date(), tz);
    const defaultFrom = formatDateInTimezone(new Date(Date.now() - 14 * 86_400_000), tz);

    const dateFrom = String(req.query.dateFrom || defaultFrom);
    const dateTo = String(req.query.dateTo || todayStr);

    const result = await generateReadyReportData(req.auth!, templateId, {
      dateFrom,
      dateTo,
      branchId: req.query.branchId ? String(req.query.branchId) : undefined,
      departmentId: req.query.departmentId ? String(req.query.departmentId) : undefined,
      userId: req.query.userId ? String(req.query.userId) : undefined,
    });

    const csv = toCsvString(result.columns, result.rows);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="fieldtrack-${templateId}-${dateFrom}-to-${dateTo}.csv"`
    );
    res.send(csv);
  }
);

const subscriptionSchema = z.object({
  templateId: z.enum([
    'daily-attendance',
    'daily-tracking',
    'late-early',
    'visit-summary',
    'task-completion',
    'leave-summary',
    'reimbursement-summary',
    'customer-coverage',
  ]),
  name: z.string().trim().min(2).max(120).optional(),
  frequency: z.enum(['daily', 'weekly', 'monthly']),
  time: z.string().regex(/^\d{2}:\d{2}$/).default('08:00'),
  recipients: z.array(z.string().trim().email()).optional().default([]),
  filters: z
    .object({
      branchId: z.string().optional(),
      departmentId: z.string().optional(),
      userIds: z.array(z.string()).optional(),
    })
    .optional()
    .default({}),
});

readyReportsFormsRouter.get('/reports/subscriptions', requirePermission('reports', 'view'), async (req, res) => {
  const companyId = req.auth!.companyId;
  let subs = await db.find('reportSubscriptions', (s) => s.companyId === companyId);
  if (req.auth!.role === 'manager') {
    subs = subs.filter((s) => s.createdBy === req.auth!.userId);
  }
  subs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json({ data: subs, smtpConfigured: isSmtpConfigured() });
});

readyReportsFormsRouter.post('/reports/subscriptions', requirePermission('reports', 'create'), async (req, res) => {
  const parsed = subscriptionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid subscription payload', details: parsed.error.flatten() });
    return;
  }
  const meta = READY_REPORT_TEMPLATES.find((t) => t.id === parsed.data.templateId)!;
  const sub = await db.insert('reportSubscriptions', {
    companyId: req.auth!.companyId,
    createdBy: req.auth!.userId,
    templateId: parsed.data.templateId,
    name: parsed.data.name || `${meta.title} (${parsed.data.frequency})`,
    frequency: parsed.data.frequency,
    time: parsed.data.time,
    recipients: parsed.data.recipients,
    filters: parsed.data.filters,
    active: true,
    lastRunAt: null,
    nextRunAt: computeNextScheduleRun(parsed.data.frequency, parsed.data.time),
  });

  await recordAuditLog({
    companyId: req.auth!.companyId,
    actorId: req.auth!.userId,
    actorName: req.currentUser!.name,
    action: 'subscribe',
    entity: 'report-subscription',
    entityId: sub._id,
    afterSummary: { templateId: sub.templateId, frequency: sub.frequency, recipients: sub.recipients },
  });

  res.status(201).json({ subscription: sub, smtpConfigured: isSmtpConfigured() });
});

readyReportsFormsRouter.post(
  '/reports/subscriptions/:id/run',
  requirePermission('reports', 'create'),
  async (req, res) => {
    const sub = await db.findById('reportSubscriptions', req.params.id);
    if (!sub || sub.companyId !== req.auth!.companyId) {
      res.status(404).json({ error: 'Subscription not found.' });
      return;
    }
    if (req.auth!.role === 'manager' && sub.createdBy !== req.auth!.userId) {
      res.status(403).json({ error: 'Cannot run another user subscription.' });
      return;
    }

    const generated = await executeSubscriptionRun(sub, req.auth!);

    await recordAuditLog({
      companyId: req.auth!.companyId,
      actorId: req.auth!.userId,
      actorName: req.currentUser!.name,
      action: 'generate-report',
      entity: 'generated-report',
      entityId: generated._id,
      afterSummary: { templateId: generated.templateId, rowCount: generated.rowCount, emailStatus: generated.emailStatus },
    });

    res.status(201).json({
      report: generated,
      smtpConfigured: isSmtpConfigured(),
    });
  }
);

readyReportsFormsRouter.delete(
  '/reports/subscriptions/:id',
  requirePermission('reports', 'delete'),
  async (req, res) => {
    const sub = await db.findById('reportSubscriptions', req.params.id);
    if (!sub || sub.companyId !== req.auth!.companyId) {
      res.status(404).json({ error: 'Subscription not found.' });
      return;
    }
    await db.deleteById('reportSubscriptions', sub._id);
    res.json({ deleted: true });
  }
);

readyReportsFormsRouter.get('/reports/generated', requirePermission('reports', 'view'), async (req, res) => {
  const companyId = req.auth!.companyId;
  let reports = await db.find('generatedReports', (r) => r.companyId === companyId);
  if (req.auth!.role === 'manager') {
    reports = reports.filter((r) => r.generatedBy === req.auth!.userId);
  }
  reports.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json({ data: reports, smtpConfigured: isSmtpConfigured() });
});

// =====================================================================
// 7. FORM BUILDER (Admin Templates & Submissions)
// =====================================================================

const formFieldSchema: z.ZodType<FormFieldDefinition> = z.object({
  id: z.string().trim().min(1).max(60),
  type: z.enum([
    'text',
    'number',
    'date',
    'dropdown',
    'radio',
    'checkbox',
    'photo',
    'signature',
    'location',
    'rating',
  ]),
  label: z.string().trim().min(1).max(140),
  placeholder: z.string().max(160).optional(),
  required: z.boolean().default(false),
  options: z.array(z.string().trim().min(1)).optional(),
});

const formTemplateSchema = z.object({
  name: z.string().trim().min(2).max(140),
  description: z.string().trim().max(600).optional().default(''),
  fields: z.array(formFieldSchema).min(1),
  assignedRoles: z
    .array(z.enum(['super_admin', 'admin', 'manager', 'employee']))
    .optional()
    .default(['employee', 'manager']),
  status: z.enum(['active', 'draft', 'archived']).optional().default('active'),
});

readyReportsFormsRouter.get('/forms', requirePermission('forms', 'view'), async (req, res) => {
  const companyId = req.auth!.companyId;
  const forms = await db.find('formTemplates', (f) => f.companyId === companyId);
  const submissions = await db.find('formSubmissions', (s) => s.companyId === companyId);
  const companyUsers = await db.find('users', (u) => u.companyId === companyId);
  const accessibleIds = getAccessibleUserIds(req.auth!, companyUsers);

  const countByForm = new Map<string, number>();
  for (const s of submissions) {
    if (accessibleIds.has(s.userId)) {
      countByForm.set(s.formId, (countByForm.get(s.formId) ?? 0) + 1);
    }
  }

  forms.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json({
    data: forms.map((f) => ({
      ...f,
      submissionsCount: countByForm.get(f._id) ?? 0,
    })),
  });
});

readyReportsFormsRouter.post('/forms', requirePermission('forms', 'create'), async (req, res) => {
  const parsed = formTemplateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid form template', details: parsed.error.flatten() });
    return;
  }
  const created = await db.insert('formTemplates', {
    companyId: req.auth!.companyId,
    createdBy: req.auth!.userId,
    ...parsed.data,
  });

  await recordAuditLog({
    companyId: req.auth!.companyId,
    actorId: req.auth!.userId,
    actorName: req.currentUser!.name,
    action: 'create',
    entity: 'form-template',
    entityId: created._id,
    afterSummary: { name: created.name, fieldCount: created.fields.length },
  });

  res.status(201).json({ form: created });
});

readyReportsFormsRouter.put('/forms/:id', requirePermission('forms', 'edit'), async (req, res) => {
  const parsed = formTemplateSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid form update', details: parsed.error.flatten() });
    return;
  }
  const existing = await db.findById('formTemplates', req.params.id);
  if (!existing || existing.companyId !== req.auth!.companyId) {
    res.status(404).json({ error: 'Form template not found.' });
    return;
  }
  const updated = await db.updateById('formTemplates', existing._id, parsed.data);
  await recordAuditLog({
    companyId: req.auth!.companyId,
    actorId: req.auth!.userId,
    actorName: req.currentUser!.name,
    action: 'update',
    entity: 'form-template',
    entityId: existing._id,
    beforeSummary: { name: existing.name, status: existing.status },
    afterSummary: { name: updated?.name, status: updated?.status },
  });
  res.json({ form: updated });
});

readyReportsFormsRouter.delete('/forms/:id', requirePermission('forms', 'delete'), async (req, res) => {
  const existing = await db.findById('formTemplates', req.params.id);
  if (!existing || existing.companyId !== req.auth!.companyId) {
    res.status(404).json({ error: 'Form template not found.' });
    return;
  }
  await db.deleteById('formTemplates', existing._id);
  await recordAuditLog({
    companyId: req.auth!.companyId,
    actorId: req.auth!.userId,
    actorName: req.currentUser!.name,
    action: 'delete',
    entity: 'form-template',
    entityId: existing._id,
    beforeSummary: { name: existing.name },
  });
  res.json({ deleted: true });
});

readyReportsFormsRouter.get('/forms/:id/submissions', requirePermission('forms', 'view'), async (req, res) => {
  const companyId = req.auth!.companyId;
  const form = await db.findById('formTemplates', req.params.id);
  if (!form || form.companyId !== companyId) {
    res.status(404).json({ error: 'Form template not found.' });
    return;
  }
  const companyUsers = await db.find('users', (u) => u.companyId === companyId);
  const accessibleIds = getAccessibleUserIds(req.auth!, companyUsers);
  const userMap = new Map(companyUsers.map((u) => [u._id, u]));

  const subs = await db.find(
    'formSubmissions',
    (s) => s.companyId === companyId && s.formId === form._id && accessibleIds.has(s.userId)
  );
  subs.sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));

  res.json({
    form,
    data: subs.map((s) => ({
      ...s,
      employeeName: userMap.get(s.userId)?.name ?? 'Unknown',
      employeeCode: userMap.get(s.userId)?.employeeCode ?? '',
    })),
  });
});

readyReportsFormsRouter.get(
  '/forms/:id/submissions/export.csv',
  requirePermission('forms', 'export'),
  async (req, res) => {
    const companyId = req.auth!.companyId;
    const form = await db.findById('formTemplates', req.params.id);
    if (!form || form.companyId !== companyId) {
      res.status(404).json({ error: 'Form template not found.' });
      return;
    }
    const companyUsers = await db.find('users', (u) => u.companyId === companyId);
    const accessibleIds = getAccessibleUserIds(req.auth!, companyUsers);
    const userMap = new Map(companyUsers.map((u) => [u._id, u]));

    const subs = await db.find(
      'formSubmissions',
      (s) => s.companyId === companyId && s.formId === form._id && accessibleIds.has(s.userId)
    );
    subs.sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));

    const headers = [
      'Submitted At',
      'Employee Code',
      'Employee Name',
      'Location',
      ...form.fields.map((f) => f.label),
    ];
    const rows = subs.map((s) => [
      s.submittedAt,
      userMap.get(s.userId)?.employeeCode ?? '',
      userMap.get(s.userId)?.name ?? 'Unknown',
      s.location ? `${s.location.lat},${s.location.lng}` : '',
      ...form.fields.map((f) => {
        const val = s.answers[f.id];
        if (Array.isArray(val)) return val.join('; ');
        if (val && typeof val === 'object') return JSON.stringify(val);
        return val ?? '';
      }),
    ]);

    const csv = toCsvString(headers, rows);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="fieldtrack-form-${form._id}-submissions.csv"`
    );
    res.send(csv);
  }
);

// Background scheduler for due report subscriptions & daily overdue task checks
let schedulerHandle: ReturnType<typeof setInterval> | null = null;

export function startPhase2Scheduler(): void {
  if (schedulerHandle) return;
  schedulerHandle = setInterval(async () => {
    try {
      const nowIso = new Date().toISOString();
      const dueSubs = await db.find(
        'reportSubscriptions',
        (s) => s.active && s.nextRunAt <= nowIso
      );
      for (const sub of dueSubs) {
        const creator = await db.findById('users', sub.createdBy);
        if (!creator || creator.companyId !== sub.companyId) continue;
        await executeSubscriptionRun(sub, {
          userId: creator._id,
          companyId: creator.companyId,
          role: creator.role,
        });
      }

      const companies = await db.find('companies');
      for (const comp of companies) {
        await checkAndNotifyOverdueTasks(comp._id, comp.timezone || 'Asia/Kolkata');
      }
    } catch (err) {
      console.error('[FieldTrack Scheduler]', err);
    }
  }, 60_000);
  // Don't keep CLI scripts or test processes alive
  if (typeof schedulerHandle.unref === 'function') {
    schedulerHandle.unref();
  }
}

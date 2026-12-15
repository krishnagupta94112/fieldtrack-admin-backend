import { db } from '../db/store';
import type {
  LeaveBalanceDoc,
  LeaveTypeDoc,
  NotificationType,
  ReimbursementSettingsDoc,
  UserDoc,
} from '../types';
import { formatDateInTimezone } from '../utils/geo';
import { emitRealtimeEvent } from './realtimeEvents';

export async function notifyUsers(
  companyId: string,
  recipientIds: string[],
  payload: {
    type: NotificationType;
    title: string;
    body: string;
    relatedId: string | null;
  }
): Promise<void> {
  const unique = Array.from(new Set(recipientIds.filter(Boolean)));
  for (const userId of unique) {
    const created = await db.insert('notifications', {
      companyId,
      userId,
      type: payload.type,
      title: payload.title,
      body: payload.body,
      relatedId: payload.relatedId,
      isRead: false,
    });
    emitRealtimeEvent({
      entity: 'notification',
      id: created._id,
      action: 'created',
      payload: {
        type: created.type,
        title: created.title,
        relatedId: created.relatedId,
      },
      audience: {
        companyId,
        recipientUserIds: [userId],
      },
    });
  }
}

export async function notifyManagersAndAdminsOfUser(
  companyId: string,
  subjectUser: Pick<UserDoc, '_id' | 'reportingTo'>,
  payload: {
    type: NotificationType;
    title: string;
    body: string;
    relatedId: string | null;
  },
  excludeActorId?: string
): Promise<void> {
  const companyUsers = await db.find('users', (u) => u.companyId === companyId && u.status === 'active');
  const recipients = new Set<string>();
  for (const u of companyUsers) {
    if (u.role === 'super_admin' || u.role === 'admin') {
      recipients.add(u._id);
    }
  }
  if (subjectUser.reportingTo) {
    recipients.add(subjectUser.reportingTo);
  }
  recipients.delete(subjectUser._id);
  if (excludeActorId) {
    recipients.delete(excludeActorId);
  }
  await notifyUsers(companyId, Array.from(recipients), payload);
}

export async function ensureDefaultLeaveTypes(companyId: string): Promise<LeaveTypeDoc[]> {
  const existing = await db.find('leaveTypes', (lt) => lt.companyId === companyId);
  if (existing.length > 0) return existing;

  return db.insertMany('leaveTypes', [
    {
      companyId,
      name: 'Casual Leave',
      code: 'CL',
      annualQuota: 12,
      paid: true,
      halfDayAllowed: true,
      attachmentRequired: false,
    },
    {
      companyId,
      name: 'Sick Leave',
      code: 'SL',
      annualQuota: 8,
      paid: true,
      halfDayAllowed: true,
      attachmentRequired: false,
    },
    {
      companyId,
      name: 'Earned Leave',
      code: 'EL',
      annualQuota: 15,
      paid: true,
      halfDayAllowed: false,
      attachmentRequired: false,
    },
  ]);
}

export async function ensureReimbursementSettings(
  companyId: string
): Promise<ReimbursementSettingsDoc> {
  const existing = await db.findOne('reimbursementSettings', (s) => s.companyId === companyId);
  if (existing) return existing;

  return db.insert('reimbursementSettings', {
    companyId,
    perKmRateByVehicle: {
      bike: 6,
      car: 12,
      bus: 3,
      train: 2.5,
      flight: 18,
    },
    receiptRequired: true,
    approvalLevels: 1,
    currency: 'INR',
  });
}

export async function ensureCompanyPhase2Defaults(companyId: string): Promise<void> {
  await ensureDefaultLeaveTypes(companyId);
  await ensureReimbursementSettings(companyId);
}

export async function ensureUserLeaveBalances(
  companyId: string,
  userId: string,
  year: number
): Promise<LeaveBalanceDoc[]> {
  const types = await ensureDefaultLeaveTypes(companyId);
  const existing = await db.find(
    'leaveBalances',
    (b) => b.companyId === companyId && b.userId === userId && b.year === year
  );
  const byType = new Map(existing.map((b) => [b.leaveTypeId, b]));
  const created: LeaveBalanceDoc[] = [];

  for (const lt of types) {
    if (!byType.has(lt._id)) {
      const doc = await db.insert('leaveBalances', {
        companyId,
        userId,
        leaveTypeId: lt._id,
        year,
        allotted: lt.annualQuota,
        used: 0,
        pending: 0,
      });
      created.push(doc);
    }
  }
  return [...existing, ...created];
}

/**
 * Checks open tasks past dueDate in company timezone and notifies assignee + reporting manager
 * at most once per calendar day (tracked via `overdueNotifiedDate`).
 * Invoked both by the server interval job and lazily on task list reads.
 */
export async function checkAndNotifyOverdueTasks(
  companyId: string,
  timezone: string
): Promise<number> {
  const todayStr = formatDateInTimezone(new Date(), timezone);
  const overdueTasks = await db.find(
    'tasks',
    (t) =>
      t.companyId === companyId &&
      (t.status === 'pending' || t.status === 'in-progress') &&
      t.dueDate < todayStr &&
      t.overdueNotifiedDate !== todayStr
  );

  if (overdueTasks.length === 0) return 0;

  const companyUsers = await db.find('users', (u) => u.companyId === companyId);
  const userMap = new Map(companyUsers.map((u) => [u._id, u]));

  let notified = 0;
  for (const task of overdueTasks) {
    const assignee = userMap.get(task.assignedTo);
    const recipients: string[] = [task.assignedTo];
    if (assignee?.reportingTo) {
      recipients.push(assignee.reportingTo);
    }
    await notifyUsers(companyId, recipients, {
      type: 'task-overdue',
      title: 'Overdue task reminder',
      body: `"${task.title}" assigned to ${assignee?.name ?? 'employee'} was due on ${task.dueDate}.`,
      relatedId: task._id,
    });
    await db.updateById('tasks', task._id, { overdueNotifiedDate: todayStr });
    notified++;
  }
  return notified;
}

export function isSmtpConfigured(): boolean {
  return Boolean(process.env.SMTP_HOST?.trim() && process.env.SMTP_USER?.trim());
}

import { Router } from 'express';
import { db } from '../db/store';
import {
  recordAuditLog,
  requireAdminPanelAccess,
  requireAuth,
  requirePermission,
} from '../middleware/auth';
import { emitRealtimeEvent } from '../services/realtimeEvents';
import type { AttendanceStatus } from '../types';
import { analyzeLocationStream, formatDateInTimezone } from '../utils/geo';
import { canAccessUser, getAccessibleUserIds } from '../utils/permissions';

export const adminDataRouter = Router();

adminDataRouter.use(requireAuth);

// Notifications (available to any authenticated user for their own notifications)
adminDataRouter.get('/notifications', async (req, res) => {
  const { companyId, userId } = req.auth!;
  const items = await db.find(
    'notifications',
    (n) => n.companyId === companyId && n.userId === userId
  );
  items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const unreadCount = items.filter((n) => !n.isRead).length;
  res.json({ data: items, unreadCount });
});

adminDataRouter.post('/notifications/:id/read', async (req, res) => {
  const { companyId, userId } = req.auth!;
  const notif = await db.findById('notifications', req.params.id);
  if (!notif || notif.companyId !== companyId || notif.userId !== userId) {
    res.status(404).json({ error: 'Notification not found.' });
    return;
  }
  const updated = await db.updateById('notifications', notif._id, { isRead: true });
  emitRealtimeEvent({
    entity: 'notification',
    id: notif._id,
    action: 'updated',
    payload: { isRead: true },
    audience: { companyId, recipientUserIds: [userId] },
  });
  res.json(updated);
});

adminDataRouter.post('/notifications/read-all', async (req, res) => {
  const { companyId, userId } = req.auth!;
  const unread = await db.find(
    'notifications',
    (n) => n.companyId === companyId && n.userId === userId && !n.isRead
  );
  for (const n of unread) {
    await db.updateById('notifications', n._id, { isRead: true });
  }
  if (unread.length > 0) {
    emitRealtimeEvent({
      entity: 'notification',
      id: 'all',
      action: 'updated',
      payload: { markedRead: unread.length },
      audience: { companyId, recipientUserIds: [userId] },
    });
  }
  res.json({ markedRead: unread.length });
});

// Admin Panel endpoints below reject employee role
adminDataRouter.use(requireAdminPanelAccess);

// GET /api/dashboard?date=YYYY-MM-DD
adminDataRouter.get('/dashboard', requirePermission('dashboard', 'view'), async (req, res) => {
  const companyId = req.auth!.companyId;
  const company = await db.findById('companies', companyId);
  const timezone = company?.timezone ?? 'Asia/Kolkata';
  const dateStr =
    typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
      ? req.query.date
      : formatDateInTimezone(new Date(), timezone);

  const companyUsers = await db.find('users', (u) => u.companyId === companyId);
  const accessibleIds = getAccessibleUserIds(req.auth!, companyUsers);
  const activeScopedUsers = companyUsers.filter(
    (u) => accessibleIds.has(u._id) && u.status === 'active'
  );
  const trackedUsers = activeScopedUsers.filter((u) => u.role !== 'super_admin');
  const trackedIdSet = new Set(trackedUsers.map((u) => u._id));

  const allDays = await db.find('attendanceDays', (d) => d.companyId === companyId);
  const dayRecords = allDays.filter((d) => d.date === dateStr && trackedIdSet.has(d.userId));
  const dayByUser = new Map(dayRecords.map((d) => [d.userId, d]));

  const attendanceCounts: Record<AttendanceStatus, number> = {
    present: 0,
    absent: 0,
    'half-day': 0,
    leave: 0,
    'weekly-off': 0,
    holiday: 0,
  };

  let onTimeCount = 0;
  let lateCount = 0;
  let totalDistanceKm = 0;

  for (const u of trackedUsers) {
    const rec = dayByUser.get(u._id);
    if (!rec) {
      attendanceCounts.absent++;
      continue;
    }
    attendanceCounts[rec.status]++;
    if (rec.status === 'present' || rec.status === 'half-day') {
      if (rec.lateByMinutes > 0) lateCount++;
      else onTimeCount++;
    }
    totalDistanceKm += rec.totalDistanceKm;
  }

  const dayIdSet = new Set(dayRecords.map((d) => d._id));
  const visits = await db.find(
    'visits',
    (v) => v.companyId === companyId && dayIdSet.has(v.attendanceDayId)
  );
  const completedVisits = visits.filter((v) => v.status === 'completed').length;
  const ongoingVisits = visits.filter((v) => v.status === 'ongoing').length;

  const branches = await db.find('branches', (b) => b.companyId === companyId);
  const departments = await db.find('departments', (d) => d.companyId === companyId);

  // 10-day trend series ending on dateStr
  const [y, m, d] = dateStr.split('-').map(Number);
  const trend: Array<{ date: string; present: number; distanceKm: number; visits: number }> = [];
  for (let i = 9; i >= 0; i--) {
    const dt = new Date(Date.UTC(y, m - 1, d - i, 6, 0, 0));
    const dtKey = formatDateInTimezone(dt, timezone);
    const dtDays = allDays.filter((rec) => rec.date === dtKey && trackedIdSet.has(rec.userId));
    const presentCnt = dtDays.filter(
      (rec) => rec.status === 'present' || rec.status === 'half-day'
    ).length;
    const dist = dtDays.reduce((acc, rec) => acc + rec.totalDistanceKm, 0);
    const vis = dtDays.reduce((acc, rec) => acc + rec.checkinCount, 0);
    trend.push({
      date: dtKey,
      present: presentCnt,
      distanceKm: Math.round(dist * 10) / 10,
      visits: vis,
    });
  }

  // Recent activity (visits + check-ins on selected date)
  const userMap = new Map(companyUsers.map((u) => [u._id, u]));
  const recentActivity = [
    ...visits.map((v) => ({
      id: v._id,
      userId: v.userId,
      userName: userMap.get(v.userId)?.name ?? 'Field Agent',
      action: v.status === 'completed' ? `Checked out · ${v.customerName}` : `Checked in · ${v.customerName}`,
      timestamp: v.checkoutTime ?? v.checkinTime,
      status: v.status === 'completed' ? 'completed' : 'ongoing',
      approvalStatus: v.approvalStatus,
    })),
    ...dayRecords
      .filter((rec) => rec.inTime)
      .map((rec) => ({
        id: `in-${rec._id}`,
        userId: rec.userId,
        userName: userMap.get(rec.userId)?.name ?? 'Field Agent',
        action: rec.lateByMinutes > 0 ? `Clocked IN (${rec.lateByMinutes}m late)` : 'Clocked IN on time',
        timestamp: rec.inTime!,
        status: rec.lateByMinutes > 0 ? 'late' : 'present',
        approvalStatus: 'not-required' as const,
      })),
  ]
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
    .slice(0, 8);

  const notifications = await db.find(
    'notifications',
    (n) => n.companyId === companyId && n.userId === req.auth!.userId
  );
  notifications.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  // Phase 2 scoped summary metrics (Tasks, Leave Pending, Reimbursement Pending)
  const scopedTasks = await db.find(
    'tasks',
    (t) => t.companyId === companyId && accessibleIds.has(t.assignedTo)
  );
  const openTasks = scopedTasks.filter((t) => t.status === 'pending' || t.status === 'in-progress');
  const overdueTasksCount = openTasks.filter((t) => t.dueDate < dateStr).length;

  const pendingLeaves = await db.find(
    'leaveRequests',
    (lr) =>
      lr.companyId === companyId &&
      lr.status === 'pending' &&
      accessibleIds.has(lr.userId)
  );

  const pendingReimbursements = await db.find(
    'reimbursementClaims',
    (rc) =>
      rc.companyId === companyId &&
      rc.status === 'pending' &&
      accessibleIds.has(rc.userId)
  );
  const reimbSettings = await db.findOne(
    'reimbursementSettings',
    (s) => s.companyId === companyId
  );

  res.json({
    date: dateStr,
    timezone,
    attendance: attendanceCounts,
    punctuality: {
      onTime: onTimeCount,
      late: lateCount,
    },
    visits: {
      total: visits.length,
      completed: completedVisits,
      ongoing: ongoingVisits,
    },
    totalDistanceKm: Math.round(totalDistanceKm * 100) / 100,
    organisation: {
      users: activeScopedUsers.length,
      fieldStaff: trackedUsers.length,
      managers: activeScopedUsers.filter((u) => u.role === 'manager').length,
      branches: branches.length,
      departments: departments.length,
    },
    phase2: {
      tasks: {
        total: scopedTasks.length,
        pending: scopedTasks.filter((t) => t.status === 'pending').length,
        inProgress: scopedTasks.filter((t) => t.status === 'in-progress').length,
        completed: scopedTasks.filter((t) => t.status === 'completed').length,
        overdue: overdueTasksCount,
      },
      leavePendingApprovals: pendingLeaves.length,
      reimbursementPending: {
        count: pendingReimbursements.length,
        totalAmount:
          Math.round(pendingReimbursements.reduce((acc, c) => acc + c.amount, 0) * 100) / 100,
        flaggedCount: pendingReimbursements.filter((c) => c.exceedsTrackedFlag).length,
        currency: reimbSettings?.currency ?? 'INR',
      },
    },
    trend,
    recentActivity,
    recentNotifications: notifications.slice(0, 6),
  });
});

// GET /api/tracking
adminDataRouter.get('/tracking', requirePermission('tracking', 'view'), async (req, res) => {
  const companyId = req.auth!.companyId;
  const company = await db.findById('companies', companyId);
  const timezone = company?.timezone ?? 'Asia/Kolkata';
  const dateStr =
    typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
      ? req.query.date
      : formatDateInTimezone(new Date(), timezone);

  const statusFilter = String(req.query.status ?? '').trim(); // present | absent | all
  const managerId = String(req.query.managerId ?? '').trim();
  const branchId = String(req.query.branchId ?? '').trim();
  const departmentId = String(req.query.departmentId ?? '').trim();
  const search = String(req.query.search ?? '').trim().toLowerCase();

  const companyUsers = await db.find('users', (u) => u.companyId === companyId);
  const accessibleIds = getAccessibleUserIds(req.auth!, companyUsers);

  const branches = await db.find('branches', (b) => b.companyId === companyId);
  const departments = await db.find('departments', (d) => d.companyId === companyId);
  const branchMap = new Map(branches.map((b) => [b._id, b.name]));
  const deptMap = new Map(departments.map((d) => [d._id, d.name]));

  const dayRecords = await db.find(
    'attendanceDays',
    (d) => d.companyId === companyId && d.date === dateStr
  );
  const dayByUser = new Map(dayRecords.map((d) => [d.userId, d]));

  const allPoints = await db.find(
    'locationPoints',
    (p) => p.companyId === companyId
  );
  const pointCountByDay = new Map<string, number>();
  for (const pt of allPoints) {
    pointCountByDay.set(pt.attendanceDayId, (pointCountByDay.get(pt.attendanceDayId) ?? 0) + 1);
  }

  const rows = companyUsers
    .filter((u) => {
      if (!accessibleIds.has(u._id) || u.status !== 'active') return false;
      if (u.role === 'super_admin') return false;
      if (managerId && u.reportingTo !== managerId) return false;
      if (branchId && u.branchId !== branchId) return false;
      if (departmentId && u.departmentId !== departmentId) return false;
      if (search) {
        const hay = `${u.name} ${u.jobTitle} ${u.employeeCode} ${u.email}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    })
    .map((u) => {
      const rec = dayByUser.get(u._id);
      const isPresent = Boolean(rec && (rec.status === 'present' || rec.status === 'half-day'));
      return {
        userId: u._id,
        name: u.name,
        role: u.role,
        jobTitle: u.jobTitle,
        employeeCode: u.employeeCode,
        branchId: u.branchId,
        branchName: u.branchId ? branchMap.get(u.branchId) ?? null : null,
        departmentId: u.departmentId,
        departmentName: u.departmentId ? deptMap.get(u.departmentId) ?? null : null,
        attendanceStatus: rec?.status ?? 'absent',
        isPresent,
        isLive: Boolean(rec && rec.inTime && !rec.outTime),
        inTime: rec?.inTime ?? null,
        outTime: rec?.outTime ?? null,
        lateByMinutes: rec?.lateByMinutes ?? 0,
        totalDistanceKm: rec?.totalDistanceKm ?? 0,
        totalWorkMinutes: rec?.totalWorkMinutes ?? 0,
        checkinCount: rec?.checkinCount ?? 0,
        waitingMinutes: rec?.waitingMinutes ?? 0,
        locationGapMinutes: rec?.locationGapMinutes ?? 0,
        mockLocationCount: rec?.mockLocationCount ?? 0,
        lastLocation: rec?.lastLocation ?? null,
        lastLocationAt: rec?.lastLocationAt ?? null,
        lastBatteryLevel: rec?.lastBatteryLevel ?? null,
        pointCount: rec ? pointCountByDay.get(rec._id) ?? 0 : 0,
      };
    })
    .filter((row) => {
      if (statusFilter === 'present') return row.isPresent;
      if (statusFilter === 'absent') return !row.isPresent;
      return true;
    });

  // Sort present + live employees first, then by distance desc
  rows.sort((a, b) => Number(b.isPresent) - Number(a.isPresent) || b.totalDistanceKm - a.totalDistanceKm);

  res.json({
    date: dateStr,
    timezone,
    data: rows,
    counts: {
      present: rows.filter((r) => r.isPresent).length,
      absent: rows.filter((r) => !r.isPresent).length,
    },
  });
});

// GET /api/tracking/:userId/day?date=YYYY-MM-DD
adminDataRouter.get(
  '/tracking/:userId/day',
  requirePermission('tracking', 'view'),
  async (req, res) => {
    const companyId = req.auth!.companyId;
    const company = await db.findById('companies', companyId);
    const timezone = company?.timezone ?? 'Asia/Kolkata';
    const dateStr =
      typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
        ? req.query.date
        : formatDateInTimezone(new Date(), timezone);

    const companyUsers = await db.find('users', (u) => u.companyId === companyId);
    const targetUser = companyUsers.find((u) => u._id === req.params.userId);
    if (!targetUser || !canAccessUser(req.auth!, targetUser, companyUsers)) {
      res.status(404).json({ error: 'Employee not found or outside your reporting scope.' });
      return;
    }

    const day = await db.findOne(
      'attendanceDays',
      (d) => d.companyId === companyId && d.userId === targetUser._id && d.date === dateStr
    );

    if (!day) {
      res.json({
        date: dateStr,
        timezone,
        user: {
          _id: targetUser._id,
          name: targetUser.name,
          jobTitle: targetUser.jobTitle,
          employeeCode: targetUser.employeeCode,
          role: targetUser.role,
        },
        attendanceDay: null,
        points: [],
        segments: [],
        visits: [],
        timeline: [],
        summary: {
          totalWorkMinutes: 0,
          totalDistanceKm: 0,
          checkinCount: 0,
          waitingMinutes: 0,
          locationGapMinutes: 0,
          mockLocationCount: 0,
          validPointCount: 0,
          totalPointCount: 0,
          lastBatteryLevel: null,
          lastLocationAt: null,
        },
      });
      return;
    }

    const rawPoints = await db.find(
      'locationPoints',
      (p) => p.companyId === companyId && p.attendanceDayId === day._id
    );
    rawPoints.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

    const visits = await db.find(
      'visits',
      (v) => v.companyId === companyId && v.attendanceDayId === day._id
    );
    visits.sort((a, b) => new Date(a.checkinTime).getTime() - new Date(b.checkinTime).getTime());

    const analysis = analyzeLocationStream(rawPoints, visits, {
      trackingEnabled: targetUser.config.trackingEnabled,
      inTime: day.inTime,
      outTime: day.outTime,
    });

    interface TimelineEvent {
      id: string;
      type: 'in' | 'checkin' | 'checkout' | 'waiting' | 'gap' | 'mock' | 'out';
      timestamp: string;
      title: string;
      subtitle: string;
      location?: { lat: number; lng: number; address?: string };
      visitId?: string;
      photoUrl?: string | null;
      notes?: string;
      durationMinutes?: number;
      approvalStatus?: string;
    }

    const timeline: TimelineEvent[] = [];

    if (day.inTime) {
      timeline.push({
        id: `in-${day._id}`,
        type: 'in',
        timestamp: day.inTime,
        title: 'Attendance IN',
        subtitle:
          day.lateByMinutes > 0
            ? `${day.lateByMinutes}m late · ${day.planNote || 'Shift started'}`
            : `On time · ${day.planNote || 'Shift started'}`,
        location: day.inLocation ?? undefined,
      });
    }

    for (const v of visits) {
      timeline.push({
        id: `checkin-${v._id}`,
        type: 'checkin',
        timestamp: v.checkinTime,
        title: `Check-in · ${v.customerName}`,
        subtitle: `${v.eventType} · ${v.peopleMetCount} met · ${v.distanceFromPreviousKm} km from prev`,
        location: v.checkinLocation,
        visitId: v._id,
        photoUrl: v.photoUrl,
        notes: v.notes,
        approvalStatus: v.approvalStatus,
      });
      if (v.checkoutTime) {
        timeline.push({
          id: `checkout-${v._id}`,
          type: 'checkout',
          timestamp: v.checkoutTime,
          title: `Check-out · ${v.customerName}`,
          subtitle: `Duration ${v.durationMinutes} min${v.photoUrl ? ' · Photo verified' : ''}`,
          location: v.checkoutLocation ?? v.checkinLocation,
          visitId: v._id,
          photoUrl: v.photoUrl,
          notes: v.notes,
          durationMinutes: v.durationMinutes,
          approvalStatus: v.approvalStatus,
        });
      }
    }

    for (let i = 0; i < analysis.waitingClusters.length; i++) {
      const w = analysis.waitingClusters[i];
      timeline.push({
        id: `wait-${i}`,
        type: 'waiting',
        timestamp: w.startTime,
        title: `Stationary Waiting (${w.durationMinutes} min)`,
        subtitle: `Held position across ${w.pointCount} GPS readings outside scheduled visits`,
        location: w.location,
        durationMinutes: w.durationMinutes,
      });
    }

    for (let i = 0; i < analysis.gaps.length; i++) {
      const g = analysis.gaps[i];
      timeline.push({
        id: `gap-${i}`,
        type: 'gap',
        timestamp: g.startTime,
        title: `GPS Location Gap (${g.durationMinutes} min)`,
        subtitle: 'No GPS points received (>15 min threshold). Distance not extrapolated.',
        location: g.from,
        durationMinutes: g.durationMinutes,
      });
    }

    for (const m of analysis.mockPoints) {
      timeline.push({
        id: `mock-${m._id}`,
        type: 'mock',
        timestamp: m.timestamp,
        title: 'Mock Location Flagged',
        subtitle: `Simulated GPS detected (${m.latitude.toFixed(4)}, ${m.longitude.toFixed(4)}) · Excluded from route distance`,
        location: { lat: m.latitude, lng: m.longitude },
      });
    }

    if (day.outTime) {
      timeline.push({
        id: `out-${day._id}`,
        type: 'out',
        timestamp: day.outTime,
        title: 'Attendance OUT',
        subtitle: day.endNote || 'Shift completed',
        location: day.outLocation ?? undefined,
      });
    }

    timeline.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

    res.json({
      date: dateStr,
      timezone,
      user: {
        _id: targetUser._id,
        name: targetUser.name,
        jobTitle: targetUser.jobTitle,
        employeeCode: targetUser.employeeCode,
        role: targetUser.role,
      },
      attendanceDay: day,
      points: rawPoints,
      segments: analysis.segments,
      gaps: analysis.gaps,
      waitingClusters: analysis.waitingClusters,
      mockPoints: analysis.mockPoints,
      visits,
      timeline,
      summary: {
        totalWorkMinutes: day.totalWorkMinutes,
        totalDistanceKm: analysis.totalDistanceKm,
        checkinCount: visits.length,
        waitingMinutes: analysis.waitingMinutes,
        locationGapMinutes: analysis.locationGapMinutes,
        mockLocationCount: analysis.mockLocationCount,
        validPointCount: analysis.validPointCount,
        totalPointCount: analysis.totalPointCount,
        lastBatteryLevel: analysis.lastPoint?.batteryLevel ?? day.lastBatteryLevel,
        lastLocationAt: analysis.lastPoint?.timestamp ?? day.lastLocationAt,
      },
    });
  }
);

// Visit Approval / Rejection (Manager / Admin)
adminDataRouter.post(
  '/visits/:id/approve',
  requirePermission('visits', 'approve'),
  async (req, res) => {
    const companyId = req.auth!.companyId;
    const visit = await db.findById('visits', req.params.id);
    if (!visit || visit.companyId !== companyId) {
      res.status(404).json({ error: 'Visit not found.' });
      return;
    }

    const companyUsers = await db.find('users', (u) => u.companyId === companyId);
    const visitOwner = companyUsers.find((u) => u._id === visit.userId);
    if (!visitOwner || !canAccessUser(req.auth!, visitOwner, companyUsers)) {
      res.status(403).json({ error: 'Cannot approve visit outside your reporting scope.' });
      return;
    }

    const updated = await db.updateById('visits', visit._id, {
      approvalStatus: 'approved',
      approvedBy: req.auth!.userId,
    });

    await recordAuditLog({
      companyId,
      actorId: req.auth!.userId,
      actorName: req.currentUser!.name,
      action: 'visit-approval',
      entity: 'visit',
      entityId: visit._id,
      beforeSummary: { approvalStatus: visit.approvalStatus },
      afterSummary: { approvalStatus: 'approved' },
    });

    emitRealtimeEvent({
      entity: 'visit',
      id: visit._id,
      action: 'approved',
      payload: {
        userId: visit.userId,
        customerName: visit.customerName,
        approvalStatus: 'approved',
      },
      audience: {
        companyId,
        subjectUserIds: [visit.userId],
        recipientUserIds: [visit.userId],
      },
    });

    res.json({ visit: updated });
  }
);

adminDataRouter.post(
  '/visits/:id/reject',
  requirePermission('visits', 'approve'),
  async (req, res) => {
    const companyId = req.auth!.companyId;
    const visit = await db.findById('visits', req.params.id);
    if (!visit || visit.companyId !== companyId) {
      res.status(404).json({ error: 'Visit not found.' });
      return;
    }

    const companyUsers = await db.find('users', (u) => u.companyId === companyId);
    const visitOwner = companyUsers.find((u) => u._id === visit.userId);
    if (!visitOwner || !canAccessUser(req.auth!, visitOwner, companyUsers)) {
      res.status(403).json({ error: 'Cannot reject visit outside your reporting scope.' });
      return;
    }

    const updated = await db.updateById('visits', visit._id, {
      approvalStatus: 'rejected',
      approvedBy: req.auth!.userId,
    });

    await recordAuditLog({
      companyId,
      actorId: req.auth!.userId,
      actorName: req.currentUser!.name,
      action: 'visit-approval',
      entity: 'visit',
      entityId: visit._id,
      beforeSummary: { approvalStatus: visit.approvalStatus },
      afterSummary: { approvalStatus: 'rejected' },
    });

    emitRealtimeEvent({
      entity: 'visit',
      id: visit._id,
      action: 'rejected',
      payload: {
        userId: visit.userId,
        customerName: visit.customerName,
        approvalStatus: 'rejected',
      },
      audience: {
        companyId,
        subjectUserIds: [visit.userId],
        recipientUserIds: [visit.userId],
      },
    });

    res.json({ visit: updated });
  }
);

// Helper for Monthly Attendance Matrix
async function buildMonthlyAttendanceReport(
  actor: { userId: string; companyId: string; role: 'super_admin' | 'admin' | 'manager' | 'employee' },
  month: number,
  year: number
) {
  const companyId = actor.companyId;
  const company = await db.findById('companies', companyId);
  const timezone = company?.timezone ?? 'Asia/Kolkata';
  const todayStr = formatDateInTimezone(new Date(), timezone);

  const daysInMonth = new Date(year, month, 0).getDate();
  const monthPrefix = `${year}-${String(month).padStart(2, '0')}`;

  const companyUsers = await db.find('users', (u) => u.companyId === companyId);
  const accessibleIds = getAccessibleUserIds(actor, companyUsers);
  const scopedUsers = companyUsers.filter(
    (u) => accessibleIds.has(u._id) && u.role !== 'super_admin'
  );

  const branches = await db.find('branches', (b) => b.companyId === companyId);
  const branchMap = new Map(branches.map((b) => [b._id, b.name]));

  const monthRecords = await db.find(
    'attendanceDays',
    (d) => d.companyId === companyId && d.date.startsWith(monthPrefix)
  );
  const recordKey = new Map(monthRecords.map((d) => [`${d.userId}|${d.date}`, d]));

  const statusToCode: Record<AttendanceStatus, string> = {
    present: 'P',
    absent: 'A',
    leave: 'L',
    'half-day': 'H',
    'weekly-off': 'WO',
    holiday: 'HO',
  };

  let overallPresent = 0;
  let overallLate = 0;
  let overallAbsent = 0;
  let overallScheduled = 0;

  const rows = scopedUsers.map((u) => {
    const days: Array<{
      day: number;
      date: string;
      code: string;
      isLate: boolean;
      isEarly: boolean;
      workMinutes: number;
      distanceKm: number;
    }> = [];

    let present = 0;
    let absent = 0;
    let leave = 0;
    let halfDay = 0;
    let weeklyOff = 0;
    let holiday = 0;
    let lateCount = 0;
    let earlyCount = 0;
    let totalWorkMinutes = 0;
    let totalDistanceKm = 0;

    for (let dayNum = 1; dayNum <= daysInMonth; dayNum++) {
      const dateStr = `${monthPrefix}-${String(dayNum).padStart(2, '0')}`;
      const rec = recordKey.get(`${u._id}|${dateStr}`);
      const dow = new Date(`${dateStr}T12:00:00+05:30`).getDay();
      const isFuture = dateStr > todayStr;

      let code = '-';
      let isLate = false;
      let isEarly = false;

      if (rec) {
        code = statusToCode[rec.status];
        isLate = rec.lateByMinutes > 0;
        isEarly = rec.earlyByMinutes > 0;
        totalWorkMinutes += rec.totalWorkMinutes;
        totalDistanceKm += rec.totalDistanceKm;
        if (rec.status === 'present') {
          present++;
          overallPresent++;
          overallScheduled++;
        } else if (rec.status === 'half-day') {
          halfDay++;
          overallPresent += 0.5;
          overallScheduled++;
        } else if (rec.status === 'absent') {
          absent++;
          overallAbsent++;
          overallScheduled++;
        } else if (rec.status === 'leave') {
          leave++;
          overallScheduled++;
        } else if (rec.status === 'weekly-off') {
          weeklyOff++;
        } else if (rec.status === 'holiday') {
          holiday++;
        }
        if (isLate) {
          lateCount++;
          overallLate++;
        }
        if (isEarly) earlyCount++;
      } else if (!isFuture) {
        if (!u.config.workDays.includes(dow)) {
          code = 'WO';
          weeklyOff++;
        } else if (dateStr === todayStr) {
          code = 'A';
          absent++;
          overallAbsent++;
          overallScheduled++;
        } else {
          code = '-';
        }
      }

      days.push({
        day: dayNum,
        date: dateStr,
        code,
        isLate,
        isEarly,
        workMinutes: rec?.totalWorkMinutes ?? 0,
        distanceKm: rec?.totalDistanceKm ?? 0,
      });
    }

    return {
      userId: u._id,
      name: u.name,
      employeeCode: u.employeeCode,
      jobTitle: u.jobTitle,
      role: u.role,
      branchName: u.branchId ? branchMap.get(u.branchId) ?? '' : '',
      days,
      totals: {
        present,
        absent,
        leave,
        halfDay,
        weeklyOff,
        holiday,
        lateCount,
        earlyCount,
        totalWorkMinutes,
        totalDistanceKm: Math.round(totalDistanceKm * 100) / 100,
      },
    };
  });

  const presentPercent =
    overallScheduled > 0 ? Math.round((overallPresent / overallScheduled) * 100) : 0;

  return {
    month,
    year,
    daysInMonth,
    timezone,
    summary: {
      presentPercent,
      presentDays: overallPresent,
      scheduledDays: overallScheduled,
      lateIncidents: overallLate,
      absentIncidents: overallAbsent,
    },
    rows,
  };
}

function parseMonthYear(reqQuery: Record<string, unknown>, timezone: string) {
  const nowStr = formatDateInTimezone(new Date(), timezone);
  const [defaultYear, defaultMonth] = nowStr.split('-').map(Number);
  const month = Math.min(12, Math.max(1, Number(reqQuery.month ?? defaultMonth) || defaultMonth));
  const year = Math.min(2100, Math.max(2020, Number(reqQuery.year ?? defaultYear) || defaultYear));
  return { month, year };
}

function escapeCsvCell(value: string | number): string {
  const str = String(value);
  // Neutralize CSV formula injection (=, +, -, @)
  const safe = /^[=+\-@]/.test(str) ? `'${str}` : str;
  if (safe.includes(',') || safe.includes('"') || safe.includes('\n')) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

// GET /api/reports/attendance
adminDataRouter.get(
  '/reports/attendance',
  requirePermission('reports', 'view'),
  async (req, res) => {
    const company = await db.findById('companies', req.auth!.companyId);
    const { month, year } = parseMonthYear(
      req.query as Record<string, unknown>,
      company?.timezone ?? 'Asia/Kolkata'
    );
    const report = await buildMonthlyAttendanceReport(req.auth!, month, year);
    res.json(report);
  }
);

// GET /api/reports/attendance/export.csv
adminDataRouter.get(
  '/reports/attendance/export.csv',
  requirePermission('reports', 'export'),
  async (req, res) => {
    const company = await db.findById('companies', req.auth!.companyId);
    const { month, year } = parseMonthYear(
      req.query as Record<string, unknown>,
      company?.timezone ?? 'Asia/Kolkata'
    );
    const report = await buildMonthlyAttendanceReport(req.auth!, month, year);

    const headers = [
      'Employee Code',
      'Employee Name',
      'Role',
      'Branch',
      ...Array.from({ length: report.daysInMonth }, (_, i) => `Day ${i + 1}`),
      'Present',
      'Absent',
      'Leave',
      'Half Day',
      'Weekly Off',
      'Holiday',
      'Late Count',
      'Early Out Count',
      'Total Work Hours',
      'Total Distance (km)',
    ];

    const lines = [headers.map(escapeCsvCell).join(',')];

    for (const row of report.rows) {
      const cells: Array<string | number> = [
        row.employeeCode,
        row.name,
        row.jobTitle || row.role,
        row.branchName,
        ...row.days.map((d) => (d.isLate ? `${d.code}*` : d.code)),
        row.totals.present,
        row.totals.absent,
        row.totals.leave,
        row.totals.halfDay,
        row.totals.weeklyOff,
        row.totals.holiday,
        row.totals.lateCount,
        row.totals.earlyCount,
        (row.totals.totalWorkMinutes / 60).toFixed(1),
        row.totals.totalDistanceKm,
      ];
      lines.push(cells.map(escapeCsvCell).join(','));
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="fieldtrack-attendance-${year}-${String(month).padStart(2, '0')}.csv"`
    );
    res.send(lines.join('\n'));
  }
);

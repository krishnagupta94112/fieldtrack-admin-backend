import bcrypt from 'bcryptjs';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { db } from '../db/store';
import { requireAuth, sanitizeUserForClient, signAuthToken } from '../middleware/auth';
import { emitRealtimeEvent, emitThrottledLocationEvent } from '../services/realtimeEvents';
import { photoUploadMiddleware, storageProvider } from '../services/storage';
import type { AttendanceDayDoc, LocationPointDoc, UserDoc } from '../types';
import {
  analyzeLocationStream,
  computeEarlyByMinutes,
  computeLateByMinutes,
  formatDateInTimezone,
  haversineDistanceKm,
  isWithinGeofence,
} from '../utils/geo';
import {
  attendanceInSchema,
  attendanceOutSchema,
  locationBatchSchema,
  logMobileValidationRejection,
  resolveEffectiveGeofence,
  visitCheckinSchema,
  visitCheckoutSchema,
} from '../utils/mobileValidation';
import { phonesMatch } from '../utils/phone';

export const mobileRouter = Router();

const mobileLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many mobile login attempts. Please try again later.' },
});

async function notifyManagersAndAdmins(
  companyId: string,
  user: UserDoc,
  payload: {
    type:
      | 'attendance'
      | 'checkin'
      | 'checkout'
      | 'location-gap'
      | 'mock-location'
      | 'device-pin-request'
      | 'visit-geofence-flag';
    title: string;
    body: string;
    relatedId: string | null;
  }
) {
  const companyUsers = await db.find('users', (u) => u.companyId === companyId && u.status === 'active');
  const recipients = new Set<string>();
  for (const u of companyUsers) {
    if (u.role === 'super_admin' || u.role === 'admin') {
      recipients.add(u._id);
    }
  }
  if (user.reportingTo) {
    recipients.add(user.reportingTo);
  }
  recipients.delete(user._id);

  for (const recipientId of recipients) {
    const created = await db.insert('notifications', {
      companyId,
      userId: recipientId,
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
        recipientUserIds: [recipientId],
      },
    });
  }
}

async function recomputeAttendanceTotals(
  day: AttendanceDayDoc,
  user: UserDoc
): Promise<{
  day: AttendanceDayDoc;
  analysis: ReturnType<typeof analyzeLocationStream>;
}> {
  const points = await db.find(
    'locationPoints',
    (p) => p.companyId === day.companyId && p.attendanceDayId === day._id
  );
  const visits = await db.find(
    'visits',
    (v) => v.companyId === day.companyId && v.attendanceDayId === day._id
  );

  const analysis = analyzeLocationStream(points, visits, {
    trackingEnabled: user.config.trackingEnabled,
    inTime: day.inTime,
    outTime: day.outTime,
  });

  const endRefMs = day.outTime
    ? new Date(day.outTime).getTime()
    : analysis.lastPoint
      ? new Date(analysis.lastPoint.timestamp).getTime()
      : day.inTime
        ? new Date(day.inTime).getTime()
        : Date.now();
  const inMs = day.inTime ? new Date(day.inTime).getTime() : endRefMs;
  const totalWorkMinutes = Math.max(0, Math.round((endRefMs - inMs) / 60_000));

  const updated = (await db.updateById('attendanceDays', day._id, {
    totalDistanceKm: analysis.totalDistanceKm,
    waitingMinutes: analysis.waitingMinutes,
    locationGapMinutes: analysis.locationGapMinutes,
    mockLocationCount: analysis.mockLocationCount,
    checkinCount: visits.length,
    totalWorkMinutes,
    lastLocationAt: analysis.lastPoint?.timestamp ?? day.lastLocationAt,
    lastLocation: analysis.lastPoint
      ? { lat: analysis.lastPoint.latitude, lng: analysis.lastPoint.longitude }
      : day.lastLocation,
    lastBatteryLevel: analysis.lastPoint?.batteryLevel ?? day.lastBatteryLevel,
  }))!;

  return { day: updated, analysis };
}

// POST /api/mobile/login
const mobileLoginSchema = z
  .object({
    phone: z.string().trim().min(3).optional(),
    email: z.string().trim().min(3).optional(),
    identifier: z.string().trim().min(3).optional(),
    password: z.string().min(1),
  })
  .refine((d) => Boolean(d.phone || d.email || d.identifier), {
    message: 'Mobile number or email is required.',
  });

mobileRouter.post('/login', mobileLoginLimiter, async (req, res) => {
  const parsed = mobileLoginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Mobile number (or email) and password are required.' });
    return;
  }

  const rawIdentifier = (
    parsed.data.phone ||
    parsed.data.identifier ||
    parsed.data.email ||
    ''
  ).trim();
  const identifierLower = rawIdentifier.toLowerCase();
  const looksLikeEmail = rawIdentifier.includes('@');

  const user = await db.findOne('users', (u) => {
    if (looksLikeEmail) {
      return Boolean(u.email) && u.email.toLowerCase() === identifierLower;
    }
    return (
      phonesMatch(u.phone, rawIdentifier) ||
      (Boolean(u.email) && u.email.toLowerCase() === identifierLower)
    );
  });
  if (!user) {
    res.status(401).json({ error: 'Invalid mobile number/email or password.' });
    return;
  }
  const ok = await bcrypt.compare(parsed.data.password, user.passwordHash);
  if (!ok) {
    res.status(401).json({ error: 'Invalid phone or password.' });
    return;
  }
  if (user.status !== 'active') {
    res.status(403).json({ error: `Account is ${user.status}.` });
    return;
  }

  const company = await db.findById('companies', user.companyId);
  const branch = user.branchId ? await db.findById('branches', user.branchId) : null;

  const token = signAuthToken({
    userId: user._id,
    companyId: user.companyId,
    role: user.role,
  });

  res.json({
    token,
    user: sanitizeUserForClient(user),
    config: user.config,
    companyFeatureSwitches: company?.featureSwitches ?? null,
    companyTimezone: company?.timezone ?? 'Asia/Kolkata',
    branch,
  });
});

// All remaining mobile endpoints require Bearer JWT
mobileRouter.use(requireAuth);

// GET /api/mobile/config
mobileRouter.get('/config', async (req, res) => {
  const user = req.currentUser!;
  const company = await db.findById('companies', user.companyId);
  const branch = user.branchId ? await db.findById('branches', user.branchId) : null;
  res.json({
    config: user.config,
    deviceSetupStatus: user.deviceSetupStatus,
    deviceId: user.deviceId,
    companyFeatureSwitches: company?.featureSwitches ?? null,
    companyTimezone: company?.timezone ?? 'Asia/Kolkata',
    branch,
  });
});

// POST /api/mobile/device/register
const deviceRegisterSchema = z.object({
  deviceId: z.string().trim().min(3).max(128),
  devicePin: z.string().regex(/^\d{4,6}$/),
});

mobileRouter.post('/device/register', async (req, res) => {
  const parsed = deviceRegisterSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid deviceId and 4-6 digit devicePin are required.' });
    return;
  }

  const user = req.currentUser!;
  const { deviceId, devicePin } = parsed.data;

  if (!user.devicePinHash) {
    res.status(400).json({ error: 'No device PIN configured. Ask your administrator to generate one.' });
    return;
  }

  const pinValid = await bcrypt.compare(devicePin, user.devicePinHash);
  if (!pinValid) {
    res.status(401).json({ error: 'Invalid device PIN.' });
    return;
  }

  // Case 1: First-time bind or same device re-registering
  if (!user.deviceId || user.deviceId === deviceId) {
    const updated = await db.updateById('users', user._id, {
      deviceId,
      pendingDeviceId: null,
      deviceSetupStatus: 'active',
    });
    res.json({
      bound: true,
      deviceSetupStatus: 'active',
      deviceId,
      user: updated ? sanitizeUserForClient(updated) : null,
    });
    return;
  }

  // Case 2: Different device attempting to take over -> block silently allowing, set reset-requested & notify admin
  await db.updateById('users', user._id, {
    pendingDeviceId: deviceId,
    deviceSetupStatus: 'reset-requested',
  });

  await notifyManagersAndAdmins(user.companyId, user, {
    type: 'device-pin-request',
    title: 'Device change approval requested',
    body: `${user.name} attempted to bind a different device (${deviceId}; current: ${user.deviceId}). Admin approval or PIN reset is required.`,
    relatedId: user._id,
  });

  res.status(409).json({
    bound: false,
    deviceSetupStatus: 'reset-requested',
    error:
      'Account is already bound to another device. A device change request has been sent to your administrator for approval.',
  });
});

// POST /api/mobile/attendance/in
mobileRouter.post('/attendance/in', async (req, res) => {
  const user = req.currentUser!;
  const parsed = attendanceInSchema.safeParse(req.body);
  if (!parsed.success) {
    const details = parsed.error.flatten();
    logMobileValidationRejection({
      endpoint: 'POST /api/mobile/attendance/in',
      userId: user._id,
      details,
    });
    res.status(400).json({ error: 'Invalid attendance IN payload', details });
    return;
  }

  const company = await db.findById('companies', user.companyId);
  const timezone = company?.timezone ?? 'Asia/Kolkata';
  const inTime = parsed.data.time ?? new Date().toISOString();
  const dateStr = formatDateInTimezone(inTime, timezone);

  // Reject double IN on the same company-timezone date
  const existingDay = await db.findOne(
    'attendanceDays',
    (d) => d.companyId === user.companyId && d.userId === user._id && d.date === dateStr
  );
  if (existingDay && existingDay.inTime) {
    res.status(409).json({
      error: `Attendance IN already marked for ${dateStr} at ${existingDay.inTime}. Double IN is not allowed.`,
    });
    return;
  }

  // Enforce location-restricted geofence when configured
  if (user.config.attendanceMethod === 'location-restricted') {
    const savedLoc = user.config.attendanceLocationId
      ? await db.findById('locations', user.config.attendanceLocationId)
      : null;
    const validSavedLoc = savedLoc && savedLoc.companyId === user.companyId ? savedLoc : null;

    let workLoc = null;
    if (user.workLocationId) {
      if (user.workLocationType === 'location') {
        const wl = await db.findById('locations', user.workLocationId);
        if (wl && wl.companyId === user.companyId) workLoc = wl;
      } else {
        const wb = await db.findById('branches', user.workLocationId);
        if (wb && wb.companyId === user.companyId) {
          workLoc = wb;
        } else {
          const wl = await db.findById('locations', user.workLocationId);
          if (wl && wl.companyId === user.companyId) workLoc = wl;
        }
      }
    }

    const rawBranch = user.branchId ? await db.findById('branches', user.branchId) : null;
    const validBranch = rawBranch && rawBranch.companyId === user.companyId ? rawBranch : null;

    const { geofence } = resolveEffectiveGeofence({
      userAttendanceLocation: user.config.attendanceLocation,
      savedLocation: validSavedLoc,
      workLocation: workLoc,
      branch: validBranch,
    });

    if (!geofence) {
      console.warn(
        `[FieldTrack][AttendanceGeofenceMissing] ${JSON.stringify({
          endpoint: 'POST /api/mobile/attendance/in',
          userId: user._id,
          employeeCode: user.employeeCode,
          branchId: user.branchId,
          branchName: validBranch?.name ?? null,
          workLocationId: user.workLocationId ?? null,
          attendanceLocationId: user.config.attendanceLocationId ?? null,
        })}`
      );
      res.status(400).json({
        error:
          'Attendance geofence coordinates and radius are not configured for your assigned branch or location. Ask your administrator to set latitude, longitude, and radius.',
        code: 'MISSING_ATTENDANCE_GEOFENCE',
      });
      return;
    }

    const check = isWithinGeofence(parsed.data.location, geofence, geofence.radiusMeters);
    if (!check.within) {
      console.warn(
        `[FieldTrack][AttendanceGeofenceRejected] ${JSON.stringify({
          endpoint: 'POST /api/mobile/attendance/in',
          userId: user._id,
          code: 'OUTSIDE_GEOFENCE',
          distanceMeters: check.distanceMeters,
          allowedRadiusMeters: geofence.radiusMeters,
        })}`
      );
      res.status(400).json({
        error: `Outside allowed attendance radius: you are ${check.distanceMeters}m away (allowed: ${geofence.radiusMeters}m).`,
        code: 'OUTSIDE_GEOFENCE',
        distanceMeters: check.distanceMeters,
        allowedRadiusMeters: geofence.radiusMeters,
      });
      return;
    }
  }

  const lateByMinutes = computeLateByMinutes(inTime, user.config.workStartTime, timezone);

  const day = existingDay
    ? (await db.updateById('attendanceDays', existingDay._id, {
        planNote: parsed.data.planNote,
        inTime,
        inLocation: parsed.data.location,
        status: 'present',
        lateByMinutes,
        lastLocationAt: inTime,
        lastLocation: parsed.data.location,
        lastBatteryLevel: parsed.data.batteryLevel ?? null,
      }))!
    : await db.insert('attendanceDays', {
        companyId: user.companyId,
        userId: user._id,
        date: dateStr,
        planNote: parsed.data.planNote,
        inTime,
        inLocation: parsed.data.location,
        outTime: null,
        outLocation: null,
        endNote: '',
        status: 'present',
        lateByMinutes,
        earlyByMinutes: 0,
        totalWorkMinutes: 0,
        totalDistanceKm: 0,
        checkinCount: 0,
        waitingMinutes: 0,
        locationGapMinutes: 0,
        mockLocationCount: 0,
        lastLocationAt: inTime,
        lastLocation: parsed.data.location,
        lastBatteryLevel: parsed.data.batteryLevel ?? null,
      });

  // Record initial IN location point
  await db.insert('locationPoints', {
    companyId: user.companyId,
    userId: user._id,
    attendanceDayId: day._id,
    timestamp: inTime,
    latitude: parsed.data.location.lat,
    longitude: parsed.data.location.lng,
    accuracyMeters: 10,
    speedKmh: 0,
    batteryLevel: parsed.data.batteryLevel ?? null,
    isMock: false,
    source: 'gps',
    clientPointId: `in-${day._id}`,
  });

  if (lateByMinutes > 0) {
    await notifyManagersAndAdmins(user.companyId, user, {
      type: 'attendance',
      title: 'Late attendance logged',
      body: `${user.name} clocked IN ${lateByMinutes} min late on ${dateStr}.`,
      relatedId: day._id,
    });
  }

  emitRealtimeEvent({
    entity: 'attendance',
    id: day._id,
    action: 'in',
    payload: {
      userId: user._id,
      userName: user.name,
      date: dateStr,
      inTime,
      lat: parsed.data.location.lat,
      lng: parsed.data.location.lng,
      lateByMinutes,
      status: day.status,
    },
    audience: {
      companyId: user.companyId,
      subjectUserIds: [user._id],
      recipientUserIds: [user._id],
    },
  });

  res.status(201).json({ attendanceDay: day });
});

// POST /api/mobile/attendance/out
mobileRouter.post('/attendance/out', async (req, res) => {
  const user = req.currentUser!;
  const parsed = attendanceOutSchema.safeParse(req.body);
  if (!parsed.success) {
    const details = parsed.error.flatten();
    logMobileValidationRejection({
      endpoint: 'POST /api/mobile/attendance/out',
      userId: user._id,
      details,
    });
    res.status(400).json({ error: 'Invalid attendance OUT payload', details });
    return;
  }
  const company = await db.findById('companies', user.companyId);
  const timezone = company?.timezone ?? 'Asia/Kolkata';
  const outTime = parsed.data.time ?? new Date().toISOString();
  const dateStr = formatDateInTimezone(outTime, timezone);

  const day = await db.findOne(
    'attendanceDays',
    (d) => d.companyId === user.companyId && d.userId === user._id && d.date === dateStr
  );
  if (!day || !day.inTime) {
    res.status(400).json({ error: `No active IN attendance found for ${dateStr}.` });
    return;
  }
  if (day.outTime) {
    res.status(409).json({ error: `Attendance OUT already recorded for ${dateStr}.` });
    return;
  }

  const earlyByMinutes = computeEarlyByMinutes(outTime, user.config.workEndTime, timezone);

  // Record OUT point
  const outClientId = `out-${day._id}`;
  const existingOutPt = await db.findOne(
    'locationPoints',
    (p) => p.userId === user._id && p.clientPointId === outClientId
  );
  if (!existingOutPt) {
    await db.insert('locationPoints', {
      companyId: user.companyId,
      userId: user._id,
      attendanceDayId: day._id,
      timestamp: outTime,
      latitude: parsed.data.location.lat,
      longitude: parsed.data.location.lng,
      accuracyMeters: 10,
      speedKmh: 0,
      batteryLevel: parsed.data.batteryLevel ?? day.lastBatteryLevel,
      isMock: false,
      source: 'gps',
      clientPointId: outClientId,
    });
  }

  const patched = (await db.updateById('attendanceDays', day._id, {
    outTime,
    outLocation: parsed.data.location,
    endNote: parsed.data.endNote,
    earlyByMinutes,
  }))!;

  const { day: finalDay, analysis } = await recomputeAttendanceTotals(patched, user);

  emitRealtimeEvent({
    entity: 'attendance',
    id: finalDay._id,
    action: 'out',
    payload: {
      userId: user._id,
      userName: user.name,
      date: dateStr,
      outTime,
      lat: parsed.data.location.lat,
      lng: parsed.data.location.lng,
      totalWorkMinutes: finalDay.totalWorkMinutes,
      totalDistanceKm: finalDay.totalDistanceKm,
    },
    audience: {
      companyId: user.companyId,
      subjectUserIds: [user._id],
      recipientUserIds: [user._id],
    },
  });

  res.json({
    attendanceDay: finalDay,
    computation: {
      totalDistanceKm: analysis.totalDistanceKm,
      validPointCount: analysis.validPointCount,
      totalPointCount: analysis.totalPointCount,
      waitingMinutes: analysis.waitingMinutes,
      locationGapMinutes: analysis.locationGapMinutes,
      mockLocationCount: analysis.mockLocationCount,
    },
  });
});

// Helper to handle optional JSON-encoded location in multipart form-data
function parseLocationField(raw: unknown): { lat: number; lng: number; address?: string } | null {
  if (!raw) return null;
  if (typeof raw === 'string') {
    try {
      const obj = JSON.parse(raw) as { lat: number; lng: number; address?: string };
      return obj;
    } catch {
      return null;
    }
  }
  if (typeof raw === 'object') {
    return raw as { lat: number; lng: number; address?: string };
  }
  return null;
}

// POST /api/mobile/visits/checkin
mobileRouter.post('/visits/checkin', photoUploadMiddleware.single('photo'), async (req, res) => {
  const user = req.currentUser!;
  const loc = parseLocationField(req.body.location) ?? {
    lat: Number(req.body.lat),
    lng: Number(req.body.lng),
    address: req.body.address ? String(req.body.address) : undefined,
  };

  const parsed = visitCheckinSchema.safeParse({
    ...req.body,
    location: loc,
  });
  if (!parsed.success) {
    const details = parsed.error.flatten();
    logMobileValidationRejection({
      endpoint: 'POST /api/mobile/visits/checkin',
      userId: user._id,
      details,
    });
    res.status(400).json({ error: 'Invalid visit check-in payload', details });
    return;
  }
  const company = await db.findById('companies', user.companyId);
  const timezone = company?.timezone ?? 'Asia/Kolkata';
  const checkinTime = parsed.data.time ?? new Date().toISOString();
  const dateStr = formatDateInTimezone(checkinTime, timezone);

  let linkedCustomer = null;
  if (parsed.data.customerId) {
    const cust = await db.findById('customers', parsed.data.customerId);
    if (!cust || cust.companyId !== user.companyId) {
      res.status(400).json({ error: 'Invalid customerId for this company.' });
      return;
    }
    linkedCustomer = cust;
  }

  let linkedLocation = null;
  if (parsed.data.locationId) {
    const savedLoc = await db.findById('locations', parsed.data.locationId);
    if (!savedLoc || savedLoc.companyId !== user.companyId) {
      res.status(400).json({ error: 'Invalid locationId for this company.' });
      return;
    }
    linkedLocation = savedLoc;
  }

  const resolvedCustomerName =
    parsed.data.customerName || linkedCustomer?.name || linkedLocation?.name || '';
  if (!resolvedCustomerName || resolvedCustomerName.length < 2) {
    const details = {
      formErrors: [],
      fieldErrors: {
        customerName: ['customerName, customerId, or locationId is required.'],
      },
    };
    logMobileValidationRejection({
      endpoint: 'POST /api/mobile/visits/checkin',
      userId: user._id,
      details,
    });
    res.status(400).json({
      error: 'customerName, customerId, or locationId is required.',
      details,
    });
    return;
  }

  const day = await db.findOne(
    'attendanceDays',
    (d) => d.companyId === user.companyId && d.userId === user._id && d.date === dateStr
  );
  if (!day || !day.inTime) {
    res.status(400).json({ error: 'You must mark attendance IN before checking in to a visit.' });
    return;
  }

  let photoUrl: string | null = null;
  if (req.file) {
    const stored = await storageProvider.saveBuffer(
      req.file.buffer,
      req.file.originalname,
      req.file.mimetype
    );
    photoUrl = stored.publicUrl;
  }

  const prevVisits = await db.find(
    'visits',
    (v) => v.companyId === user.companyId && v.attendanceDayId === day._id
  );
  prevVisits.sort((a, b) => new Date(a.checkinTime).getTime() - new Date(b.checkinTime).getTime());
  const prevCoord =
    prevVisits.length > 0
      ? prevVisits[prevVisits.length - 1].checkinLocation
      : day.inLocation ?? parsed.data.location;

  const distanceFromPreviousKm =
    Math.round(
      haversineDistanceKm(
        prevCoord.lat,
        prevCoord.lng,
        parsed.data.location.lat,
        parsed.data.location.lng
      ) * 100
    ) / 100;

  // Validate against customer or location geofence if coordinates exist (flag + notify, never silently accept)
  let geofenceFlagged = false;
  let geofenceDistanceMeters: number | null = null;
  const geofenceTarget =
    linkedCustomer && linkedCustomer.latitude !== null && linkedCustomer.longitude !== null
      ? {
          lat: linkedCustomer.latitude,
          lng: linkedCustomer.longitude,
          radiusMeters: linkedCustomer.radiusMeters || 150,
          label: linkedCustomer.name,
        }
      : linkedLocation
        ? {
            lat: linkedLocation.latitude,
            lng: linkedLocation.longitude,
            radiusMeters: linkedLocation.radiusMeters || 150,
            label: linkedLocation.name,
          }
        : null;

  if (geofenceTarget) {
    const check = isWithinGeofence(
      parsed.data.location,
      { lat: geofenceTarget.lat, lng: geofenceTarget.lng },
      geofenceTarget.radiusMeters
    );
    geofenceDistanceMeters = check.distanceMeters;
    if (!check.within) {
      geofenceFlagged = true;
    }
  }

  const needsApproval =
    parsed.data.requiresApproval === true || parsed.data.requiresApproval === 'true';

  const visit = await db.insert('visits', {
    companyId: user.companyId,
    userId: user._id,
    attendanceDayId: day._id,
    customerId: linkedCustomer?._id ?? null,
    locationId: linkedLocation?._id ?? null,
    taskId: parsed.data.taskId ?? null,
    customerName: resolvedCustomerName,
    checkinTime,
    checkinLocation: parsed.data.location,
    checkoutTime: null,
    checkoutLocation: null,
    eventType: parsed.data.eventType,
    peopleMetCount: parsed.data.peopleMetCount,
    notes: parsed.data.notes,
    photoUrl,
    status: 'ongoing',
    durationMinutes: 0,
    distanceFromPreviousKm,
    geofenceFlagged,
    geofenceDistanceMeters,
    approvalStatus: needsApproval ? 'pending' : 'not-required',
    approvedBy: null,
  });

  await recomputeAttendanceTotals(day, user);

  await notifyManagersAndAdmins(user.companyId, user, {
    type: geofenceFlagged ? 'visit-geofence-flag' : 'checkin',
    title: geofenceFlagged
      ? 'Out-of-geofence visit check-in flagged'
      : 'Employee checked in at visit',
    body: geofenceFlagged
      ? `${user.name} checked in at ${visit.customerName} ${geofenceDistanceMeters}m away (allowed radius: ${geofenceTarget?.radiusMeters}m).`
      : `${user.name} checked in at ${visit.customerName} (${visit.eventType}).`,
    relatedId: visit._id,
  });

  emitRealtimeEvent({
    entity: 'visit',
    id: visit._id,
    action: 'checkin',
    payload: {
      userId: user._id,
      userName: user.name,
      customerId: visit.customerId,
      customerName: visit.customerName,
      checkinTime: visit.checkinTime,
      geofenceFlagged: visit.geofenceFlagged,
      lat: visit.checkinLocation.lat,
      lng: visit.checkinLocation.lng,
    },
    audience: {
      companyId: user.companyId,
      subjectUserIds: [user._id],
      recipientUserIds: [user._id],
    },
  });

  res.status(201).json({ visit });
});

// POST /api/mobile/visits/:id/checkout
mobileRouter.post('/visits/:id/checkout', photoUploadMiddleware.single('photo'), async (req, res) => {
  const user = req.currentUser!;
  const loc = parseLocationField(req.body.location) ??
    (req.body.lat !== undefined && req.body.lng !== undefined
      ? {
          lat: Number(req.body.lat),
          lng: Number(req.body.lng),
          address: req.body.address ? String(req.body.address) : undefined,
        }
      : null);

  const parsed = visitCheckoutSchema.safeParse({
    ...req.body,
    location: loc,
  });
  if (!parsed.success) {
    const details = parsed.error.flatten();
    logMobileValidationRejection({
      endpoint: 'POST /api/mobile/visits/:id/checkout',
      userId: user._id,
      details,
    });
    res.status(400).json({ error: 'Invalid visit checkout payload', details });
    return;
  }
  const visit = await db.findById('visits', req.params.id);
  if (!visit || visit.companyId !== user.companyId || visit.userId !== user._id) {
    res.status(404).json({ error: 'Visit not found.' });
    return;
  }
  if (visit.status === 'completed') {
    res.status(409).json({ error: 'Visit has already been checked out.' });
    return;
  }

  let photoUrl = visit.photoUrl;
  if (req.file) {
    const stored = await storageProvider.saveBuffer(
      req.file.buffer,
      req.file.originalname,
      req.file.mimetype
    );
    photoUrl = stored.publicUrl;
  }

  const checkoutTime = parsed.data.time ?? new Date().toISOString();
  const durationMinutes = Math.max(
    1,
    Math.round((new Date(checkoutTime).getTime() - new Date(visit.checkinTime).getTime()) / 60_000)
  );

  const updated = (await db.updateById('visits', visit._id, {
    checkoutTime,
    checkoutLocation: parsed.data.location ?? visit.checkinLocation,
    eventType: parsed.data.eventType ?? visit.eventType,
    peopleMetCount: parsed.data.peopleMetCount ?? visit.peopleMetCount,
    notes: parsed.data.notes ?? visit.notes,
    photoUrl,
    status: 'completed',
    durationMinutes,
  }))!;

  const day = await db.findById('attendanceDays', visit.attendanceDayId);
  if (day) {
    await recomputeAttendanceTotals(day, user);
  }

  // Update linked customer lastVisitAt and totalVisits on visit completion
  if (updated.customerId) {
    const cust = await db.findById('customers', updated.customerId);
    if (cust && cust.companyId === user.companyId) {
      await db.updateById('customers', cust._id, {
        lastVisitAt: checkoutTime,
        totalVisits: (cust.totalVisits ?? 0) + 1,
      });
    }
  }

  await notifyManagersAndAdmins(user.companyId, user, {
    type: 'checkout',
    title: 'Visit completed',
    body: `${user.name} checked out of ${updated.customerName} (${durationMinutes} min).`,
    relatedId: updated._id,
  });

  emitRealtimeEvent({
    entity: 'visit',
    id: updated._id,
    action: 'checkout',
    payload: {
      userId: user._id,
      userName: user.name,
      customerId: updated.customerId,
      customerName: updated.customerName,
      checkoutTime: updated.checkoutTime,
      durationMinutes: updated.durationMinutes,
    },
    audience: {
      companyId: user.companyId,
      subjectUserIds: [user._id],
      recipientUserIds: [user._id],
    },
  });

  res.json({ visit: updated });
});

// POST /api/mobile/locations/batch
mobileRouter.post('/locations/batch', async (req, res) => {
  const user = req.currentUser!;
  const parsed = locationBatchSchema.safeParse(req.body);
  if (!parsed.success) {
    const details = parsed.error.flatten();
    logMobileValidationRejection({
      endpoint: 'POST /api/mobile/locations/batch',
      userId: user._id,
      details,
    });
    res.status(400).json({ error: 'Invalid location batch', details });
    return;
  }
  const company = await db.findById('companies', user.companyId);
  const timezone = company?.timezone ?? 'Asia/Kolkata';

  const existingPoints = await db.find(
    'locationPoints',
    (p) => p.companyId === user.companyId && p.userId === user._id
  );
  const seenClientIds = new Set(existingPoints.map((p) => p.clientPointId));

  const touchedDayIds = new Set<string>();
  const toInsert: Array<Omit<LocationPointDoc, '_id' | 'createdAt'>> = [];
  let duplicates = 0;
  let newMockCount = 0;

  for (const pt of parsed.data.points) {
    if (seenClientIds.has(pt.clientPointId)) {
      duplicates++;
      continue;
    }
    seenClientIds.add(pt.clientPointId);

    const dateStr = formatDateInTimezone(pt.timestamp, timezone);
    const day = await db.findOne(
      'attendanceDays',
      (d) => d.companyId === user.companyId && d.userId === user._id && d.date === dateStr
    );
    if (!day) {
      continue;
    }
    touchedDayIds.add(day._id);
    if (pt.isMock) {
      newMockCount++;
    }

    toInsert.push({
      companyId: user.companyId,
      userId: user._id,
      attendanceDayId: day._id,
      timestamp: pt.timestamp,
      latitude: pt.latitude,
      longitude: pt.longitude,
      accuracyMeters: pt.accuracyMeters,
      speedKmh: pt.speedKmh,
      batteryLevel: pt.batteryLevel ?? null,
      isMock: pt.isMock,
      source: pt.source,
      clientPointId: pt.clientPointId,
    });
  }

  if (toInsert.length > 0) {
    await db.insertMany('locationPoints', toInsert);
  }

  let latestDistanceKm = 0;
  let latestGapMinutes = 0;
  let previousGapMinutes = 0;

  for (const dayId of touchedDayIds) {
    const day = await db.findById('attendanceDays', dayId);
    if (!day) continue;
    previousGapMinutes = day.locationGapMinutes;
    const { day: updated, analysis } = await recomputeAttendanceTotals(day, user);
    latestDistanceKm = updated.totalDistanceKm;
    latestGapMinutes = analysis.locationGapMinutes;

    if (analysis.locationGapMinutes > previousGapMinutes) {
      await notifyManagersAndAdmins(user.companyId, user, {
        type: 'location-gap',
        title: 'Location gap detected',
        body: `${user.name} had a GPS tracking gap (${analysis.locationGapMinutes} min total today).`,
        relatedId: user._id,
      });
    }
  }

  if (newMockCount > 0) {
    await notifyManagersAndAdmins(user.companyId, user, {
      type: 'mock-location',
      title: 'Mock location flagged',
      body: `${user.name} submitted ${newMockCount} mock-location point(s). Flagged and excluded from distance totals.`,
      relatedId: user._id,
    });
  }

  if (toInsert.length > 0) {
    const latestPt = toInsert.reduce((best, cur) =>
      new Date(cur.timestamp).getTime() >= new Date(best.timestamp).getTime() ? cur : best
    );
    void emitThrottledLocationEvent({
      companyId: user.companyId,
      userId: user._id,
      lat: latestPt.latitude,
      lng: latestPt.longitude,
      timestamp: latestPt.timestamp,
      batteryLevel: latestPt.batteryLevel,
      isMock: latestPt.isMock,
      totalDistanceKm: latestDistanceKm,
    });
  }

  res.json({
    accepted: toInsert.length,
    duplicates,
    mockFlagged: newMockCount,
    totalDistanceKm: latestDistanceKm,
    locationGapMinutes: latestGapMinutes,
  });
});

// GET /api/mobile/me/today
mobileRouter.get('/me/today', async (req, res) => {
  const user = req.currentUser!;
  const company = await db.findById('companies', user.companyId);
  const timezone = company?.timezone ?? 'Asia/Kolkata';
  const dateStr = formatDateInTimezone(new Date(), timezone);

  const day = await db.findOne(
    'attendanceDays',
    (d) => d.companyId === user.companyId && d.userId === user._id && d.date === dateStr
  );

  if (!day) {
    res.json({
      date: dateStr,
      status: 'not-started',
      elapsedMinutes: 0,
      totalDistanceKm: 0,
      visits: [],
      syncState: { pointCount: 0, lastLocationAt: null },
    });
    return;
  }

  const visits = await db.find(
    'visits',
    (v) => v.companyId === user.companyId && v.attendanceDayId === day._id
  );
  const points = await db.find(
    'locationPoints',
    (p) => p.companyId === user.companyId && p.attendanceDayId === day._id
  );

  const elapsedMinutes = day.inTime
    ? Math.max(
        0,
        Math.round(
          ((day.outTime ? new Date(day.outTime).getTime() : Date.now()) -
            new Date(day.inTime).getTime()) /
            60_000
        )
      )
    : 0;

  res.json({
    date: dateStr,
    status: day.outTime ? 'checked-out' : 'active',
    attendanceDay: day,
    elapsedMinutes,
    totalDistanceKm: day.totalDistanceKm,
    visits,
    syncState: {
      pointCount: points.length,
      lastLocationAt: day.lastLocationAt,
      mockLocationCount: day.mockLocationCount,
      locationGapMinutes: day.locationGapMinutes,
    },
  });
});

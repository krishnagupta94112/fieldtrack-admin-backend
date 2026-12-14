import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { db, generateObjectId } from './db/store';
import {
  ensureDefaultLeaveTypes,
  ensureReimbursementSettings,
  ensureUserLeaveBalances,
} from './services/phase2Helpers';
import { storageProvider } from './services/storage';
import type {
  AttendanceDayDoc,
  LocationPointDoc,
  UserConfig,
  VisitDoc,
} from './types';
import {
  analyzeLocationStream,
  computeEarlyByMinutes,
  computeLateByMinutes,
  formatDateInTimezone,
  haversineDistanceKm,
} from './utils/geo';
import { computeKmReimbursement, computeNextScheduleRun, toCsvString } from './utils/phase2';

const TIMEZONE = 'Asia/Kolkata';

export const DEMO_PASSWORD = 'FieldTrack@2026';
export const DEMO_DEVICE_PIN = '1234';

function defaultConfig(branchLat: number, branchLng: number, radiusMeters = 300): UserConfig {
  return {
    attendanceMethod: 'location-restricted',
    attendanceLocation: { lat: branchLat, lng: branchLng, radiusMeters },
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
}

/**
 * Generates clean SVG photo-proof sample images into uploads/ so demo visits display
 * real local images without relying on external URLs.
 */
function ensureDemoPhotoProof(filename: string, title: string, subtitle: string, accent: string): string {
  const dir = storageProvider.getUploadDir();
  const fullPath = path.join(dir, filename);
  if (!fs.existsSync(fullPath)) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="520" viewBox="0 0 800 520">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0b1224"/>
      <stop offset="60%" stop-color="#172554"/>
      <stop offset="100%" stop-color="${accent}"/>
    </linearGradient>
    <linearGradient id="glass" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.16"/>
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0.05"/>
    </linearGradient>
  </defs>
  <rect width="800" height="520" fill="url(#bg)"/>
  <circle cx="670" cy="110" r="140" fill="${accent}" opacity="0.22"/>
  <circle cx="140" cy="430" r="170" fill="#38bdf8" opacity="0.16"/>
  <g stroke="#ffffff" stroke-opacity="0.08" stroke-width="1">
    <line x1="0" y1="120" x2="800" y2="120"/>
    <line x1="0" y1="240" x2="800" y2="240"/>
    <line x1="0" y1="360" x2="800" y2="360"/>
    <line x1="200" y1="0" x2="200" y2="520"/>
    <line x1="400" y1="0" x2="400" y2="520"/>
    <line x1="600" y1="0" x2="600" y2="520"/>
  </g>
  <rect x="52" y="48" width="696" height="424" rx="28" fill="url(#glass)" stroke="#ffffff" stroke-opacity="0.24" stroke-width="1.5"/>
  <rect x="86" y="88" width="160" height="34" rx="17" fill="#10b981" fill-opacity="0.22" stroke="#34d399" stroke-opacity="0.5"/>
  <text x="166" y="110" text-anchor="middle" fill="#a7f3d0" font-family="sans-serif" font-size="14" font-weight="700">VERIFIED VISIT</text>
  <text x="86" y="198" fill="#f8fafc" font-family="sans-serif" font-size="34" font-weight="700">${title}</text>
  <text x="86" y="240" fill="#cbd5e1" font-family="sans-serif" font-size="20">${subtitle}</text>
  <rect x="86" y="300" width="628" height="120" rx="18" fill="#020617" fill-opacity="0.45" stroke="#ffffff" stroke-opacity="0.14"/>
  <text x="114" y="346" fill="#94a3b8" font-family="monospace" font-size="15">FIELDTRACK SITE CAPTURE • GPS &amp; TIMESTAMP EMBEDDED</text>
  <text x="114" y="384" fill="#e2e8f0" font-family="monospace" font-size="16">BENGALURU FIELD OPS • ACCURACY ±6m • ON-SITE PROOF</text>
</svg>`;
    fs.writeFileSync(fullPath, svg, 'utf-8');
  }
  return `/uploads/${filename}`;
}

/**
 * Helper to create ISO string for a YYYY-MM-DD date and HH:MM local time in Asia/Kolkata (+05:30).
 */
function istIso(dateStr: string, hhmm: string): string {
  return new Date(`${dateStr}T${hhmm}:00+05:30`).toISOString();
}

function getPastDates(todayStr: string, count: number): string[] {
  const dates: string[] = [];
  const [y, m, d] = todayStr.split('-').map(Number);
  for (let i = count - 1; i >= 0; i--) {
    const dt = new Date(Date.UTC(y, m - 1, d - i, 6, 0, 0));
    dates.push(formatDateInTimezone(dt, TIMEZONE));
  }
  return dates;
}

export async function seedDatabase(options: { force?: boolean } = {}): Promise<{
  seeded: boolean;
  todayDate: string;
}> {
  await db.connect();

  const existingCompanies = await db.find('companies');
  const todayDate = formatDateInTimezone(new Date(), TIMEZONE);

  if (existingCompanies.length > 0 && !options.force) {
    return { seeded: false, todayDate };
  }

  if (options.force) {
    await db.clearAll();
  }

  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);
  const pinHash = await bcrypt.hash(DEMO_DEVICE_PIN, 10);

  const hqLat = 12.9716;
  const hqLng = 77.5946;

  // 1. Company
  const company = await db.insert('companies', {
    name: 'Apex Field Ops',
    logo: '',
    timezone: TIMEZONE,
    featureSwitches: {
      tracking: true,
      visits: true,
      photoProof: true,
      tasks: true,
      employeeCanCreateTasks: true,
      employeeCanAddCustomers: true,
    },
    customTaskTypes: ['visit', 'meeting', 'delivery', 'service', 'audit', 'other'],
    defaultUserSettings: defaultConfig(hqLat, hqLng, 300),
  });

  // 2. Branches (2 realistic hubs in Bengaluru)
  const hqBranch = await db.insert('branches', {
    companyId: company._id,
    name: 'Bengaluru Central Hub',
    address: '42 MG Road, Ashok Nagar, Bengaluru 560001',
    latitude: hqLat,
    longitude: hqLng,
    radiusMeters: 300,
    workStartTime: '09:00',
    workEndTime: '18:00',
    workDays: [1, 2, 3, 4, 5, 6],
    timezone: TIMEZONE,
  });

  const eastBranch = await db.insert('branches', {
    companyId: company._id,
    name: 'Whitefield Service Depot',
    address: 'ITPL Main Rd, Whitefield, Bengaluru 560066',
    latitude: 12.9698,
    longitude: 77.75,
    radiusMeters: 250,
    workStartTime: '09:00',
    workEndTime: '18:00',
    workDays: [1, 2, 3, 4, 5, 6],
    timezone: TIMEZONE,
  });

  // 3. Departments (2)
  const salesDept = await db.insert('departments', {
    companyId: company._id,
    name: 'Field Sales & Accounts',
    description: 'Enterprise distributor visits, retail audits, and regional account onboarding.',
  });

  const serviceDept = await db.insert('departments', {
    companyId: company._id,
    name: 'Technical Service Ops',
    description: 'On-site equipment installation, preventive maintenance, and SLA field repairs.',
  });

  // 4. Users: Super Admin + Admin + 2 Managers + 5 Field Employees
  const superAdmin = await db.insert('users', {
    companyId: company._id,
    name: 'Aarav Sharma',
    email: 'admin@fieldtrack.demo',
    phone: '+919800000001',
    passwordHash,
    role: 'super_admin',
    reportingTo: null,
    branchId: hqBranch._id,
    departmentId: salesDept._id,
    employeeCode: 'FT-001',
    jobTitle: 'Operations Director',
    joiningDate: '2024-03-01',
    employmentType: 'full-time',
    status: 'active',
    deviceId: 'DEV-HQ-001',
    pendingDeviceId: null,
    devicePinHash: pinHash,
    deviceSetupStatus: 'active',
    config: {
      ...defaultConfig(hqLat, hqLng, 300),
      attendanceMethod: 'non-restricted',
      trackingEnabled: false,
    },
  });

  const priyaManager = await db.insert('users', {
    companyId: company._id,
    name: 'Priya Menon',
    email: 'priya.manager@fieldtrack.demo',
    phone: '+919800000002',
    passwordHash,
    role: 'manager',
    reportingTo: superAdmin._id,
    branchId: hqBranch._id,
    departmentId: salesDept._id,
    employeeCode: 'FT-002',
    jobTitle: 'Regional Sales Manager',
    joiningDate: '2024-05-12',
    employmentType: 'full-time',
    status: 'active',
    deviceId: 'DEV-MGR-002',
    pendingDeviceId: null,
    devicePinHash: pinHash,
    deviceSetupStatus: 'active',
    config: {
      ...defaultConfig(hqLat, hqLng, 300),
      attendanceMethod: 'non-restricted',
    },
  });

  const vikramManager = await db.insert('users', {
    companyId: company._id,
    name: 'Vikram Rao',
    email: 'vikram.manager@fieldtrack.demo',
    phone: '+919800000003',
    passwordHash,
    role: 'manager',
    reportingTo: superAdmin._id,
    branchId: eastBranch._id,
    departmentId: serviceDept._id,
    employeeCode: 'FT-003',
    jobTitle: 'Field Service Lead',
    joiningDate: '2024-06-18',
    employmentType: 'full-time',
    status: 'active',
    deviceId: 'DEV-MGR-003',
    pendingDeviceId: null,
    devicePinHash: pinHash,
    deviceSetupStatus: 'active',
    config: defaultConfig(eastBranch.latitude, eastBranch.longitude, 250),
  });

  const arjun = await db.insert('users', {
    companyId: company._id,
    name: 'Arjun Nair',
    email: 'arjun.field@fieldtrack.demo',
    phone: '+919800000011',
    passwordHash,
    role: 'employee',
    reportingTo: priyaManager._id,
    branchId: hqBranch._id,
    departmentId: salesDept._id,
    employeeCode: 'FT-101',
    jobTitle: 'Senior Field Executive',
    joiningDate: '2024-08-01',
    employmentType: 'field-agent',
    status: 'active',
    deviceId: 'AND-ARJUN-01',
    pendingDeviceId: null,
    devicePinHash: pinHash,
    deviceSetupStatus: 'active',
    config: defaultConfig(hqLat, hqLng, 300),
  });

  const meera = await db.insert('users', {
    companyId: company._id,
    name: 'Meera Iyer',
    email: 'meera.field@fieldtrack.demo',
    phone: '+919800000012',
    passwordHash,
    role: 'employee',
    reportingTo: priyaManager._id,
    branchId: hqBranch._id,
    departmentId: salesDept._id,
    employeeCode: 'FT-102',
    jobTitle: 'Key Accounts Rep',
    joiningDate: '2024-09-10',
    employmentType: 'field-agent',
    status: 'active',
    deviceId: 'AND-MEERA-02',
    pendingDeviceId: null,
    devicePinHash: pinHash,
    deviceSetupStatus: 'active',
    config: defaultConfig(hqLat, hqLng, 300),
  });

  const sneha = await db.insert('users', {
    companyId: company._id,
    name: 'Sneha Kulkarni',
    email: 'sneha.field@fieldtrack.demo',
    phone: '+919800000013',
    passwordHash,
    role: 'employee',
    reportingTo: priyaManager._id,
    branchId: hqBranch._id,
    departmentId: salesDept._id,
    employeeCode: 'FT-103',
    jobTitle: 'Territory Specialist',
    joiningDate: '2025-01-15',
    employmentType: 'field-agent',
    status: 'active',
    deviceId: 'AND-SNEHA-03',
    pendingDeviceId: 'AND-SNEHA-NEW-99',
    devicePinHash: pinHash,
    deviceSetupStatus: 'reset-requested',
    config: defaultConfig(hqLat, hqLng, 300),
  });

  const rohan = await db.insert('users', {
    companyId: company._id,
    name: 'Rohan Verma',
    email: 'rohan.field@fieldtrack.demo',
    phone: '+919800000014',
    passwordHash,
    role: 'employee',
    reportingTo: vikramManager._id,
    branchId: eastBranch._id,
    departmentId: serviceDept._id,
    employeeCode: 'FT-104',
    jobTitle: 'Field Service Engineer',
    joiningDate: '2024-11-04',
    employmentType: 'field-agent',
    status: 'active',
    deviceId: 'AND-ROHAN-04',
    pendingDeviceId: null,
    devicePinHash: pinHash,
    deviceSetupStatus: 'active',
    config: defaultConfig(eastBranch.latitude, eastBranch.longitude, 250),
  });

  const kabir = await db.insert('users', {
    companyId: company._id,
    name: 'Kabir Deshmukh',
    email: 'kabir.field@fieldtrack.demo',
    phone: '+919800000015',
    passwordHash,
    role: 'employee',
    reportingTo: vikramManager._id,
    branchId: eastBranch._id,
    departmentId: serviceDept._id,
    employeeCode: 'FT-105',
    jobTitle: 'Installation Technician',
    joiningDate: '2025-02-20',
    employmentType: 'field-agent',
    status: 'active',
    deviceId: null,
    pendingDeviceId: null,
    devicePinHash: pinHash,
    deviceSetupStatus: 'pending',
    config: defaultConfig(eastBranch.latitude, eastBranch.longitude, 250),
  });

  // Ensure local photo proofs exist
  const photo1 = ensureDemoPhotoProof(
    'demo-visit-indiranagar.svg',
    'Orion Retail Hub',
    'Indiranagar 100ft Rd • Merchandising & Restock Audit',
    '#4f46e5'
  );
  const photo2 = ensureDemoPhotoProof(
    'demo-visit-koramangala.svg',
    'Kaveri MedTech Clinic',
    'Koramangala 4th Block • Quarterly Renewal Check-in',
    '#0ea5e9'
  );
  const photo3 = ensureDemoPhotoProof(
    'demo-visit-whitefield.svg',
    'Prestige Tech Logistics',
    'Whitefield ITPL • Preventive SLA Unit Calibration',
    '#7c3aed'
  );
  const photo4 = ensureDemoPhotoProof(
    'demo-visit-jayanagar.svg',
    'Deccan Hardware Co.',
    'Jayanagar 4th Block • Display Counter Installation',
    '#0d9488'
  );

  // Helper to seed a realistic route day with server-computed totals
  async function seedEmployeeRouteDay(params: {
    user: typeof arjun;
    date: string;
    inHHMM: string;
    outHHMM: string | null;
    planNote: string;
    endNote: string;
    waypoints: Array<{
      hhmm: string;
      lat: number;
      lng: number;
      speedKmh: number;
      battery: number;
      isMock?: boolean;
      preserveGap?: boolean;
    }>;
    visits: Array<{
      customerName: string;
      checkinHHMM: string;
      checkoutHHMM: string | null;
      lat: number;
      lng: number;
      address: string;
      eventType: VisitDoc['eventType'];
      peopleMetCount: number;
      notes: string;
      photoUrl: string | null;
      approvalStatus: VisitDoc['approvalStatus'];
    }>;
  }): Promise<{ day: AttendanceDayDoc; visits: VisitDoc[] }> {
    const dayId = generateObjectId();
    const inTime = istIso(params.date, params.inHHMM);
    const outTime = params.outHHMM ? istIso(params.date, params.outHHMM) : null;
    const firstWp = params.waypoints[0];
    const lastWp = params.waypoints[params.waypoints.length - 1];

    // Expand realistic 10-minute GPS heartbeats between consecutive genuine waypoints
    // unless `preserveGap: true` is explicitly set (e.g. Arjun's 24-min underground signal gap).
    const expandedWaypoints: Array<{
      timestamp: string;
      lat: number;
      lng: number;
      speedKmh: number;
      battery: number;
      isMock: boolean;
    }> = [];

    for (let i = 0; i < params.waypoints.length; i++) {
      const curr = params.waypoints[i];
      const currIso = istIso(params.date, curr.hhmm);
      const currMs = new Date(currIso).getTime();

      if (i > 0 && !curr.preserveGap && !curr.isMock) {
        // Find previous non-mock waypoint
        let prevIdx = i - 1;
        while (prevIdx >= 0 && params.waypoints[prevIdx].isMock) prevIdx--;
        if (prevIdx >= 0) {
          const prev = params.waypoints[prevIdx];
          const prevMs = new Date(istIso(params.date, prev.hhmm)).getTime();
          const diffMin = (currMs - prevMs) / 60_000;
          if (diffMin > 12) {
            const steps = Math.ceil(diffMin / 10);
            for (let s = 1; s < steps; s++) {
              const frac = s / steps;
              const interpMs = Math.round(prevMs + (currMs - prevMs) * frac);
              expandedWaypoints.push({
                timestamp: new Date(interpMs).toISOString(),
                lat: Number((prev.lat + (curr.lat - prev.lat) * frac).toFixed(5)),
                lng: Number((prev.lng + (curr.lng - prev.lng) * frac).toFixed(5)),
                speedKmh: prev.lat === curr.lat && prev.lng === curr.lng ? 0 : Math.round((prev.speedKmh + curr.speedKmh) / 2),
                battery: Math.round(prev.battery + (curr.battery - prev.battery) * frac),
                isMock: false,
              });
            }
          }
        }
      }

      expandedWaypoints.push({
        timestamp: currIso,
        lat: curr.lat,
        lng: curr.lng,
        speedKmh: curr.speedKmh,
        battery: curr.battery,
        isMock: Boolean(curr.isMock),
      });
    }

    expandedWaypoints.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

    const pointDocs: LocationPointDoc[] = expandedWaypoints.map((wp, idx) => ({
      _id: generateObjectId(),
      companyId: company._id,
      userId: params.user._id,
      attendanceDayId: dayId,
      timestamp: wp.timestamp,
      latitude: wp.lat,
      longitude: wp.lng,
      accuracyMeters: wp.isMock ? 3 : 8 + (idx % 5),
      speedKmh: wp.speedKmh,
      batteryLevel: wp.battery,
      isMock: wp.isMock,
      source: 'gps',
      clientPointId: `${params.user.employeeCode}-${params.date}-pt-${idx}`,
      createdAt: wp.timestamp,
    }));

    let prevLat = firstWp.lat;
    let prevLng = firstWp.lng;
    const visitDocs: VisitDoc[] = params.visits.map((v) => {
      const checkinTime = istIso(params.date, v.checkinHHMM);
      const checkoutTime = v.checkoutHHMM ? istIso(params.date, v.checkoutHHMM) : null;
      const durationMinutes = checkoutTime
        ? Math.max(1, Math.round((new Date(checkoutTime).getTime() - new Date(checkinTime).getTime()) / 60_000))
        : 0;
      const distKm = Math.round(haversineDistanceKm(prevLat, prevLng, v.lat, v.lng) * 100) / 100;
      prevLat = v.lat;
      prevLng = v.lng;
      return {
        _id: generateObjectId(),
        companyId: company._id,
        userId: params.user._id,
        attendanceDayId: dayId,
        customerName: v.customerName,
        checkinTime,
        checkinLocation: { lat: v.lat, lng: v.lng, address: v.address },
        checkoutTime,
        checkoutLocation: checkoutTime ? { lat: v.lat, lng: v.lng, address: v.address } : null,
        eventType: v.eventType,
        peopleMetCount: v.peopleMetCount,
        notes: v.notes,
        photoUrl: v.photoUrl,
        status: checkoutTime ? 'completed' : 'ongoing',
        durationMinutes,
        distanceFromPreviousKm: distKm,
        approvalStatus: v.approvalStatus,
        approvedBy: v.approvalStatus === 'approved' ? priyaManager._id : null,
        createdAt: checkinTime,
        updatedAt: checkoutTime ?? checkinTime,
      };
    });

    const analysis = analyzeLocationStream(pointDocs, visitDocs, {
      trackingEnabled: params.user.config.trackingEnabled,
      inTime,
      outTime,
    });

    const lateByMinutes = computeLateByMinutes(inTime, params.user.config.workStartTime, TIMEZONE);
    const earlyByMinutes = outTime
      ? computeEarlyByMinutes(outTime, params.user.config.workEndTime, TIMEZONE)
      : 0;
    const endRefMs = outTime
      ? new Date(outTime).getTime()
      : new Date(pointDocs[pointDocs.length - 1].timestamp).getTime();
    const totalWorkMinutes = Math.max(0, Math.round((endRefMs - new Date(inTime).getTime()) / 60_000));

    const dayDoc = await db.insert('attendanceDays', {
      _id: dayId,
      companyId: company._id,
      userId: params.user._id,
      date: params.date,
      planNote: params.planNote,
      inTime,
      inLocation: { lat: firstWp.lat, lng: firstWp.lng, address: 'Shift Check-In Point' },
      outTime,
      outLocation: outTime ? { lat: lastWp.lat, lng: lastWp.lng, address: 'Shift Check-Out Point' } : null,
      endNote: params.endNote,
      status: 'present',
      lateByMinutes,
      earlyByMinutes,
      totalWorkMinutes,
      totalDistanceKm: analysis.totalDistanceKm,
      checkinCount: visitDocs.length,
      waitingMinutes: analysis.waitingMinutes,
      locationGapMinutes: analysis.locationGapMinutes,
      mockLocationCount: analysis.mockLocationCount,
      lastLocationAt: analysis.lastPoint?.timestamp ?? inTime,
      lastLocation: analysis.lastPoint
        ? { lat: analysis.lastPoint.latitude, lng: analysis.lastPoint.longitude }
        : { lat: firstWp.lat, lng: firstWp.lng },
      lastBatteryLevel: analysis.lastPoint?.batteryLevel ?? 80,
    });

    await db.insertMany('locationPoints', pointDocs);
    if (visitDocs.length > 0) {
      await db.insertMany('visits', visitDocs);
    }

    return { day: dayDoc, visits: visitDocs };
  }

  // 5. Seed TODAY'S rich full-day field routes (Arjun, Meera, Rohan, Sneha, Managers)
  const arjunToday = await seedEmployeeRouteDay({
    user: arjun,
    date: todayDate,
    inHHMM: '08:54',
    outHHMM: '17:52',
    planNote: 'Cover Central + Koramangala distributor accounts and verify Q4 display stock.',
    endNote: 'Completed both scheduled visits; shared distributor PO revisions with Priya.',
    waypoints: [
      { hhmm: '08:54', lat: 12.9718, lng: 77.5948, speedKmh: 2, battery: 96 },
      { hhmm: '09:05', lat: 12.9746, lng: 77.6062, speedKmh: 24, battery: 95 },
      { hhmm: '09:16', lat: 12.9769, lng: 77.6215, speedKmh: 28, battery: 93 },
      { hhmm: '09:28', lat: 12.9784, lng: 77.6408, speedKmh: 16, battery: 91 }, // Visit 1 Indiranagar
      { hhmm: '10:15', lat: 12.9784, lng: 77.6408, speedKmh: 0, battery: 88 },
      { hhmm: '10:28', lat: 12.9665, lng: 77.6382, speedKmh: 26, battery: 86 },
      // 14-minute stationary waiting cluster near Domlur traffic signal / parking (outside visits)
      { hhmm: '10:36', lat: 12.9598, lng: 77.6352, speedKmh: 0, battery: 85 },
      { hhmm: '10:43', lat: 12.9599, lng: 77.6353, speedKmh: 0, battery: 84 },
      { hhmm: '10:50', lat: 12.9598, lng: 77.6351, speedKmh: 0, battery: 83 },
      { hhmm: '11:02', lat: 12.9485, lng: 77.6291, speedKmh: 25, battery: 82 },
      // 24-minute GPS gap (11:02 -> 11:26) while moving underground / low signal
      { hhmm: '11:26', lat: 12.9352, lng: 77.6245, speedKmh: 18, battery: 79, preserveGap: true }, // Visit 2 Koramangala
      { hhmm: '12:25', lat: 12.9352, lng: 77.6245, speedKmh: 0, battery: 76 },
      { hhmm: '13:40', lat: 12.9278, lng: 77.6318, speedKmh: 22, battery: 72 },
      { hhmm: '14:55', lat: 12.9425, lng: 77.6142, speedKmh: 27, battery: 67 },
      { hhmm: '16:15', lat: 12.9588, lng: 77.6034, speedKmh: 24, battery: 61 },
      { hhmm: '17:52', lat: 12.9715, lng: 77.5951, speedKmh: 6, battery: 54 },
    ],
    visits: [
      {
        customerName: 'Orion Retail Hub',
        checkinHHMM: '09:30',
        checkoutHHMM: '10:15',
        lat: 12.9784,
        lng: 77.6408,
        address: '100 Feet Road, Indiranagar, Bengaluru',
        eventType: 'visit',
        peopleMetCount: 3,
        notes: 'Audited shelf placement across 4 aisles. Confirmed 120-unit restock order for Monday.',
        photoUrl: photo1,
        approvalStatus: 'approved',
      },
      {
        customerName: 'Kaveri MedTech Clinic',
        checkinHHMM: '11:28',
        checkoutHHMM: '12:25',
        lat: 12.9352,
        lng: 77.6245,
        address: '4th Block, Koramangala, Bengaluru',
        eventType: 'meeting',
        peopleMetCount: 2,
        notes: 'Reviewed annual supply SLA with procurement lead. Signed renewal checklist on-site.',
        photoUrl: photo2,
        approvalStatus: 'approved',
      },
    ],
  });

  const meeraToday = await seedEmployeeRouteDay({
    user: meera,
    date: todayDate,
    inHHMM: '09:18', // 18 min late
    outHHMM: null, // Still active in field!
    planNote: 'Enterprise prospect demos along Richmond Road and HSR Sector 2.',
    endNote: '',
    waypoints: [
      { hhmm: '09:18', lat: 12.9712, lng: 77.5944, speedKmh: 4, battery: 91 },
      { hhmm: '09:30', lat: 12.9648, lng: 77.5998, speedKmh: 22, battery: 89 },
      { hhmm: '09:42', lat: 12.9571, lng: 77.6095, speedKmh: 25, battery: 87 },
      { hhmm: '09:55', lat: 12.9524, lng: 77.6184, speedKmh: 12, battery: 85 },
      { hhmm: '10:45', lat: 12.9524, lng: 77.6184, speedKmh: 0, battery: 82 },
      // Flagged Mock GPS spoof point!
      { hhmm: '10:52', lat: 13.0285, lng: 77.5408, speedKmh: 140, battery: 81, isMock: true },
      { hhmm: '11:05', lat: 12.9386, lng: 77.6305, speedKmh: 29, battery: 79 },
      { hhmm: '11:18', lat: 12.9225, lng: 77.6412, speedKmh: 20, battery: 76 },
      { hhmm: '11:30', lat: 12.9121, lng: 77.6446, speedKmh: 8, battery: 74 },
    ],
    visits: [
      {
        customerName: 'Apex Horizon Diagnostics',
        checkinHHMM: '09:56',
        checkoutHHMM: '10:44',
        lat: 12.9524,
        lng: 77.6184,
        address: 'Richmond Town, Bengaluru',
        eventType: 'meeting',
        peopleMetCount: 4,
        notes: 'Product walkthrough with clinic directors. Requested phased rollout proposal.',
        photoUrl: photo2,
        approvalStatus: 'approved',
      },
      {
        customerName: 'Bluecrest Pharmacy Chain',
        checkinHHMM: '11:32',
        checkoutHHMM: null,
        lat: 12.9121,
        lng: 77.6446,
        address: '27th Main, HSR Layout, Bengaluru',
        eventType: 'campaign',
        peopleMetCount: 2,
        notes: 'Currently conducting in-store activation setup and staff briefing.',
        photoUrl: photo1,
        approvalStatus: 'pending',
      },
    ],
  });

  const rohanToday = await seedEmployeeRouteDay({
    user: rohan,
    date: todayDate,
    inHHMM: '08:58',
    outHHMM: '18:04',
    planNote: 'Whitefield and Bellandur preventive maintenance visits.',
    endNote: 'All 2 calibration jobs verified and signed off.',
    waypoints: [
      { hhmm: '08:58', lat: 12.9699, lng: 77.7498, speedKmh: 3, battery: 98 },
      { hhmm: '09:10', lat: 12.9765, lng: 77.7342, speedKmh: 31, battery: 96 },
      { hhmm: '09:22', lat: 12.9842, lng: 77.7215, speedKmh: 26, battery: 94 },
      { hhmm: '10:20', lat: 12.9842, lng: 77.7215, speedKmh: 0, battery: 90 },
      { hhmm: '10:34', lat: 12.9612, lng: 77.7104, speedKmh: 32, battery: 87 },
      { hhmm: '10:48', lat: 12.9428, lng: 77.6978, speedKmh: 28, battery: 84 },
      { hhmm: '11:02', lat: 12.9279, lng: 77.6762, speedKmh: 18, battery: 82 },
      { hhmm: '12:15', lat: 12.9279, lng: 77.6762, speedKmh: 0, battery: 77 },
      { hhmm: '14:20', lat: 12.9522, lng: 77.7055, speedKmh: 30, battery: 71 },
      { hhmm: '16:10', lat: 12.9635, lng: 77.7294, speedKmh: 26, battery: 65 },
      { hhmm: '18:04', lat: 12.9701, lng: 77.7495, speedKmh: 5, battery: 59 },
    ],
    visits: [
      {
        customerName: 'Prestige Tech Logistics',
        checkinHHMM: '09:24',
        checkoutHHMM: '10:20',
        lat: 12.9842,
        lng: 77.7215,
        address: 'EPIP Zone, Whitefield, Bengaluru',
        eventType: 'service',
        peopleMetCount: 2,
        notes: 'Replaced thermal sensor module on bay #3 scanner and verified telemetry sync.',
        photoUrl: photo3,
        approvalStatus: 'not-required',
      },
      {
        customerName: 'EcoGrid Warehouse East',
        checkinHHMM: '11:05',
        checkoutHHMM: '12:15',
        lat: 12.9279,
        lng: 77.6762,
        address: 'Outer Ring Rd, Bellandur, Bengaluru',
        eventType: 'delivery',
        peopleMetCount: 3,
        notes: 'Delivered spare power pack and completed firmware calibration check.',
        photoUrl: photo3,
        approvalStatus: 'approved',
      },
    ],
  });

  const snehaToday = await seedEmployeeRouteDay({
    user: sneha,
    date: todayDate,
    inHHMM: '09:06', // 6 min late
    outHHMM: null,
    planNote: 'South Bengaluru hardware distributor check-ins.',
    endNote: '',
    waypoints: [
      { hhmm: '09:06', lat: 12.9715, lng: 77.5942, speedKmh: 5, battery: 92 },
      { hhmm: '09:18', lat: 12.9548, lng: 77.5892, speedKmh: 26, battery: 90 },
      { hhmm: '09:30', lat: 12.9388, lng: 77.5855, speedKmh: 24, battery: 88 },
      { hhmm: '09:42', lat: 12.9255, lng: 77.5838, speedKmh: 10, battery: 86 },
      { hhmm: '10:38', lat: 12.9255, lng: 77.5838, speedKmh: 0, battery: 82 },
      { hhmm: '10:50', lat: 12.9145, lng: 77.5861, speedKmh: 22, battery: 80 },
      { hhmm: '11:02', lat: 12.9063, lng: 77.5857, speedKmh: 12, battery: 78 },
    ],
    visits: [
      {
        customerName: 'Deccan Hardware Co.',
        checkinHHMM: '09:44',
        checkoutHHMM: '10:36',
        lat: 12.9255,
        lng: 77.5838,
        address: '4th Block, Jayanagar, Bengaluru',
        eventType: 'visit',
        peopleMetCount: 2,
        notes: 'Installed countertop product display and verified promotional pricing tags.',
        photoUrl: photo4,
        approvalStatus: 'approved',
      },
      {
        customerName: 'SouthPoint Industrial Supply',
        checkinHHMM: '11:04',
        checkoutHHMM: null,
        lat: 12.9063,
        lng: 77.5857,
        address: 'JP Nagar 2nd Phase, Bengaluru',
        eventType: 'meeting',
        peopleMetCount: 1,
        notes: 'Awaiting manager sign-off on bulk discount tier for Q1 catalog.',
        photoUrl: photo4,
        approvalStatus: 'pending',
      },
    ],
  });

  // Managers' attendance for today
  await db.insert('attendanceDays', {
    companyId: company._id,
    userId: priyaManager._id,
    date: todayDate,
    planNote: 'Field team review and key account escalations.',
    inTime: istIso(todayDate, '08:52'),
    inLocation: { lat: hqLat, lng: hqLng, address: hqBranch.address },
    outTime: null,
    outLocation: null,
    endNote: '',
    status: 'present',
    lateByMinutes: 0,
    earlyByMinutes: 0,
    totalWorkMinutes: 360,
    totalDistanceKm: 0,
    checkinCount: 0,
    waitingMinutes: 0,
    locationGapMinutes: 0,
    mockLocationCount: 0,
    lastLocationAt: istIso(todayDate, '08:52'),
    lastLocation: { lat: hqLat, lng: hqLng },
    lastBatteryLevel: 89,
  });

  await db.insert('attendanceDays', {
    companyId: company._id,
    userId: vikramManager._id,
    date: todayDate,
    planNote: 'Service depot dispatch and SLA oversight.',
    inTime: istIso(todayDate, '08:56'),
    inLocation: { lat: eastBranch.latitude, lng: eastBranch.longitude, address: eastBranch.address },
    outTime: null,
    outLocation: null,
    endNote: '',
    status: 'present',
    lateByMinutes: 0,
    earlyByMinutes: 0,
    totalWorkMinutes: 350,
    totalDistanceKm: 0,
    checkinCount: 0,
    waitingMinutes: 0,
    locationGapMinutes: 0,
    mockLocationCount: 0,
    lastLocationAt: istIso(todayDate, '08:56'),
    lastLocation: { lat: eastBranch.latitude, lng: eastBranch.longitude },
    lastBatteryLevel: 94,
  });

  // 6. Seed historical 9 prior days (for realistic 10-day dashboard trend chart & monthly attendance matrix)
  const pastDates = getPastDates(todayDate, 10).slice(0, 9);
  const allTrackedStaff = [priyaManager, vikramManager, arjun, meera, sneha, rohan, kabir];

  for (let dIdx = 0; dIdx < pastDates.length; dIdx++) {
    const dtStr = pastDates[dIdx];
    const dayOfWeek = new Date(`${dtStr}T12:00:00+05:30`).getDay();
    for (let uIdx = 0; uIdx < allTrackedStaff.length; uIdx++) {
      const staff = allTrackedStaff[uIdx];
      if (dayOfWeek === 0) {
        await db.insert('attendanceDays', {
          companyId: company._id,
          userId: staff._id,
          date: dtStr,
          planNote: '',
          inTime: null,
          inLocation: null,
          outTime: null,
          outLocation: null,
          endNote: '',
          status: 'weekly-off',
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
        continue;
      }

      // Deterministic realistic variation (absent/leave/half-day/late)
      const seedKey = (dIdx * 7 + uIdx * 3) % 19;
      if (seedKey === 2) {
        await db.insert('attendanceDays', {
          companyId: company._id,
          userId: staff._id,
          date: dtStr,
          planNote: '',
          inTime: null,
          inLocation: null,
          outTime: null,
          outLocation: null,
          endNote: '',
          status: 'leave',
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
        continue;
      }
      if (seedKey === 11 && staff.role === 'employee') {
        await db.insert('attendanceDays', {
          companyId: company._id,
          userId: staff._id,
          date: dtStr,
          planNote: '',
          inTime: null,
          inLocation: null,
          outTime: null,
          outLocation: null,
          endNote: '',
          status: 'absent',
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
        continue;
      }

      const isHalfDay = seedKey === 15 && staff.role === 'employee';
      const isLate = seedKey % 5 === 0;
      const inMin = isLate ? 10 + (seedKey % 15) : 0;
      const inHHMM = inMin > 0 ? `09:${String(inMin).padStart(2, '0')}` : '08:55';
      const outHHMM = isHalfDay ? '13:30' : '18:05';
      const km = staff.role === 'employee' ? Number((14.5 + ((dIdx * 4 + uIdx * 3.2) % 18)).toFixed(2)) : 0;
      const checkins = staff.role === 'employee' ? (isHalfDay ? 1 : 2 + (dIdx % 2)) : 0;

      await db.insert('attendanceDays', {
        companyId: company._id,
        userId: staff._id,
        date: dtStr,
        planNote: 'Scheduled territory visits.',
        inTime: istIso(dtStr, inHHMM),
        inLocation: { lat: hqLat, lng: hqLng },
        outTime: istIso(dtStr, outHHMM),
        outLocation: { lat: hqLat, lng: hqLng },
        endNote: 'Day summary submitted.',
        status: isHalfDay ? 'half-day' : 'present',
        lateByMinutes: isLate ? inMin : 0,
        earlyByMinutes: isHalfDay ? 270 : 0,
        totalWorkMinutes: isHalfDay ? 270 : 540 - inMin,
        totalDistanceKm: km,
        checkinCount: checkins,
        waitingMinutes: staff.role === 'employee' ? 12 + (dIdx % 10) : 0,
        locationGapMinutes: 0,
        mockLocationCount: 0,
        lastLocationAt: istIso(dtStr, outHHMM),
        lastLocation: { lat: hqLat, lng: hqLng },
        lastBatteryLevel: 64,
      });
    }
  }

  // 7. Notifications for Super Admin and Managers
  const notifyRecipients = [superAdmin._id, priyaManager._id];
  for (const recipientId of notifyRecipients) {
    await db.insert('notifications', {
      companyId: company._id,
      userId: recipientId,
      type: 'mock-location',
      title: 'Mock location flagged',
      body: 'Meera Iyer reported a mock GPS reading (13.0285, 77.5408) at 10:52 AM IST. Excluded from distance totals.',
      relatedId: meera._id,
      isRead: false,
    });
    await db.insert('notifications', {
      companyId: company._id,
      userId: recipientId,
      type: 'location-gap',
      title: 'Location gap detected',
      body: 'Arjun Nair had a 24 min GPS signal gap between 11:02 AM and 11:26 AM IST.',
      relatedId: arjun._id,
      isRead: false,
    });
    await db.insert('notifications', {
      companyId: company._id,
      userId: recipientId,
      type: 'device-pin-request',
      title: 'Device change approval requested',
      body: 'Sneha Kulkarni attempted to bind a new device (AND-SNEHA-NEW-99). Review and approve or reset PIN.',
      relatedId: sneha._id,
      isRead: false,
    });
    await db.insert('notifications', {
      companyId: company._id,
      userId: recipientId,
      type: 'checkin',
      title: 'Visit pending approval',
      body: 'Meera Iyer checked in at Bluecrest Pharmacy Chain (HSR Layout).',
      relatedId: meeraToday.visits[1]?._id ?? null,
      isRead: false,
    });
    await db.insert('notifications', {
      companyId: company._id,
      userId: recipientId,
      type: 'checkout',
      title: 'Visit completed with photo proof',
      body: 'Arjun Nair completed Kaveri MedTech Clinic visit (57 min) with photo verification.',
      relatedId: arjunToday.visits[1]?._id ?? null,
      isRead: true,
    });
    await db.insert('notifications', {
      companyId: company._id,
      userId: recipientId,
      type: 'attendance',
      title: 'Late attendance logged',
      body: 'Meera Iyer clocked in 18 minutes late at Bengaluru Central Hub.',
      relatedId: meeraToday.day._id,
      isRead: true,
    });
  }

  // Notification for Vikram (Service Lead)
  await db.insert('notifications', {
    companyId: company._id,
    userId: vikramManager._id,
    type: 'checkout',
    title: 'Service visit completed',
    body: 'Rohan Verma completed Prestige Tech Logistics calibration (56 min).',
    relatedId: rohan._id,
    isRead: false,
  });

  // 8. Audit Logs
  await db.insert('auditLogs', {
    companyId: company._id,
    actorId: superAdmin._id,
    actorName: superAdmin.name,
    action: 'create',
    entity: 'company',
    entityId: company._id,
    beforeSummary: null,
    afterSummary: { name: company.name, timezone: company.timezone },
  });
  await db.insert('auditLogs', {
    companyId: company._id,
    actorId: superAdmin._id,
    actorName: superAdmin.name,
    action: 'create',
    entity: 'branch',
    entityId: hqBranch._id,
    beforeSummary: null,
    afterSummary: { name: hqBranch.name, radiusMeters: hqBranch.radiusMeters },
  });
  await db.insert('auditLogs', {
    companyId: company._id,
    actorId: superAdmin._id,
    actorName: superAdmin.name,
    action: 'bulk-config',
    entity: 'users',
    entityId: 'sales-team',
    beforeSummary: { count: 3 },
    afterSummary: { attendanceMethod: 'location-restricted', trackingIntervalSeconds: 60 },
  });
  await db.insert('auditLogs', {
    companyId: company._id,
    actorId: superAdmin._id,
    actorName: superAdmin.name,
    action: 'device-pin',
    entity: 'user',
    entityId: sneha._id,
    beforeSummary: { deviceSetupStatus: 'active' },
    afterSummary: { deviceSetupStatus: 'reset-requested', pendingDeviceId: 'AND-SNEHA-NEW-99' },
  });

  // =========================================================================
  // 9. PHASE 2 DEMO DATA (Locations, Customers, Tasks, Leave, Reimbursement,
  //    Scheduled Reports, and Form Builder)
  // =========================================================================

  function shiftDate(baseYmd: string, offsetDays: number): string {
    const [yy, mm, dd] = baseYmd.split('-').map(Number);
    const dt = new Date(Date.UTC(yy, mm - 1, dd + offsetDays, 6, 0, 0));
    return formatDateInTimezone(dt, TIMEZONE);
  }

  const tomorrowDate = shiftDate(todayDate, 1);
  const twoDaysAgoDate = shiftDate(todayDate, -2);
  const threeDaysAgoDate = shiftDate(todayDate, -3);
  const nextWeekDate = shiftDate(todayDate, 5);
  const currentYear = Number(todayDate.slice(0, 4)) || new Date().getFullYear();

  // 9a. Locations (4 operational sites with geofence circles)
  const locCentralHub = await db.insert('locations', {
    companyId: company._id,
    name: 'MG Road Central Hub',
    address: '42 MG Road, Ashok Nagar, Bengaluru 560001',
    latitude: hqLat,
    longitude: hqLng,
    radiusMeters: 300,
    assignedUserIds: [arjun._id, meera._id, sneha._id],
    notes: 'Primary sales dispatch hub and geofenced morning check-in site.',
    status: 'active',
  });

  const locWhitefieldDepot = await db.insert('locations', {
    companyId: company._id,
    name: 'Whitefield Service Depot',
    address: 'ITPL Main Rd, Whitefield, Bengaluru 560066',
    latitude: 12.9698,
    longitude: 77.75,
    radiusMeters: 250,
    assignedUserIds: [rohan._id, kabir._id],
    notes: 'Technical spares depot and East Bengaluru calibration center.',
    status: 'active',
  });

  const locIndiranagarZone = await db.insert('locations', {
    companyId: company._id,
    name: 'Indiranagar Retail Zone',
    address: '100 Feet Road, Indiranagar, Bengaluru 560038',
    latitude: 12.9784,
    longitude: 77.6408,
    radiusMeters: 200,
    assignedUserIds: [arjun._id, meera._id],
    notes: 'High-density retail distributor corridor.',
    status: 'active',
  });

  const locKoramangalaCluster = await db.insert('locations', {
    companyId: company._id,
    name: 'Koramangala MedTech Cluster',
    address: '4th Block, Koramangala, Bengaluru 560034',
    latitude: 12.9352,
    longitude: 77.6245,
    radiusMeters: 180,
    assignedUserIds: [arjun._id, sneha._id],
    notes: 'Clinic & pharmacy partner cluster.',
    status: 'active',
  });

  // 9b. Customers (7 accounts, linked to today's Phase 1 visits for live coverage stats)
  const custOrion = await db.insert('customers', {
    companyId: company._id,
    name: 'Orion Retail Hub',
    code: 'CUST-101',
    contactPerson: 'Karthik Reddy',
    phone: '+919845011101',
    email: 'procurement@orionretail.example',
    address: '100 Feet Road, Indiranagar, Bengaluru 560038',
    latitude: 12.9784,
    longitude: 77.6408,
    radiusMeters: 150,
    assignedTo: arjun._id,
    tags: ['enterprise', 'retail', 'priority'],
    status: 'active',
    notes: 'Monthly merchandising & restock partner (4 flagship aisles).',
    lastVisitAt: arjunToday.visits[0]?.checkoutTime ?? istIso(todayDate, '10:15'),
    totalVisits: 6,
  });

  const custKaveri = await db.insert('customers', {
    companyId: company._id,
    name: 'Kaveri MedTech Clinic',
    code: 'CUST-102',
    contactPerson: 'Dr. Nandini Bhat',
    phone: '+919845011102',
    email: 'ops@kaverimedtech.example',
    address: '4th Block, Koramangala, Bengaluru 560034',
    latitude: 12.9352,
    longitude: 77.6245,
    radiusMeters: 150,
    assignedTo: arjun._id,
    tags: ['healthcare', 'sla'],
    status: 'active',
    notes: 'Quarterly diagnostic supply SLA account.',
    lastVisitAt: arjunToday.visits[1]?.checkoutTime ?? istIso(todayDate, '12:25'),
    totalVisits: 4,
  });

  const custApexDiag = await db.insert('customers', {
    companyId: company._id,
    name: 'Apex Horizon Diagnostics',
    code: 'CUST-103',
    contactPerson: 'Siddharth Rao',
    phone: '+919845011103',
    email: 'admin@apexhorizon.example',
    address: 'Richmond Town, Bengaluru 560025',
    latitude: 12.9524,
    longitude: 77.6184,
    radiusMeters: 150,
    assignedTo: meera._id,
    tags: ['healthcare', 'enterprise'],
    status: 'active',
    notes: 'Multi-branch diagnostics chain evaluating annual rollout.',
    lastVisitAt: meeraToday.visits[0]?.checkoutTime ?? istIso(todayDate, '10:44'),
    totalVisits: 3,
  });

  const custBluecrest = await db.insert('customers', {
    companyId: company._id,
    name: 'Bluecrest Pharmacy Chain',
    code: 'CUST-104',
    contactPerson: 'Ananya Verma',
    phone: '+919845011104',
    email: 'stores@bluecrestpharma.example',
    address: '27th Main, HSR Layout, Bengaluru 560102',
    latitude: 12.9121,
    longitude: 77.6446,
    radiusMeters: 160,
    assignedTo: meera._id,
    tags: ['pharmacy', 'campaign'],
    status: 'active',
    notes: 'In-store promotional activation across 8 outlets.',
    lastVisitAt: meeraToday.visits[1]?.checkinTime ?? istIso(todayDate, '11:32'),
    totalVisits: 2,
  });

  const custPrestige = await db.insert('customers', {
    companyId: company._id,
    name: 'Prestige Tech Logistics',
    code: 'CUST-105',
    contactPerson: 'Deepak Joshi',
    phone: '+919845011105',
    email: 'facilities@prestigelogistics.example',
    address: 'EPIP Zone, Whitefield, Bengaluru 560066',
    latitude: 12.9842,
    longitude: 77.7215,
    radiusMeters: 200,
    assignedTo: rohan._id,
    tags: ['service', 'sla', 'warehouse'],
    status: 'active',
    notes: 'Thermal sensor & bay scanner maintenance contract.',
    lastVisitAt: rohanToday.visits[0]?.checkoutTime ?? istIso(todayDate, '10:20'),
    totalVisits: 5,
  });

  const custDeccan = await db.insert('customers', {
    companyId: company._id,
    name: 'Deccan Hardware Co.',
    code: 'CUST-106',
    contactPerson: 'Mahesh Shetty',
    phone: '+919845011106',
    email: 'sales@deccanhardware.example',
    address: '4th Block, Jayanagar, Bengaluru 560011',
    latitude: 12.9255,
    longitude: 77.5838,
    radiusMeters: 150,
    assignedTo: sneha._id,
    tags: ['distributor', 'retail'],
    status: 'active',
    notes: 'South Bengaluru flagship distributor.',
    lastVisitAt: snehaToday.visits[0]?.checkoutTime ?? istIso(todayDate, '10:36'),
    totalVisits: 3,
  });

  const custNammaFresh = await db.insert('customers', {
    companyId: company._id,
    name: 'Namma Fresh Mart',
    code: 'CUST-107',
    contactPerson: 'Divya Hegde',
    phone: '+919845011107',
    email: 'buyer@nammafresh.example',
    address: 'Malleshwaram 8th Cross, Bengaluru 560003',
    latitude: 13.0031,
    longitude: 77.5643,
    radiusMeters: 150,
    assignedTo: sneha._id,
    tags: ['retail', 'prospect'],
    status: 'active',
    notes: 'Not yet visited this month — scheduled for onboarding follow-up.',
    lastVisitAt: null,
    totalVisits: 0,
  });

  // Back-link Phase 1 visits to their corresponding Phase 2 Customer docs
  if (arjunToday.visits[0]) {
    await db.updateById('visits', arjunToday.visits[0]._id, {
      customerId: custOrion._id,
      locationId: locIndiranagarZone._id,
      geofenceFlagged: false,
      geofenceDistanceMeters: 8,
    });
  }
  if (arjunToday.visits[1]) {
    await db.updateById('visits', arjunToday.visits[1]._id, {
      customerId: custKaveri._id,
      locationId: locKoramangalaCluster._id,
      geofenceFlagged: false,
      geofenceDistanceMeters: 12,
    });
  }
  if (meeraToday.visits[0]) {
    await db.updateById('visits', meeraToday.visits[0]._id, {
      customerId: custApexDiag._id,
      geofenceFlagged: false,
      geofenceDistanceMeters: 15,
    });
  }
  if (meeraToday.visits[1]) {
    await db.updateById('visits', meeraToday.visits[1]._id, {
      customerId: custBluecrest._id,
      geofenceFlagged: false,
      geofenceDistanceMeters: 22,
    });
  }
  if (rohanToday.visits[0]) {
    await db.updateById('visits', rohanToday.visits[0]._id, {
      customerId: custPrestige._id,
      locationId: locWhitefieldDepot._id,
      geofenceFlagged: false,
      geofenceDistanceMeters: 18,
    });
  }
  if (snehaToday.visits[0]) {
    await db.updateById('visits', snehaToday.visits[0]._id, {
      customerId: custDeccan._id,
      geofenceFlagged: false,
      geofenceDistanceMeters: 14,
    });
  }

  // 9c. Tasks (7 realistic tasks across statuses, priorities, repeating & overdue)
  await db.insert('tasks', {
    companyId: company._id,
    title: 'Orion Retail Q4 Display & Restock Audit',
    description: 'Audit 4 flagship aisles, capture photo proof, and confirm Monday PO quantities.',
    taskType: 'visit',
    assignedTo: arjun._id,
    assignedBy: priyaManager._id,
    customerId: custOrion._id,
    locationId: locIndiranagarZone._id,
    dueDate: todayDate,
    dueTime: '11:00',
    reminderMinutesBefore: 30,
    repeat: 'weekly',
    priority: 'high',
    status: 'completed',
    completedAt: istIso(todayDate, '10:18'),
    completionNote: 'Audited all 4 aisles; 120-unit restock order confirmed by Karthik.',
    completionPhotoUrl: photo1,
    visitId: arjunToday.visits[0]?._id ?? null,
    overdueNotifiedDate: null,
    history: [
      {
        at: istIso(twoDaysAgoDate, '09:30'),
        actorId: priyaManager._id,
        actorName: priyaManager.name,
        action: 'created',
        note: 'Assigned recurring weekly retail audit',
      },
      {
        at: istIso(todayDate, '09:30'),
        actorId: arjun._id,
        actorName: arjun.name,
        action: 'started',
        note: 'Arrived on-site',
      },
      {
        at: istIso(todayDate, '10:18'),
        actorId: arjun._id,
        actorName: arjun.name,
        action: 'completed',
        note: 'Completed with visit photo proof',
      },
    ],
  });

  await db.insert('tasks', {
    companyId: company._id,
    title: 'Bluecrest Pharmacy Campaign Activation',
    description: 'Set up promotional POS standees and train store counter staff on QR check-ins.',
    taskType: 'meeting',
    assignedTo: meera._id,
    assignedBy: priyaManager._id,
    customerId: custBluecrest._id,
    locationId: null,
    dueDate: todayDate,
    dueTime: '16:30',
    reminderMinutesBefore: 30,
    repeat: 'none',
    priority: 'high',
    status: 'in-progress',
    completedAt: null,
    completionNote: '',
    completionPhotoUrl: null,
    visitId: meeraToday.visits[1]?._id ?? null,
    overdueNotifiedDate: null,
    history: [
      {
        at: istIso(twoDaysAgoDate, '11:00'),
        actorId: priyaManager._id,
        actorName: priyaManager.name,
        action: 'created',
      },
      {
        at: istIso(todayDate, '11:32'),
        actorId: meera._id,
        actorName: meera.name,
        action: 'started',
        note: 'Checked in at HSR outlet',
      },
    ],
  });

  await db.insert('tasks', {
    companyId: company._id,
    title: 'Weekly SLA Check-In at Kaveri MedTech',
    description: 'Verify cold-chain temperature logs and collect signed SLA checklist.',
    taskType: 'visit',
    assignedTo: arjun._id,
    assignedBy: priyaManager._id,
    customerId: custKaveri._id,
    locationId: locKoramangalaCluster._id,
    dueDate: nextWeekDate,
    dueTime: '14:00',
    reminderMinutesBefore: 45,
    repeat: 'weekly',
    priority: 'medium',
    status: 'pending',
    completedAt: null,
    completionNote: '',
    completionPhotoUrl: null,
    visitId: null,
    overdueNotifiedDate: null,
    history: [
      {
        at: istIso(todayDate, '12:30'),
        actorId: priyaManager._id,
        actorName: priyaManager.name,
        action: 'created',
        note: 'Next weekly SLA visit scheduled',
      },
    ],
  });

  await db.insert('tasks', {
    companyId: company._id,
    title: 'Namma Fresh Mart Onboarding Visit',
    description: 'Collect KYC documents, verify store geofence pin, and demo order catalog.',
    taskType: 'visit',
    assignedTo: sneha._id,
    assignedBy: priyaManager._id,
    customerId: custNammaFresh._id,
    locationId: locCentralHub._id,
    dueDate: twoDaysAgoDate, // Overdue task for live overdue visibility
    dueTime: '17:00',
    reminderMinutesBefore: 30,
    repeat: 'none',
    priority: 'high',
    status: 'pending',
    completedAt: null,
    completionNote: '',
    completionPhotoUrl: null,
    visitId: null,
    overdueNotifiedDate: null,
    history: [
      {
        at: istIso(threeDaysAgoDate, '10:00'),
        actorId: priyaManager._id,
        actorName: priyaManager.name,
        action: 'created',
        note: 'Priority onboarding visit',
      },
    ],
  });

  await db.insert('tasks', {
    companyId: company._id,
    title: 'Prestige Bay #4 Scanner Firmware Patch',
    description: 'Apply v2.4 telemetry patch and verify barcode scan latency under 180ms.',
    taskType: 'service',
    assignedTo: rohan._id,
    assignedBy: vikramManager._id,
    customerId: custPrestige._id,
    locationId: locWhitefieldDepot._id,
    dueDate: tomorrowDate,
    dueTime: '11:30',
    reminderMinutesBefore: 30,
    repeat: 'monthly',
    priority: 'medium',
    status: 'pending',
    completedAt: null,
    completionNote: '',
    completionPhotoUrl: null,
    visitId: null,
    overdueNotifiedDate: null,
    history: [
      {
        at: istIso(todayDate, '09:00'),
        actorId: vikramManager._id,
        actorName: vikramManager.name,
        action: 'created',
      },
    ],
  });

  await db.insert('tasks', {
    companyId: company._id,
    title: 'Depot Spares Inventory Audit',
    description: 'Count calibration kits and replacement battery modules at Whitefield Depot.',
    taskType: 'audit',
    assignedTo: kabir._id,
    assignedBy: vikramManager._id,
    customerId: null,
    locationId: locWhitefieldDepot._id,
    dueDate: tomorrowDate,
    dueTime: '15:00',
    reminderMinutesBefore: 60,
    repeat: 'none',
    priority: 'low',
    status: 'pending',
    completedAt: null,
    completionNote: '',
    completionPhotoUrl: null,
    visitId: null,
    overdueNotifiedDate: null,
    history: [
      {
        at: istIso(todayDate, '08:45'),
        actorId: vikramManager._id,
        actorName: vikramManager.name,
        action: 'created',
      },
    ],
  });

  // 9d. Leave Types, Balances, and Requests
  const leaveTypes = await ensureDefaultLeaveTypes(company._id);
  const casualType = leaveTypes.find((lt) => lt.code === 'CL') ?? leaveTypes[0];
  const sickType = leaveTypes.find((lt) => lt.code === 'SL') ?? leaveTypes[1] ?? leaveTypes[0];

  for (const staff of allTrackedStaff) {
    await ensureUserLeaveBalances(company._id, staff._id, currentYear);
  }

  // Pending Casual Leave (Arjun, 1 day tomorrow)
  const arjunCasualBal = await db.findOne(
    'leaveBalances',
    (b) =>
      b.companyId === company._id &&
      b.userId === arjun._id &&
      b.leaveTypeId === casualType._id &&
      b.year === currentYear
  );
  if (arjunCasualBal) {
    await db.updateById('leaveBalances', arjunCasualBal._id, { used: 2, pending: 1 });
  }
  const arjunLeaveReq = await db.insert('leaveRequests', {
    companyId: company._id,
    userId: arjun._id,
    leaveTypeId: casualType._id,
    kind: 'leave',
    fromDate: tomorrowDate,
    toDate: tomorrowDate,
    daysCount: 1,
    halfDay: 'none',
    permissionFromTime: '',
    permissionToTime: '',
    reason: 'Family personal commitment; handed over Koramangala follow-ups to Meera.',
    attachmentUrl: null,
    approverId: priyaManager._id,
    status: 'pending',
    decidedBy: null,
    decidedAt: null,
    decisionNote: '',
  });

  // Pending Half-Day Sick Leave (Kabir, 0.5 day tomorrow)
  const kabirSickBal = await db.findOne(
    'leaveBalances',
    (b) =>
      b.companyId === company._id &&
      b.userId === kabir._id &&
      b.leaveTypeId === sickType._id &&
      b.year === currentYear
  );
  if (kabirSickBal) {
    await db.updateById('leaveBalances', kabirSickBal._id, { used: 1, pending: 0.5 });
  }
  await db.insert('leaveRequests', {
    companyId: company._id,
    userId: kabir._id,
    leaveTypeId: sickType._id,
    kind: 'leave',
    fromDate: tomorrowDate,
    toDate: tomorrowDate,
    daysCount: 0.5,
    halfDay: 'first',
    permissionFromTime: '',
    permissionToTime: '',
    reason: 'Morning dental consultation; available for afternoon depot shift.',
    attachmentUrl: null,
    approverId: vikramManager._id,
    status: 'pending',
    decidedBy: null,
    decidedAt: null,
    decisionNote: '',
  });

  // Pending Short Permission (Sneha, 2 hrs)
  await db.insert('leaveRequests', {
    companyId: company._id,
    userId: sneha._id,
    leaveTypeId: casualType._id,
    kind: 'permission',
    fromDate: tomorrowDate,
    toDate: tomorrowDate,
    daysCount: 0,
    halfDay: 'none',
    permissionFromTime: '14:00',
    permissionToTime: '16:00',
    reason: 'Bank KYC visit near Jayanagar branch.',
    attachmentUrl: null,
    approverId: priyaManager._id,
    status: 'pending',
    decidedBy: null,
    decidedAt: null,
    decisionNote: '',
  });

  // Approved Leave (Meera, 3 days ago)
  const meeraCasualBal = await db.findOne(
    'leaveBalances',
    (b) =>
      b.companyId === company._id &&
      b.userId === meera._id &&
      b.leaveTypeId === casualType._id &&
      b.year === currentYear
  );
  if (meeraCasualBal) {
    await db.updateById('leaveBalances', meeraCasualBal._id, { used: 1, pending: 0 });
  }
  await db.insert('leaveRequests', {
    companyId: company._id,
    userId: meera._id,
    leaveTypeId: casualType._id,
    kind: 'leave',
    fromDate: threeDaysAgoDate,
    toDate: threeDaysAgoDate,
    daysCount: 1,
    halfDay: 'none',
    permissionFromTime: '',
    permissionToTime: '',
    reason: 'Planned personal day off.',
    attachmentUrl: null,
    approverId: priyaManager._id,
    status: 'approved',
    decidedBy: priyaManager._id,
    decidedAt: istIso(threeDaysAgoDate, '08:15'),
    decisionNote: 'Approved — territory covered.',
  });

  // 9e. Reimbursement Settings & Claims (including 1 flagged >+20% KM variance claim!)
  const reimbSettings = await ensureReimbursementSettings(company._id);
  const receiptImg = ensureDemoPhotoProof(
    'demo-receipt-sample.svg',
    'Fuel & Transit Receipt',
    'Bengaluru Field Expense • Verified Tax Invoice #FT-8841',
    '#0284c7'
  );

  // Arjun: valid travel claim matching tracked km
  const arjunClaimDist = Math.max(4, Math.round(arjunToday.day.totalDistanceKm * 10) / 10);
  const arjunKmCalc = computeKmReimbursement(
    arjunClaimDist,
    reimbSettings.perKmRateByVehicle.bike,
    arjunToday.day.totalDistanceKm
  );
  await db.insert('reimbursementClaims', {
    companyId: company._id,
    userId: arjun._id,
    type: 'travel',
    vehicleType: 'bike',
    date: todayDate,
    amount: arjunKmCalc.amount,
    distanceKm: arjunClaimDist,
    ratePerKm: reimbSettings.perKmRateByVehicle.bike,
    fromPlace: 'MG Road Central Hub',
    toPlace: 'Indiranagar & Koramangala Route',
    description: 'Distributor route mileage for Orion Retail & Kaveri MedTech visits.',
    receiptUrl: receiptImg,
    attendanceDayId: arjunToday.day._id,
    trackedDistanceKm: arjunToday.day.totalDistanceKm,
    exceedsTrackedFlag: arjunKmCalc.exceedsTrackedFlag,
    approverId: priyaManager._id,
    status: 'pending',
    decidedBy: null,
    decidedAt: null,
    decisionNote: '',
    paidAt: null,
  });

  // Meera: FLAGGED travel claim exceeding tracked distance by >20%!
  const meeraTracked = meeraToday.day.totalDistanceKm;
  const meeraClaimDist = Math.round((meeraTracked * 1.65 + 4.5) * 10) / 10;
  const meeraKmCalc = computeKmReimbursement(
    meeraClaimDist,
    reimbSettings.perKmRateByVehicle.car,
    meeraTracked
  );
  const flaggedClaim = await db.insert('reimbursementClaims', {
    companyId: company._id,
    userId: meera._id,
    type: 'travel',
    vehicleType: 'car',
    date: todayDate,
    amount: meeraKmCalc.amount,
    distanceKm: meeraClaimDist,
    ratePerKm: reimbSettings.perKmRateByVehicle.car,
    fromPlace: 'MG Road Central Hub',
    toPlace: 'Richmond Town & HSR Layout',
    description: 'Client demo route mileage (includes traffic detour via Outer Ring Rd).',
    receiptUrl: receiptImg,
    attendanceDayId: meeraToday.day._id,
    trackedDistanceKm: meeraTracked,
    exceedsTrackedFlag: meeraKmCalc.exceedsTrackedFlag,
    approverId: priyaManager._id,
    status: 'pending',
    decidedBy: null,
    decidedAt: null,
    decisionNote: '',
    paidAt: null,
  });

  // Rohan: approved food allowance
  await db.insert('reimbursementClaims', {
    companyId: company._id,
    userId: rohan._id,
    type: 'food',
    vehicleType: null,
    date: todayDate,
    amount: 460,
    distanceKm: 0,
    ratePerKm: 0,
    fromPlace: 'Whitefield',
    toPlace: 'Bellandur',
    description: 'Field technician lunch allowance during full-day SLA calibration.',
    receiptUrl: receiptImg,
    attendanceDayId: rohanToday.day._id,
    trackedDistanceKm: rohanToday.day.totalDistanceKm,
    exceedsTrackedFlag: false,
    approverId: vikramManager._id,
    status: 'approved',
    decidedBy: vikramManager._id,
    decidedAt: istIso(todayDate, '15:10'),
    decisionNote: 'Receipt verified — approved for settlement.',
    paidAt: null,
  });

  // Sneha: paid travel claim from 2 days ago
  await db.insert('reimbursementClaims', {
    companyId: company._id,
    userId: sneha._id,
    type: 'travel',
    vehicleType: 'bike',
    date: twoDaysAgoDate,
    amount: 144,
    distanceKm: 24,
    ratePerKm: reimbSettings.perKmRateByVehicle.bike,
    fromPlace: 'Central Hub',
    toPlace: 'Jayanagar & JP Nagar',
    description: 'South Bengaluru hardware distributor calls.',
    receiptUrl: receiptImg,
    attendanceDayId: null,
    trackedDistanceKm: 22.8,
    exceedsTrackedFlag: false,
    approverId: priyaManager._id,
    status: 'paid',
    decidedBy: superAdmin._id,
    decidedAt: istIso(twoDaysAgoDate, '19:00'),
    decisionNote: 'Settled via NEFT batch.',
    paidAt: istIso(todayDate, '09:15'),
  });

  // 9f. Scheduled Ready-Made Reports (1 active subscription + 1 generated CSV in My Reports)
  const dailySub = await db.insert('reportSubscriptions', {
    companyId: company._id,
    createdBy: superAdmin._id,
    templateId: 'daily-attendance',
    name: 'Daily Operations Attendance Digest',
    frequency: 'daily',
    time: '19:00',
    recipients: ['admin@fieldtrack.demo', 'priya.manager@fieldtrack.demo'],
    filters: {},
    active: true,
    lastRunAt: istIso(todayDate, '08:00'),
    nextRunAt: computeNextScheduleRun('daily', '19:00'),
  });

  const seededReportCsv = toCsvString(
    ['Date', 'Employee Code', 'Employee Name', 'Status', 'Late (min)', 'Distance (km)', 'Visits'],
    [
      [todayDate, arjun.employeeCode, arjun.name, 'present', 0, arjunToday.day.totalDistanceKm, arjunToday.visits.length],
      [todayDate, meera.employeeCode, meera.name, 'present', 18, meeraToday.day.totalDistanceKm, meeraToday.visits.length],
      [todayDate, rohan.employeeCode, rohan.name, 'present', 0, rohanToday.day.totalDistanceKm, rohanToday.visits.length],
      [todayDate, sneha.employeeCode, sneha.name, 'present', 6, snehaToday.day.totalDistanceKm, snehaToday.visits.length],
      [todayDate, kabir.employeeCode, kabir.name, 'absent', 0, 0, 0],
    ]
  );
  const storedCsv = await storageProvider.saveCsvReport(seededReportCsv, 'daily-attendance');
  await db.insert('generatedReports', {
    companyId: company._id,
    subscriptionId: dailySub._id,
    templateId: 'daily-attendance',
    title: 'Daily Attendance Summary',
    dateFrom: todayDate,
    dateTo: todayDate,
    rowCount: 5,
    fileName: storedCsv.filename,
    downloadUrl: storedCsv.publicUrl,
    generatedBy: superAdmin._id,
    emailStatus: 'not-configured',
    emailRecipients: dailySub.recipients,
  });

  // 9g. Form Builder ("Visit Feedback" demo form + "Site Safety Checklist" + 2 submissions)
  const demoSigUrl = ensureDemoPhotoProof(
    'demo-customer-signature.svg',
    'Karthik Reddy — Signed',
    'Customer Sign-off • Orion Retail Hub • Verified On-Site',
    '#10b981'
  );

  const visitFeedbackForm = await db.insert('formTemplates', {
    companyId: company._id,
    name: 'Visit Feedback',
    description: 'Post-visit customer satisfaction rating, outcome dropdown, photo proof, and customer sign-off.',
    assignedRoles: ['employee', 'manager'],
    status: 'active',
    createdBy: superAdmin._id,
    fields: [
      {
        id: 'customer_rating',
        type: 'rating',
        label: 'Customer Satisfaction Rating (1–5)',
        required: true,
      },
      {
        id: 'visit_outcome',
        type: 'dropdown',
        label: 'Visit Outcome',
        required: true,
        options: ['Order Confirmed', 'Follow-up Needed', 'Demo Completed', 'Service Resolved', 'Escalated'],
      },
      {
        id: 'remarks',
        type: 'text',
        label: 'Customer Remarks & Next Steps',
        placeholder: 'Key notes from the site contact...',
        required: false,
      },
      {
        id: 'site_photo',
        type: 'photo',
        label: 'Site Photo Proof',
        required: true,
      },
      {
        id: 'customer_signature',
        type: 'signature',
        label: 'Customer Sign-off Signature',
        required: true,
      },
    ],
  });

  await db.insert('formTemplates', {
    companyId: company._id,
    name: 'Equipment Calibration Checklist',
    description: 'Field technician pre-dispatch verification with numeric readings, checkboxes, and GPS tag.',
    assignedRoles: ['employee'],
    status: 'active',
    createdBy: vikramManager._id,
    fields: [
      {
        id: 'unit_serial',
        type: 'text',
        label: 'Equipment Serial Number',
        placeholder: 'e.g. FT-SN-2044',
        required: true,
      },
      {
        id: 'inspection_date',
        type: 'date',
        label: 'Inspection Date',
        required: true,
      },
      {
        id: 'voltage_reading',
        type: 'number',
        label: 'Measured Voltage (V)',
        required: true,
      },
      {
        id: 'safety_checks',
        type: 'checkbox',
        label: 'Safety Checks Completed',
        required: true,
        options: ['Grounding Verified', 'Sensor Cleaned', 'Firmware Updated', 'Seal Intact'],
      },
      {
        id: 'overall_status',
        type: 'radio',
        label: 'Calibration Result',
        required: true,
        options: ['Pass', 'Conditional Pass', 'Requires Replacement'],
      },
      {
        id: 'gps_tag',
        type: 'location',
        label: 'Verification GPS Location',
        required: false,
      },
    ],
  });

  await db.insert('formSubmissions', {
    companyId: company._id,
    formId: visitFeedbackForm._id,
    userId: arjun._id,
    visitId: arjunToday.visits[0]?._id ?? null,
    answers: {
      customer_rating: 5,
      visit_outcome: 'Order Confirmed',
      remarks: 'All 4 display aisles restocked; customer confirmed 120-unit PO for Monday.',
      site_photo: photo1,
      customer_signature: demoSigUrl,
    },
    location: { lat: 12.9784, lng: 77.6408, address: '100 Feet Road, Indiranagar, Bengaluru' },
    submittedAt: istIso(todayDate, '10:16'),
  });

  await db.insert('formSubmissions', {
    companyId: company._id,
    formId: visitFeedbackForm._id,
    userId: rohan._id,
    visitId: rohanToday.visits[0]?._id ?? null,
    answers: {
      customer_rating: 4,
      visit_outcome: 'Service Resolved',
      remarks: 'Thermal sensor replaced on bay #3 scanner; telemetry verified.',
      site_photo: photo3,
      customer_signature: demoSigUrl,
    },
    location: { lat: 12.9842, lng: 77.7215, address: 'EPIP Zone, Whitefield, Bengaluru' },
    submittedAt: istIso(todayDate, '10:22'),
  });

  // 9h. Phase 2 Notifications for Admin & Manager
  for (const recipientId of notifyRecipients) {
    await db.insert('notifications', {
      companyId: company._id,
      userId: recipientId,
      type: 'leave-applied',
      title: 'New leave request pending',
      body: `Arjun Nair applied for 1 day Casual Leave on ${tomorrowDate}.`,
      relatedId: arjunLeaveReq._id,
      isRead: false,
    });
    await db.insert('notifications', {
      companyId: company._id,
      userId: recipientId,
      type: 'reimbursement-submitted',
      title: 'Flagged KM reimbursement claim',
      body: `Meera Iyer claimed ${meeraClaimDist} km vs tracked ${meeraTracked} km (+20% variance threshold exceeded).`,
      relatedId: flaggedClaim._id,
      isRead: false,
    });
  }

  console.log(
    `[FieldTrack Seed] Seeded company "${company.name}" with Phase 1 + Phase 2 demo data (2 branches, 4 locations, 7 customers, 6 tasks, leave types/balances/requests, reimbursement claims, scheduled report, 2 form templates) for ${todayDate}.`
  );
  return { seeded: true, todayDate };
}

// Allow running directly via `npm run seed`
const isDirectRun =
  process.argv[1] &&
  (process.argv[1].endsWith('seed.ts') || process.argv[1].endsWith('seed.js'));

if (isDirectRun) {
  const force = process.argv.includes('--force');
  seedDatabase({ force: force || true })
    .then((res) => {
      console.log('Seed complete:', res);
      process.exit(0);
    })
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exit(1);
    });
}

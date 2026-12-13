import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { db, generateObjectId } from './db/store';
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
      tasks: false,
    },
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

  await seedEmployeeRouteDay({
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

  void snehaToday;

  console.log(
    `[FieldTrack Seed] Seeded company "${company.name}" with 2 branches, 2 departments, 8 users, and 10 days of attendance + live route telemetry for ${todayDate}.`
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

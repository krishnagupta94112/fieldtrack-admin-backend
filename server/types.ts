export type Role = 'super_admin' | 'admin' | 'manager' | 'employee';

export type AttendanceMethod = 'location-restricted' | 'non-restricted' | 'face' | 'qr';
export type TrackingMode = 'interval' | 'continuous';
export type UserStatus = 'active' | 'inactive' | 'suspended';
export type DeviceSetupStatus = 'pending' | 'active' | 'reset-requested';
export type AttendanceStatus =
  | 'present'
  | 'absent'
  | 'half-day'
  | 'leave'
  | 'weekly-off'
  | 'holiday';
export type LocationSource = 'gps' | 'network' | 'manual';
export type VisitEventType =
  | 'visit'
  | 'meeting'
  | 'campaign'
  | 'delivery'
  | 'service'
  | 'other';
export type VisitStatus = 'ongoing' | 'completed';
export type VisitApprovalStatus = 'not-required' | 'pending' | 'approved' | 'rejected';
export type NotificationType =
  | 'attendance'
  | 'checkin'
  | 'checkout'
  | 'location-gap'
  | 'mock-location'
  | 'device-pin-request';

export interface GeoPoint {
  lat: number;
  lng: number;
  address?: string;
}

export interface AttendanceLocationConfig {
  lat: number;
  lng: number;
  radiusMeters: number;
}

export interface UserConfig {
  attendanceMethod: AttendanceMethod;
  attendanceLocation: AttendanceLocationConfig | null;
  workStartTime: string; // HH:mm
  workEndTime: string; // HH:mm
  workDays: number[]; // 0=Sun..6=Sat
  trackingEnabled: boolean;
  trackingStartTime: string; // HH:mm
  trackingEndTime: string; // HH:mm
  trackingMode: TrackingMode;
  trackingIntervalSeconds: number;
  offlineTrackingAllowed: boolean;
}

export interface CompanyFeatureSwitches {
  tracking: boolean;
  visits: boolean;
  photoProof: boolean;
  tasks: boolean; // placeholder off in Phase 1
}

export interface CompanyDoc {
  _id: string;
  name: string;
  logo: string;
  timezone: string;
  featureSwitches: CompanyFeatureSwitches;
  defaultUserSettings: UserConfig;
  createdAt: string;
  updatedAt: string;
}

export interface BranchDoc {
  _id: string;
  companyId: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  workStartTime: string;
  workEndTime: string;
  workDays: number[];
  timezone: string;
  createdAt: string;
  updatedAt: string;
}

export interface DepartmentDoc {
  _id: string;
  companyId: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface UserDoc {
  _id: string;
  companyId: string;
  name: string;
  email: string;
  phone: string;
  passwordHash: string;
  role: Role;
  reportingTo: string | null;
  branchId: string | null;
  departmentId: string | null;
  employeeCode: string;
  jobTitle: string;
  joiningDate: string;
  employmentType: 'full-time' | 'part-time' | 'contract' | 'field-agent';
  status: UserStatus;
  deviceId: string | null;
  pendingDeviceId: string | null;
  devicePinHash: string | null;
  deviceSetupStatus: DeviceSetupStatus;
  config: UserConfig;
  createdAt: string;
  updatedAt: string;
}

export interface AttendanceDayDoc {
  _id: string;
  companyId: string;
  userId: string;
  date: string; // YYYY-MM-DD in company timezone
  planNote: string;
  inTime: string | null;
  inLocation: GeoPoint | null;
  outTime: string | null;
  outLocation: GeoPoint | null;
  endNote: string;
  status: AttendanceStatus;
  lateByMinutes: number;
  earlyByMinutes: number;
  totalWorkMinutes: number;
  totalDistanceKm: number;
  checkinCount: number;
  waitingMinutes: number;
  locationGapMinutes: number;
  mockLocationCount: number;
  lastLocationAt: string | null;
  lastLocation: GeoPoint | null;
  lastBatteryLevel: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface LocationPointDoc {
  _id: string;
  companyId: string;
  userId: string;
  attendanceDayId: string;
  timestamp: string;
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  speedKmh: number;
  batteryLevel: number | null;
  isMock: boolean;
  source: LocationSource;
  clientPointId: string;
  createdAt: string;
}

export interface VisitDoc {
  _id: string;
  companyId: string;
  userId: string;
  attendanceDayId: string;
  customerName: string;
  checkinTime: string;
  checkinLocation: GeoPoint;
  checkoutTime: string | null;
  checkoutLocation: GeoPoint | null;
  eventType: VisitEventType;
  peopleMetCount: number;
  notes: string;
  photoUrl: string | null;
  status: VisitStatus;
  durationMinutes: number;
  distanceFromPreviousKm: number;
  approvalStatus: VisitApprovalStatus;
  approvedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface NotificationDoc {
  _id: string;
  companyId: string;
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  relatedId: string | null;
  isRead: boolean;
  createdAt: string;
}

export interface AuditLogDoc {
  _id: string;
  companyId: string;
  actorId: string;
  actorName: string;
  action: 'create' | 'update' | 'delete' | 'bulk-config' | 'device-pin' | 'approve-device' | 'visit-approval';
  entity: string;
  entityId: string;
  beforeSummary: Record<string, unknown> | null;
  afterSummary: Record<string, unknown> | null;
  createdAt: string;
}

export interface AuthContextPayload {
  userId: string;
  companyId: string;
  role: Role;
}

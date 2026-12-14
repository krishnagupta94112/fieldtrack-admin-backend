export type Role = 'super_admin' | 'admin' | 'manager' | 'employee';

export type AttendanceMethod = 'location-restricted' | 'non-restricted' | 'face' | 'qr';
export type TrackingMode = 'interval' | 'continuous';
export type UserStatus = 'active' | 'inactive' | 'suspended';
export type DeviceSetupStatus = 'pending' | 'active' | 'reset-requested';
export type UserType = 'on-field' | 'office' | 'vehicle';
export type WorkLocationConfigMode = 'fixed' | 'flexible' | 'auto-geofence';
export type AttendanceCapturingMode = 'self' | 'manager';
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
  | 'device-pin-request'
  | 'task-assigned'
  | 'task-overdue'
  | 'task-completed'
  | 'visit-geofence-flag'
  | 'leave-applied'
  | 'leave-decision'
  | 'reimbursement-submitted'
  | 'reimbursement-decision'
  | 'form-submitted'
  | 'report-generated';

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

export interface UserMeetingNoteForms {
  loginFormId: string | null;
  checkinFormId: string | null;
  checkoutFormId: string | null;
  logoutFormId: string | null;
}

export interface UserConfig {
  attendanceMethod: AttendanceMethod;
  attendanceLocation: AttendanceLocationConfig | null;
  attendanceLocationId?: string | null;
  workStartTime: string; // HH:mm
  workEndTime: string; // HH:mm
  workDays: number[]; // 0=Sun..6=Sat
  trackingEnabled: boolean;
  trackingStartTime: string; // HH:mm
  trackingEndTime: string; // HH:mm
  trackingMode: TrackingMode;
  trackingIntervalSeconds: number;
  offlineTrackingAllowed: boolean;
  // Extended Step 2 (Configuration) & Step 3 (Meeting Notes) fields
  workLocationConfig?: WorkLocationConfigMode;
  attendanceCapturing?: AttendanceCapturingMode;
  workingHoursLabel?: string;
  timezone?: string;
  selfieAttendance?: boolean;
  faceAttendance?: boolean;
  deviceBinding?: boolean;
  workOffline?: boolean;
  markAbsentIfNotCheckedIn?: boolean;
  multipleCheckinCheckout?: boolean;
  trackLocationFrequencyMinutes?: number;
  trackBatteryLevel?: boolean;
  screenshotTracking?: boolean;
  trackAppActivity?: boolean;
  allowMockLocation?: boolean;
  trackLocationAccuracy?: boolean;
  leaveBalancePolicy?: string;
  locationRadiusMeters?: number;
  hideClients?: boolean;
  notifyOnLoginLogout?: boolean;
  allowAddNotes?: boolean;
  allowAddClient?: boolean;
  allowAddProduct?: boolean;
  meetingNotes?: UserMeetingNoteForms;
}

export interface CompanyFeatureSwitches {
  tracking: boolean;
  visits: boolean;
  photoProof: boolean;
  tasks: boolean;
  employeeCanCreateTasks?: boolean;
  employeeCanAddCustomers?: boolean;
}

export interface CompanyDoc {
  _id: string;
  name: string;
  logo: string;
  timezone: string;
  featureSwitches: CompanyFeatureSwitches;
  customTaskTypes?: string[];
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
  firstName?: string;
  lastName?: string;
  email: string;
  phone: string;
  countryCode?: string;
  passwordHash: string;
  role: Role;
  userType?: UserType;
  reportingTo: string | null;
  branchId: string | null;
  workLocationId?: string | null;
  workLocationType?: 'branch' | 'location' | null;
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
  customerId?: string | null;
  locationId?: string | null;
  taskId?: string | null;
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
  geofenceFlagged?: boolean;
  geofenceDistanceMeters?: number | null;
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
  action:
    | 'create'
    | 'update'
    | 'delete'
    | 'bulk-config'
    | 'device-pin'
    | 'approve-device'
    | 'visit-approval'
    | 'approve'
    | 'reject'
    | 'mark-paid'
    | 'bulk-create'
    | 'import'
    | 'subscribe'
    | 'generate-report';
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

// ======================= PHASE 2 DOMAIN MODELS =======================

export type TaskPriority = 'low' | 'medium' | 'high';
export type TaskStatus = 'pending' | 'in-progress' | 'completed' | 'cancelled';
export type TaskRepeat = 'none' | 'daily' | 'weekly' | 'monthly';

export interface TaskHistoryEntry {
  at: string;
  actorId: string;
  actorName: string;
  action: string;
  note?: string;
}

export interface TaskDoc {
  _id: string;
  companyId: string;
  title: string;
  description: string;
  taskType: string; // visit | meeting | delivery | service | other | custom company types
  assignedTo: string;
  assignedBy: string;
  customerId: string | null;
  locationId: string | null;
  dueDate: string; // YYYY-MM-DD
  dueTime: string; // HH:mm
  reminderMinutesBefore: number;
  repeat: TaskRepeat;
  priority: TaskPriority;
  status: TaskStatus;
  completedAt: string | null;
  completionNote: string;
  completionPhotoUrl: string | null;
  visitId: string | null;
  overdueNotifiedDate?: string | null;
  history: TaskHistoryEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface CustomerDoc {
  _id: string;
  companyId: string;
  name: string;
  code: string;
  contactPerson: string;
  phone: string;
  email: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  radiusMeters: number;
  assignedTo: string | null;
  tags: string[];
  status: 'active' | 'inactive';
  notes: string;
  lastVisitAt: string | null;
  totalVisits: number;
  createdAt: string;
  updatedAt: string;
}

export interface LocationDoc {
  _id: string;
  companyId: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  assignedUserIds: string[];
  notes: string;
  status: 'active' | 'inactive';
  createdAt: string;
  updatedAt: string;
}

export interface LeaveTypeDoc {
  _id: string;
  companyId: string;
  name: string;
  code: string;
  annualQuota: number;
  paid: boolean;
  halfDayAllowed: boolean;
  attachmentRequired: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface LeaveBalanceDoc {
  _id: string;
  companyId: string;
  userId: string;
  leaveTypeId: string;
  year: number;
  allotted: number;
  used: number;
  pending: number;
  createdAt: string;
  updatedAt: string;
}

export type LeaveKind = 'leave' | 'permission';
export type HalfDayType = 'none' | 'first' | 'second';
export type LeaveRequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export interface LeaveRequestDoc {
  _id: string;
  companyId: string;
  userId: string;
  leaveTypeId: string;
  kind: LeaveKind;
  fromDate: string; // YYYY-MM-DD
  toDate: string; // YYYY-MM-DD
  daysCount: number;
  halfDay: HalfDayType;
  permissionFromTime: string;
  permissionToTime: string;
  reason: string;
  attachmentUrl: string | null;
  approverId: string | null;
  status: LeaveRequestStatus;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string;
  createdAt: string;
  updatedAt: string;
}

export type VehicleType = 'bike' | 'car' | 'bus' | 'train' | 'flight';
export type ReimbursementType = 'travel' | 'food' | 'stay' | 'other';
export type ReimbursementStatus = 'pending' | 'approved' | 'rejected' | 'paid';

export interface ReimbursementSettingsDoc {
  _id: string;
  companyId: string;
  perKmRateByVehicle: Record<VehicleType, number>;
  receiptRequired: boolean;
  approvalLevels: number;
  currency: string;
  createdAt: string;
  updatedAt: string;
}

export interface ReimbursementClaimDoc {
  _id: string;
  companyId: string;
  userId: string;
  type: ReimbursementType;
  vehicleType: VehicleType | null;
  date: string; // YYYY-MM-DD
  amount: number;
  distanceKm: number;
  ratePerKm: number;
  fromPlace: string;
  toPlace: string;
  description: string;
  receiptUrl: string | null;
  attendanceDayId: string | null;
  trackedDistanceKm: number | null;
  exceedsTrackedFlag: boolean;
  approverId: string | null;
  status: ReimbursementStatus;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string;
  paidAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ReadyReportTemplateId =
  | 'daily-attendance'
  | 'daily-tracking'
  | 'late-early'
  | 'visit-summary'
  | 'task-completion'
  | 'leave-summary'
  | 'reimbursement-summary'
  | 'customer-coverage';

export type ReportFrequency = 'daily' | 'weekly' | 'monthly';

export interface ReportSubscriptionDoc {
  _id: string;
  companyId: string;
  createdBy: string;
  templateId: ReadyReportTemplateId;
  name: string;
  frequency: ReportFrequency;
  time: string; // HH:mm
  recipients: string[];
  filters: {
    branchId?: string;
    departmentId?: string;
    userIds?: string[];
  };
  active: boolean;
  lastRunAt: string | null;
  nextRunAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface GeneratedReportDoc {
  _id: string;
  companyId: string;
  subscriptionId: string | null;
  templateId: ReadyReportTemplateId;
  title: string;
  dateFrom: string;
  dateTo: string;
  rowCount: number;
  fileName: string;
  downloadUrl: string;
  generatedBy: string;
  emailStatus: 'not-configured' | 'sent' | 'skipped';
  emailRecipients: string[];
  createdAt: string;
  updatedAt: string;
}

export type FormFieldType =
  | 'text'
  | 'number'
  | 'date'
  | 'dropdown'
  | 'radio'
  | 'checkbox'
  | 'photo'
  | 'signature'
  | 'location'
  | 'rating';

export interface FormFieldDefinition {
  id: string;
  type: FormFieldType;
  label: string;
  placeholder?: string;
  required: boolean;
  options?: string[];
}

export interface FormTemplateDoc {
  _id: string;
  companyId: string;
  name: string;
  description: string;
  fields: FormFieldDefinition[];
  assignedRoles: Role[];
  status: 'active' | 'draft' | 'archived';
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface FormSubmissionDoc {
  _id: string;
  companyId: string;
  formId: string;
  userId: string;
  visitId: string | null;
  answers: Record<string, unknown>;
  location: GeoPoint | null;
  submittedAt: string;
  createdAt: string;
  updatedAt: string;
}

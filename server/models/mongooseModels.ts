import mongoose, { Schema } from 'mongoose';

const UserConfigSchema = new Schema(
  {
    attendanceMethod: {
      type: String,
      enum: ['location-restricted', 'non-restricted', 'face', 'qr'],
      default: 'location-restricted',
    },
    attendanceLocation: {
      type: {
        lat: Number,
        lng: Number,
        radiusMeters: Number,
      },
      default: null,
    },
    attendanceLocationId: { type: Schema.Types.ObjectId, ref: 'Location', default: null },
    workStartTime: { type: String, default: '09:00' },
    workEndTime: { type: String, default: '18:00' },
    workDays: { type: [Number], default: [1, 2, 3, 4, 5, 6] },
    trackingEnabled: { type: Boolean, default: true },
    trackingStartTime: { type: String, default: '09:00' },
    trackingEndTime: { type: String, default: '18:30' },
    trackingMode: { type: String, enum: ['interval', 'continuous'], default: 'interval' },
    trackingIntervalSeconds: { type: Number, default: 60 },
    offlineTrackingAllowed: { type: Boolean, default: true },
    workLocationConfig: {
      type: String,
      enum: ['fixed', 'flexible', 'auto-geofence'],
      default: 'fixed',
    },
    attendanceCapturing: { type: String, enum: ['self', 'manager'], default: 'self' },
    workingHoursLabel: { type: String, default: '9:00 AM - 6:00 PM' },
    timezone: { type: String, default: 'Asia/Kolkata' },
    selfieAttendance: { type: Boolean, default: false },
    faceAttendance: { type: Boolean, default: false },
    deviceBinding: { type: Boolean, default: true },
    workOffline: { type: Boolean, default: true },
    markAbsentIfNotCheckedIn: { type: Boolean, default: false },
    multipleCheckinCheckout: { type: Boolean, default: false },
    trackLocationFrequencyMinutes: { type: Number, default: 5 },
    trackBatteryLevel: { type: Boolean, default: true },
    screenshotTracking: { type: Boolean, default: false },
    trackAppActivity: { type: Boolean, default: false },
    allowMockLocation: { type: Boolean, default: false },
    trackLocationAccuracy: { type: Boolean, default: true },
    leaveBalancePolicy: { type: String, default: 'Standard Annual Policy' },
    locationRadiusMeters: { type: Number, default: 100 },
    hideClients: { type: Boolean, default: false },
    notifyOnLoginLogout: { type: Boolean, default: false },
    allowAddNotes: { type: Boolean, default: true },
    allowAddClient: { type: Boolean, default: true },
    allowAddProduct: { type: Boolean, default: false },
    meetingNotes: {
      loginFormId: { type: String, default: null },
      checkinFormId: { type: String, default: null },
      checkoutFormId: { type: String, default: null },
      logoutFormId: { type: String, default: null },
    },
  },
  { _id: false }
);

const CompanySchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    logo: { type: String, default: '' },
    timezone: { type: String, default: 'Asia/Kolkata' },
    featureSwitches: {
      tracking: { type: Boolean, default: true },
      visits: { type: Boolean, default: true },
      photoProof: { type: Boolean, default: true },
      tasks: { type: Boolean, default: true },
      employeeCanCreateTasks: { type: Boolean, default: true },
      employeeCanAddCustomers: { type: Boolean, default: true },
    },
    customTaskTypes: { type: [String], default: [] },
    defaultUserSettings: { type: UserConfigSchema, default: () => ({}) },
  },
  { timestamps: true }
);

const BranchSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    name: { type: String, required: true, trim: true },
    address: { type: String, default: '' },
    latitude: { type: Number, required: true },
    longitude: { type: Number, required: true },
    radiusMeters: { type: Number, default: 100 },
    workStartTime: { type: String, default: '09:00' },
    workEndTime: { type: String, default: '18:00' },
    workDays: { type: [Number], default: [1, 2, 3, 4, 5, 6] },
    timezone: { type: String, default: 'Asia/Kolkata' },
  },
  { timestamps: true }
);

const DepartmentSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    name: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
  },
  { timestamps: true }
);

const UserSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    name: { type: String, required: true, trim: true },
    firstName: { type: String, default: '', trim: true },
    lastName: { type: String, default: '', trim: true },
    email: { type: String, default: '', lowercase: true, trim: true, index: true },
    phone: { type: String, required: true, trim: true, index: true },
    countryCode: { type: String, default: '+91', trim: true },
    passwordHash: { type: String, required: true },
    role: {
      type: String,
      enum: ['super_admin', 'admin', 'manager', 'employee'],
      default: 'employee',
    },
    userType: {
      type: String,
      enum: ['on-field', 'office', 'vehicle'],
      default: 'on-field',
    },
    reportingTo: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', default: null },
    workLocationId: { type: String, default: null },
    workLocationType: { type: String, enum: ['branch', 'location', null], default: null },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', default: null },
    employeeCode: { type: String, default: '' },
    jobTitle: { type: String, default: '' },
    joiningDate: { type: String, default: '' },
    employmentType: {
      type: String,
      enum: ['full-time', 'part-time', 'contract', 'field-agent'],
      default: 'full-time',
    },
    status: { type: String, enum: ['active', 'inactive', 'suspended'], default: 'active' },
    deviceId: { type: String, default: null },
    pendingDeviceId: { type: String, default: null },
    devicePinHash: { type: String, default: null },
    deviceSetupStatus: {
      type: String,
      enum: ['pending', 'active', 'reset-requested'],
      default: 'pending',
    },
    config: { type: UserConfigSchema, default: () => ({}) },
  },
  { timestamps: true }
);
UserSchema.index(
  { companyId: 1, email: 1 },
  { unique: true, partialFilterExpression: { email: { $gt: '' } } }
);
UserSchema.index({ companyId: 1, phone: 1 }, { unique: true });

const GeoPointSchema = new Schema(
  {
    lat: Number,
    lng: Number,
    address: String,
  },
  { _id: false }
);

const AttendanceDaySchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    date: { type: String, required: true, index: true },
    planNote: { type: String, default: '' },
    inTime: { type: String, default: null },
    inLocation: { type: GeoPointSchema, default: null },
    outTime: { type: String, default: null },
    outLocation: { type: GeoPointSchema, default: null },
    endNote: { type: String, default: '' },
    status: {
      type: String,
      enum: ['present', 'absent', 'half-day', 'leave', 'weekly-off', 'holiday'],
      default: 'present',
    },
    lateByMinutes: { type: Number, default: 0 },
    earlyByMinutes: { type: Number, default: 0 },
    totalWorkMinutes: { type: Number, default: 0 },
    totalDistanceKm: { type: Number, default: 0 },
    checkinCount: { type: Number, default: 0 },
    waitingMinutes: { type: Number, default: 0 },
    locationGapMinutes: { type: Number, default: 0 },
    mockLocationCount: { type: Number, default: 0 },
    lastLocationAt: { type: String, default: null },
    lastLocation: { type: GeoPointSchema, default: null },
    lastBatteryLevel: { type: Number, default: null },
  },
  { timestamps: true }
);
AttendanceDaySchema.index({ companyId: 1, userId: 1, date: 1 }, { unique: true });

const LocationPointSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    attendanceDayId: {
      type: Schema.Types.ObjectId,
      ref: 'AttendanceDay',
      required: true,
      index: true,
    },
    timestamp: { type: String, required: true, index: true },
    latitude: { type: Number, required: true },
    longitude: { type: Number, required: true },
    accuracyMeters: { type: Number, default: 10 },
    speedKmh: { type: Number, default: 0 },
    batteryLevel: { type: Number, default: null },
    isMock: { type: Boolean, default: false },
    source: { type: String, enum: ['gps', 'network', 'manual'], default: 'gps' },
    clientPointId: { type: String, required: true },
  },
  { timestamps: true }
);
LocationPointSchema.index({ userId: 1, clientPointId: 1 }, { unique: true });

const VisitSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    attendanceDayId: {
      type: Schema.Types.ObjectId,
      ref: 'AttendanceDay',
      required: true,
      index: true,
    },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', default: null, index: true },
    locationId: { type: Schema.Types.ObjectId, ref: 'Location', default: null },
    taskId: { type: Schema.Types.ObjectId, ref: 'Task', default: null },
    customerName: { type: String, required: true, trim: true },
    checkinTime: { type: String, required: true },
    checkinLocation: { type: GeoPointSchema, required: true },
    checkoutTime: { type: String, default: null },
    checkoutLocation: { type: GeoPointSchema, default: null },
    eventType: {
      type: String,
      enum: ['visit', 'meeting', 'campaign', 'delivery', 'service', 'other'],
      default: 'visit',
    },
    peopleMetCount: { type: Number, default: 1 },
    notes: { type: String, default: '' },
    photoUrl: { type: String, default: null },
    status: { type: String, enum: ['ongoing', 'completed'], default: 'ongoing' },
    durationMinutes: { type: Number, default: 0 },
    distanceFromPreviousKm: { type: Number, default: 0 },
    geofenceFlagged: { type: Boolean, default: false },
    geofenceDistanceMeters: { type: Number, default: null },
    approvalStatus: {
      type: String,
      enum: ['not-required', 'pending', 'approved', 'rejected'],
      default: 'not-required',
    },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

const NotificationSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type: { type: String, required: true },
    title: { type: String, required: true },
    body: { type: String, required: true },
    relatedId: { type: String, default: null },
    isRead: { type: Boolean, default: false },
  },
  { timestamps: true }
);

const AuditLogSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    actorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    actorName: { type: String, required: true },
    action: { type: String, required: true },
    entity: { type: String, required: true },
    entityId: { type: String, required: true },
    beforeSummary: { type: Schema.Types.Mixed, default: null },
    afterSummary: { type: Schema.Types.Mixed, default: null },
  },
  { timestamps: true }
);

// ======================= PHASE 2 SCHEMAS =======================

const TaskSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    title: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    taskType: { type: String, default: 'visit' },
    assignedTo: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    assignedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', default: null },
    locationId: { type: Schema.Types.ObjectId, ref: 'Location', default: null },
    dueDate: { type: String, required: true, index: true },
    dueTime: { type: String, default: '17:00' },
    reminderMinutesBefore: { type: Number, default: 30 },
    repeat: { type: String, enum: ['none', 'daily', 'weekly', 'monthly'], default: 'none' },
    priority: { type: String, enum: ['low', 'medium', 'high'], default: 'medium' },
    status: {
      type: String,
      enum: ['pending', 'in-progress', 'completed', 'cancelled'],
      default: 'pending',
    },
    completedAt: { type: String, default: null },
    completionNote: { type: String, default: '' },
    completionPhotoUrl: { type: String, default: null },
    visitId: { type: Schema.Types.ObjectId, ref: 'Visit', default: null },
    overdueNotifiedDate: { type: String, default: null },
    history: { type: [Schema.Types.Mixed], default: [] },
  },
  { timestamps: true }
);

const CustomerSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    name: { type: String, required: true, trim: true },
    code: { type: String, required: true, trim: true },
    contactPerson: { type: String, default: '' },
    phone: { type: String, default: '' },
    email: { type: String, default: '' },
    address: { type: String, default: '' },
    latitude: { type: Number, default: null },
    longitude: { type: Number, default: null },
    radiusMeters: { type: Number, default: 150 },
    assignedTo: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    tags: { type: [String], default: [] },
    status: { type: String, enum: ['active', 'inactive'], default: 'active' },
    notes: { type: String, default: '' },
    lastVisitAt: { type: String, default: null },
    totalVisits: { type: Number, default: 0 },
  },
  { timestamps: true }
);
CustomerSchema.index({ companyId: 1, code: 1 }, { unique: true });

const LocationSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    name: { type: String, required: true, trim: true },
    address: { type: String, default: '' },
    latitude: { type: Number, required: true },
    longitude: { type: Number, required: true },
    radiusMeters: { type: Number, default: 200 },
    assignedUserIds: { type: [Schema.Types.ObjectId], ref: 'User', default: [] },
    notes: { type: String, default: '' },
    status: { type: String, enum: ['active', 'inactive'], default: 'active' },
  },
  { timestamps: true }
);

const LeaveTypeSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    name: { type: String, required: true, trim: true },
    code: { type: String, required: true, trim: true },
    annualQuota: { type: Number, required: true, default: 12 },
    paid: { type: Boolean, default: true },
    halfDayAllowed: { type: Boolean, default: true },
    attachmentRequired: { type: Boolean, default: false },
  },
  { timestamps: true }
);
LeaveTypeSchema.index({ companyId: 1, code: 1 }, { unique: true });

const LeaveBalanceSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    leaveTypeId: { type: Schema.Types.ObjectId, ref: 'LeaveType', required: true },
    year: { type: Number, required: true },
    allotted: { type: Number, default: 0 },
    used: { type: Number, default: 0 },
    pending: { type: Number, default: 0 },
  },
  { timestamps: true }
);
LeaveBalanceSchema.index({ companyId: 1, userId: 1, leaveTypeId: 1, year: 1 }, { unique: true });

const LeaveRequestSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    leaveTypeId: { type: Schema.Types.ObjectId, ref: 'LeaveType', required: true },
    kind: { type: String, enum: ['leave', 'permission'], default: 'leave' },
    fromDate: { type: String, required: true },
    toDate: { type: String, required: true },
    daysCount: { type: Number, required: true, default: 1 },
    halfDay: { type: String, enum: ['none', 'first', 'second'], default: 'none' },
    permissionFromTime: { type: String, default: '' },
    permissionToTime: { type: String, default: '' },
    reason: { type: String, default: '' },
    attachmentUrl: { type: String, default: null },
    approverId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    status: {
      type: String,
      enum: ['pending', 'approved', 'rejected', 'cancelled'],
      default: 'pending',
    },
    decidedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    decidedAt: { type: String, default: null },
    decisionNote: { type: String, default: '' },
  },
  { timestamps: true }
);

const ReimbursementSettingsSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, unique: true },
    perKmRateByVehicle: {
      bike: { type: Number, default: 6 },
      car: { type: Number, default: 12 },
      bus: { type: Number, default: 3 },
      train: { type: Number, default: 2.5 },
      flight: { type: Number, default: 18 },
    },
    receiptRequired: { type: Boolean, default: true },
    approvalLevels: { type: Number, default: 1 },
    currency: { type: String, default: 'INR' },
  },
  { timestamps: true }
);

const ReimbursementClaimSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type: { type: String, enum: ['travel', 'food', 'stay', 'other'], default: 'travel' },
    vehicleType: { type: String, enum: ['bike', 'car', 'bus', 'train', 'flight', null], default: null },
    date: { type: String, required: true, index: true },
    amount: { type: Number, required: true },
    distanceKm: { type: Number, default: 0 },
    ratePerKm: { type: Number, default: 0 },
    fromPlace: { type: String, default: '' },
    toPlace: { type: String, default: '' },
    description: { type: String, default: '' },
    receiptUrl: { type: String, default: null },
    attendanceDayId: { type: Schema.Types.ObjectId, ref: 'AttendanceDay', default: null },
    trackedDistanceKm: { type: Number, default: null },
    exceedsTrackedFlag: { type: Boolean, default: false },
    approverId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    status: {
      type: String,
      enum: ['pending', 'approved', 'rejected', 'paid'],
      default: 'pending',
    },
    decidedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    decidedAt: { type: String, default: null },
    decisionNote: { type: String, default: '' },
    paidAt: { type: String, default: null },
  },
  { timestamps: true }
);

const ReportSubscriptionSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    templateId: { type: String, required: true },
    name: { type: String, required: true },
    frequency: { type: String, enum: ['daily', 'weekly', 'monthly'], default: 'daily' },
    time: { type: String, default: '08:00' },
    recipients: { type: [String], default: [] },
    filters: { type: Schema.Types.Mixed, default: () => ({}) },
    active: { type: Boolean, default: true },
    lastRunAt: { type: String, default: null },
    nextRunAt: { type: String, required: true },
  },
  { timestamps: true }
);

const GeneratedReportSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    subscriptionId: { type: Schema.Types.ObjectId, ref: 'ReportSubscription', default: null },
    templateId: { type: String, required: true },
    title: { type: String, required: true },
    dateFrom: { type: String, required: true },
    dateTo: { type: String, required: true },
    rowCount: { type: Number, default: 0 },
    fileName: { type: String, required: true },
    downloadUrl: { type: String, required: true },
    generatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    emailStatus: { type: String, enum: ['not-configured', 'sent', 'skipped'], default: 'not-configured' },
    emailRecipients: { type: [String], default: [] },
  },
  { timestamps: true }
);

const FormTemplateSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    name: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    fields: { type: [Schema.Types.Mixed], default: [] },
    assignedRoles: { type: [String], default: ['employee', 'manager'] },
    status: { type: String, enum: ['active', 'draft', 'archived'], default: 'active' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

const FormSubmissionSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    formId: { type: Schema.Types.ObjectId, ref: 'FormTemplate', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    visitId: { type: Schema.Types.ObjectId, ref: 'Visit', default: null },
    answers: { type: Schema.Types.Mixed, default: () => ({}) },
    location: { type: GeoPointSchema, default: null },
    submittedAt: { type: String, required: true },
  },
  { timestamps: true }
);

export const CompanyModel =
  mongoose.models.Company || mongoose.model('Company', CompanySchema);
export const BranchModel =
  mongoose.models.Branch || mongoose.model('Branch', BranchSchema);
export const DepartmentModel =
  mongoose.models.Department || mongoose.model('Department', DepartmentSchema);
export const UserModel =
  mongoose.models.User || mongoose.model('User', UserSchema);
export const AttendanceDayModel =
  mongoose.models.AttendanceDay || mongoose.model('AttendanceDay', AttendanceDaySchema);
export const LocationPointModel =
  mongoose.models.LocationPoint || mongoose.model('LocationPoint', LocationPointSchema);
export const VisitModel =
  mongoose.models.Visit || mongoose.model('Visit', VisitSchema);
export const NotificationModel =
  mongoose.models.Notification || mongoose.model('Notification', NotificationSchema);
export const AuditLogModel =
  mongoose.models.AuditLog || mongoose.model('AuditLog', AuditLogSchema);

// Phase 2 Models
export const TaskModel =
  mongoose.models.Task || mongoose.model('Task', TaskSchema);
export const CustomerModel =
  mongoose.models.Customer || mongoose.model('Customer', CustomerSchema);
export const LocationModel =
  mongoose.models.Location || mongoose.model('Location', LocationSchema);
export const LeaveTypeModel =
  mongoose.models.LeaveType || mongoose.model('LeaveType', LeaveTypeSchema);
export const LeaveBalanceModel =
  mongoose.models.LeaveBalance || mongoose.model('LeaveBalance', LeaveBalanceSchema);
export const LeaveRequestModel =
  mongoose.models.LeaveRequest || mongoose.model('LeaveRequest', LeaveRequestSchema);
export const ReimbursementSettingsModel =
  mongoose.models.ReimbursementSettings ||
  mongoose.model('ReimbursementSettings', ReimbursementSettingsSchema);
export const ReimbursementClaimModel =
  mongoose.models.ReimbursementClaim ||
  mongoose.model('ReimbursementClaim', ReimbursementClaimSchema);
export const ReportSubscriptionModel =
  mongoose.models.ReportSubscription ||
  mongoose.model('ReportSubscription', ReportSubscriptionSchema);
export const GeneratedReportModel =
  mongoose.models.GeneratedReport ||
  mongoose.model('GeneratedReport', GeneratedReportSchema);
export const FormTemplateModel =
  mongoose.models.FormTemplate ||
  mongoose.model('FormTemplate', FormTemplateSchema);
export const FormSubmissionModel =
  mongoose.models.FormSubmission ||
  mongoose.model('FormSubmission', FormSubmissionSchema);

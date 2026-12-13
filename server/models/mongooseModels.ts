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
    workStartTime: { type: String, default: '09:00' },
    workEndTime: { type: String, default: '18:00' },
    workDays: { type: [Number], default: [1, 2, 3, 4, 5, 6] },
    trackingEnabled: { type: Boolean, default: true },
    trackingStartTime: { type: String, default: '09:00' },
    trackingEndTime: { type: String, default: '18:30' },
    trackingMode: { type: String, enum: ['interval', 'continuous'], default: 'interval' },
    trackingIntervalSeconds: { type: Number, default: 60 },
    offlineTrackingAllowed: { type: Boolean, default: true },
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
      tasks: { type: Boolean, default: false },
    },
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
    radiusMeters: { type: Number, default: 250 },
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
    email: { type: String, required: true, lowercase: true, trim: true, index: true },
    phone: { type: String, required: true, trim: true, index: true },
    passwordHash: { type: String, required: true },
    role: {
      type: String,
      enum: ['super_admin', 'admin', 'manager', 'employee'],
      default: 'employee',
    },
    reportingTo: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', default: null },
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
UserSchema.index({ companyId: 1, email: 1 }, { unique: true });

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
    type: {
      type: String,
      enum: [
        'attendance',
        'checkin',
        'checkout',
        'location-gap',
        'mock-location',
        'device-pin-request',
      ],
      required: true,
    },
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

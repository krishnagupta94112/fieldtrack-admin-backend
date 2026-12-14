import type {
  AttendanceCapturingMode,
  BranchDoc,
  LocationDoc,
  Role,
  UserType,
  WorkLocationConfigMode,
} from '../../server/types';
import {
  combineCountryCodeAndPhone,
  isValidPhoneNumber,
  splitPhoneNumber,
} from '../../server/utils/phone';
import type { SafeUser } from '../context/AuthContext';

export type WizardStep = 1 | 2 | 3 | 4;

export interface WorkingHoursOption {
  label: string;
  start: string;
  end: string;
}

export const WORKING_HOURS_OPTIONS: WorkingHoursOption[] = [
  { label: '9:00 AM - 6:00 PM', start: '09:00', end: '18:00' },
  { label: '9:30 AM - 6:30 PM', start: '09:30', end: '18:30' },
  { label: '10:00 AM - 7:00 PM', start: '10:00', end: '19:00' },
  { label: '8:00 AM - 5:00 PM', start: '08:00', end: '17:00' },
  { label: '10:00 AM - 6:00 PM', start: '10:00', end: '18:00' },
  { label: 'Flexible Shift', start: '09:00', end: '18:00' },
];

export const TIMEZONE_OPTIONS = [
  { value: 'Asia/Kolkata', label: 'Asia/Kolkata (IST, UTC+05:30)' },
  { value: 'UTC', label: 'UTC' },
  { value: 'Asia/Dubai', label: 'Asia/Dubai (GST, UTC+04:00)' },
  { value: 'Asia/Singapore', label: 'Asia/Singapore (SGT, UTC+08:00)' },
  { value: 'Europe/London', label: 'Europe/London (GMT/BST)' },
  { value: 'America/New_York', label: 'America/New_York (EST/EDT)' },
];

export const TRACKING_FREQUENCY_OPTIONS = [
  { value: 1, label: '1 min' },
  { value: 2, label: '2 mins' },
  { value: 5, label: '5 mins' },
  { value: 10, label: '10 mins' },
  { value: 15, label: '15 mins' },
  { value: 30, label: '30 mins' },
];

export const LEAVE_POLICY_OPTIONS = [
  { value: 'Standard Annual Policy', label: 'Standard Annual Policy (CL 12 / SL 8 / EL 15)' },
  { value: 'Field Staff Policy', label: 'Field Staff Policy (CL 10 / SL 8 / EL 12)' },
  { value: 'Contract / Pro-rata', label: 'Contract / Pro-rata Policy' },
  { value: 'No Paid Leave', label: 'No Paid Leave' },
];

export interface UserWizardFormState {
  // Step 1 — User Details
  firstName: string;
  lastName: string;
  countryCode: string;
  phone: string;
  email: string;
  password: string;
  userType: UserType;
  workLocationId: string;
  reportingTo: string;

  // Step 2 — Configuration
  workLocationConfig: WorkLocationConfigMode;
  attendanceCapturing: AttendanceCapturingMode;
  workingHoursLabel: string;
  timezone: string;
  selfieAttendance: boolean;
  faceAttendance: boolean;
  deviceBinding: boolean;
  workOffline: boolean;
  markAbsentIfNotCheckedIn: boolean;
  multipleCheckinCheckout: boolean;

  trackingEnabled: boolean;
  trackLocationFrequencyMinutes: number;
  trackBatteryLevel: boolean;
  screenshotTracking: boolean;
  trackAppActivity: boolean;
  allowMockLocation: boolean;
  trackLocationAccuracy: boolean;

  leaveBalancePolicy: string;
  locationRadiusMeters: string;

  hideClients: boolean;
  notifyOnLoginLogout: boolean;
  allowAddNotes: boolean;
  allowAddClient: boolean;
  allowAddProduct: boolean;

  // Step 3 — Meeting Notes (Lifecycle Forms)
  loginFormId: string;
  checkinFormId: string;
  checkoutFormId: string;
  logoutFormId: string;

  // Step 4 — Others (Employee Info)
  employmentType: 'full-time' | 'contract' | 'part-time';
  employeeCode: string;
  joiningDate: string;
  jobTitle: string;
  departmentId: string;
  role: Role;
  status: 'active' | 'inactive' | 'suspended';
}

export interface UserWizardValidationResult {
  valid: boolean;
  errors: Record<string, string>;
  firstErrorStep: WizardStep | null;
  stepErrorCounts: Record<WizardStep, number>;
}

export function createInitialUserWizardState(defaults?: {
  workLocationId?: string;
  reportingTo?: string;
  departmentId?: string;
  timezone?: string;
}): UserWizardFormState {
  return {
    firstName: '',
    lastName: '',
    countryCode: '+91',
    phone: '',
    email: '',
    password: '',
    userType: 'on-field',
    workLocationId: defaults?.workLocationId ?? '',
    reportingTo: defaults?.reportingTo ?? '',

    workLocationConfig: 'fixed',
    attendanceCapturing: 'self',
    workingHoursLabel: '9:00 AM - 6:00 PM',
    timezone: defaults?.timezone || 'Asia/Kolkata',
    selfieAttendance: false,
    faceAttendance: false,
    deviceBinding: true,
    workOffline: true,
    markAbsentIfNotCheckedIn: false,
    multipleCheckinCheckout: false,

    trackingEnabled: true,
    trackLocationFrequencyMinutes: 5,
    trackBatteryLevel: true,
    screenshotTracking: false,
    trackAppActivity: false,
    allowMockLocation: false,
    trackLocationAccuracy: true,

    leaveBalancePolicy: 'Standard Annual Policy',
    locationRadiusMeters: '100',

    hideClients: false,
    notifyOnLoginLogout: false,
    allowAddNotes: true,
    allowAddClient: true,
    allowAddProduct: false,

    loginFormId: '',
    checkinFormId: '',
    checkoutFormId: '',
    logoutFormId: '',

    employmentType: 'full-time',
    employeeCode: '',
    joiningDate: new Date().toISOString().slice(0, 10),
    jobTitle: '',
    departmentId: defaults?.departmentId ?? '',
    role: 'employee',
    status: 'active',
  };
}

export function userToWizardFormState(user: SafeUser): UserWizardFormState {
  const parts = user.name.trim().split(/\s+/);
  const firstName = user.firstName || parts[0] || '';
  const lastName =
    user.lastName !== undefined ? user.lastName : parts.slice(1).join(' ');
  const { countryCode, nationalNumber } = splitPhoneNumber(
    user.phone,
    user.countryCode || '+91'
  );
  const cfg = user.config || ({} as SafeUser['config']);

  const matchedHours =
    WORKING_HOURS_OPTIONS.find(
      (o) => o.start === cfg.workStartTime && o.end === cfg.workEndTime
    )?.label ||
    cfg.workingHoursLabel ||
    '9:00 AM - 6:00 PM';

  const freqMins =
    cfg.trackLocationFrequencyMinutes ??
    Math.max(1, Math.round((cfg.trackingIntervalSeconds || 300) / 60));

  const employmentType: 'full-time' | 'contract' | 'part-time' =
    user.employmentType === 'contract'
      ? 'contract'
      : user.employmentType === 'part-time'
        ? 'part-time'
        : 'full-time';

  const workLocationId =
    user.workLocationId || cfg.attendanceLocationId || user.branchId || '';

  return {
    firstName,
    lastName,
    countryCode: user.countryCode || countryCode,
    phone: nationalNumber,
    email: user.email || '',
    password: '',
    userType: user.userType || 'on-field',
    workLocationId,
    reportingTo: user.reportingTo || '',

    workLocationConfig:
      cfg.workLocationConfig ||
      (cfg.attendanceMethod === 'non-restricted' ? 'flexible' : 'fixed'),
    attendanceCapturing: cfg.attendanceCapturing || 'self',
    workingHoursLabel: matchedHours,
    timezone: cfg.timezone || 'Asia/Kolkata',
    selfieAttendance: Boolean(cfg.selfieAttendance),
    faceAttendance: cfg.faceAttendance ?? cfg.attendanceMethod === 'face',
    deviceBinding: cfg.deviceBinding ?? true,
    workOffline: cfg.workOffline ?? cfg.offlineTrackingAllowed ?? true,
    markAbsentIfNotCheckedIn: Boolean(cfg.markAbsentIfNotCheckedIn),
    multipleCheckinCheckout: Boolean(cfg.multipleCheckinCheckout),

    trackingEnabled: cfg.trackingEnabled ?? true,
    trackLocationFrequencyMinutes: freqMins,
    trackBatteryLevel: cfg.trackBatteryLevel ?? true,
    screenshotTracking: Boolean(cfg.screenshotTracking),
    trackAppActivity: Boolean(cfg.trackAppActivity),
    allowMockLocation: Boolean(cfg.allowMockLocation),
    trackLocationAccuracy: cfg.trackLocationAccuracy ?? true,

    leaveBalancePolicy: cfg.leaveBalancePolicy || 'Standard Annual Policy',
    locationRadiusMeters: String(
      cfg.locationRadiusMeters ?? cfg.attendanceLocation?.radiusMeters ?? 100
    ),

    hideClients: Boolean(cfg.hideClients),
    notifyOnLoginLogout: Boolean(cfg.notifyOnLoginLogout),
    allowAddNotes: cfg.allowAddNotes ?? true,
    allowAddClient: cfg.allowAddClient ?? true,
    allowAddProduct: Boolean(cfg.allowAddProduct),

    loginFormId: cfg.meetingNotes?.loginFormId || '',
    checkinFormId: cfg.meetingNotes?.checkinFormId || '',
    checkoutFormId: cfg.meetingNotes?.checkoutFormId || '',
    logoutFormId: cfg.meetingNotes?.logoutFormId || '',

    employmentType,
    employeeCode: user.employeeCode || '',
    joiningDate: user.joiningDate || new Date().toISOString().slice(0, 10),
    jobTitle: user.jobTitle || '',
    departmentId: user.departmentId || '',
    role: user.role,
    status: user.status,
  };
}

export function validateUserWizard(
  form: UserWizardFormState,
  options: { isEditing: boolean; allowEmptyReportingManager?: boolean }
): UserWizardValidationResult {
  const errors: Record<string, string> = {};
  const stepErrorCounts: Record<WizardStep, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };

  const addError = (step: WizardStep, field: string, message: string) => {
    errors[field] = message;
    stepErrorCounts[step] += 1;
  };

  // Step 1 validation
  if (!form.firstName.trim()) {
    addError(1, 'firstName', 'First Name is required.');
  }

  const combinedPhone = combineCountryCodeAndPhone(form.countryCode, form.phone);
  if (!form.phone.trim()) {
    addError(1, 'phone', 'Mobile Number is required.');
  } else if (!isValidPhoneNumber(combinedPhone, form.countryCode)) {
    addError(1, 'phone', 'Enter a valid mobile number (10–15 digits).');
  }

  if (form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
    addError(1, 'email', 'Enter a valid email address or leave it blank.');
  }

  if (!options.isEditing) {
    if (!form.password || form.password.length < 6) {
      addError(1, 'password', 'Password is required (min 6 characters).');
    }
  } else if (form.password && form.password.length < 6) {
    addError(1, 'password', 'New password must be at least 6 characters.');
  }

  if (!form.userType) {
    addError(1, 'userType', 'User Type is required.');
  }

  if (!form.workLocationId) {
    addError(1, 'workLocationId', 'Work Location is required.');
  }

  if (!form.reportingTo && !options.allowEmptyReportingManager) {
    addError(1, 'reportingTo', 'Reporting Manager is required.');
  }

  // Step 2 validation
  const radiusVal = Number(form.locationRadiusMeters);
  if (
    form.locationRadiusMeters.trim() !== '' &&
    (!Number.isFinite(radiusVal) || radiusVal < 20 || radiusVal > 50000)
  ) {
    addError(2, 'locationRadiusMeters', 'Location radius must be between 20 and 50,000 meters.');
  }

  // Step 4 validation
  if (!form.employmentType) {
    addError(4, 'employmentType', 'Employment Type is required.');
  }

  if (!form.employeeCode.trim()) {
    addError(4, 'employeeCode', 'Employee ID is required.');
  }

  if (!form.departmentId) {
    addError(4, 'departmentId', 'Department Name is required.');
  }

  const firstErrorStep: WizardStep | null =
    stepErrorCounts[1] > 0
      ? 1
      : stepErrorCounts[2] > 0
        ? 2
        : stepErrorCounts[3] > 0
          ? 3
          : stepErrorCounts[4] > 0
            ? 4
            : null;

  return {
    valid: firstErrorStep === null,
    errors,
    firstErrorStep,
    stepErrorCounts,
  };
}

export function buildUserSubmitPayload(
  form: UserWizardFormState,
  options: {
    isEditing: boolean;
    branches: BranchDoc[];
    locations: LocationDoc[];
  }
): Record<string, unknown> {
  const firstName = form.firstName.trim();
  const lastName = form.lastName.trim();
  const name = [firstName, lastName].filter(Boolean).join(' ');
  const normalizedPhone = combineCountryCodeAndPhone(form.countryCode, form.phone);

  const matchedBranch = options.branches.find((b) => b._id === form.workLocationId);
  const matchedLocation = options.locations.find((l) => l._id === form.workLocationId);
  const workLocationType: 'branch' | 'location' | null = matchedBranch
    ? 'branch'
    : matchedLocation
      ? 'location'
      : null;

  const hoursOption =
    WORKING_HOURS_OPTIONS.find((h) => h.label === form.workingHoursLabel) ||
    WORKING_HOURS_OPTIONS[0];
  const radiusMeters = Math.max(20, Number(form.locationRadiusMeters) || 100);

  const attendanceMethod = form.faceAttendance
    ? 'face'
    : form.workLocationConfig === 'flexible'
      ? 'non-restricted'
      : 'location-restricted';

  const payload: Record<string, unknown> = {
    firstName,
    lastName,
    name,
    countryCode: form.countryCode || '+91',
    phone: normalizedPhone,
    email: form.email.trim(),
    userType: form.userType,
    workLocationId: form.workLocationId || null,
    workLocationType,
    branchId: matchedBranch ? matchedBranch._id : null,
    reportingTo: form.reportingTo || null,
    employmentType: form.employmentType,
    employeeCode: form.employeeCode.trim(),
    joiningDate: form.joiningDate,
    jobTitle: form.jobTitle.trim(),
    departmentId: form.departmentId || null,
    role: form.role,
    status: form.status,
    config: {
      attendanceMethod,
      attendanceLocationId: matchedLocation ? matchedLocation._id : null,
      workStartTime: hoursOption.start,
      workEndTime: hoursOption.end,
      workLocationConfig: form.workLocationConfig,
      attendanceCapturing: form.attendanceCapturing,
      workingHoursLabel: form.workingHoursLabel,
      timezone: form.timezone,
      selfieAttendance: form.selfieAttendance,
      faceAttendance: form.faceAttendance,
      deviceBinding: form.deviceBinding,
      workOffline: form.workOffline,
      offlineTrackingAllowed: form.workOffline,
      markAbsentIfNotCheckedIn: form.markAbsentIfNotCheckedIn,
      multipleCheckinCheckout: form.multipleCheckinCheckout,
      trackingEnabled: form.trackingEnabled,
      trackingMode: 'interval',
      trackLocationFrequencyMinutes: Number(form.trackLocationFrequencyMinutes) || 5,
      trackingIntervalSeconds: (Number(form.trackLocationFrequencyMinutes) || 5) * 60,
      trackBatteryLevel: form.trackBatteryLevel,
      screenshotTracking: form.screenshotTracking,
      trackAppActivity: form.trackAppActivity,
      allowMockLocation: form.allowMockLocation,
      trackLocationAccuracy: form.trackLocationAccuracy,
      leaveBalancePolicy: form.leaveBalancePolicy,
      locationRadiusMeters: radiusMeters,
      hideClients: form.hideClients,
      notifyOnLoginLogout: form.notifyOnLoginLogout,
      allowAddNotes: form.allowAddNotes,
      allowAddClient: form.allowAddClient,
      allowAddProduct: form.allowAddProduct,
      meetingNotes: {
        loginFormId: form.loginFormId || null,
        checkinFormId: form.checkinFormId || null,
        checkoutFormId: form.checkoutFormId || null,
        logoutFormId: form.logoutFormId || null,
      },
    },
  };

  if (form.password) {
    payload.password = form.password;
  }

  return payload;
}

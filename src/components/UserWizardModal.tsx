import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Briefcase,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Send,
  Sliders,
  User as UserIcon,
} from 'lucide-react';
import type {
  AttendanceCapturingMode,
  BranchDoc,
  DepartmentDoc,
  FormTemplateDoc,
  LocationDoc,
  Role,
  UserType,
  WorkLocationConfigMode,
} from '../../server/types';
import { SUPPORTED_COUNTRY_CODES } from '../../server/utils/phone';
import type { SafeUser } from '../context/AuthContext';
import {
  LEAVE_POLICY_OPTIONS,
  TIMEZONE_OPTIONS,
  TRACKING_FREQUENCY_OPTIONS,
  WORKING_HOURS_OPTIONS,
  buildUserSubmitPayload,
  createInitialUserWizardState,
  userToWizardFormState,
  validateUserWizard,
  type UserWizardFormState,
  type WizardStep,
} from '../utils/userWizardValidation';
import { AppleSwitch, GlassModal } from './GlassUI';

interface UserWizardModalProps {
  open: boolean;
  editingUser: SafeUser | null;
  branches: BranchDoc[];
  locations: LocationDoc[];
  departments: DepartmentDoc[];
  managers: SafeUser[];
  forms: FormTemplateDoc[];
  companyTimezone?: string;
  saving: boolean;
  serverError: string | null;
  onClose: () => void;
  onSubmit: (payload: Record<string, unknown>) => Promise<void>;
}

const STEPS: Array<{
  num: WizardStep;
  title: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { num: 1, title: 'User Details', subtitle: 'Identity & role scope', icon: UserIcon },
  { num: 2, title: 'Configuration', subtitle: 'Attendance & tracking', icon: Sliders },
  { num: 3, title: 'Meeting Notes', subtitle: 'Lifecycle forms', icon: ClipboardList },
  { num: 4, title: 'Others', subtitle: 'Employee information', icon: Briefcase },
];

const FIELD_STEP_MAP: Record<string, WizardStep> = {
  firstName: 1,
  phone: 1,
  email: 1,
  password: 1,
  userType: 1,
  workLocationId: 1,
  reportingTo: 1,
  locationRadiusMeters: 2,
  employmentType: 4,
  employeeCode: 4,
  departmentId: 4,
};

function computeStepErrorCounts(errs: Record<string, string>): Record<WizardStep, number> {
  const counts: Record<WizardStep, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
  for (const key of Object.keys(errs)) {
    const mappedStep = FIELD_STEP_MAP[key];
    if (mappedStep) {
      counts[mappedStep] += 1;
    }
  }
  return counts;
}

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p className="mt-1 text-[11px] font-semibold text-rose-600 dark:text-rose-300 flex items-center gap-1">
      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
      <span>{message}</span>
    </p>
  );
}

function ToggleRow({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="rounded-2xl px-3.5 py-2.5 bg-white/45 dark:bg-white/6 border border-slate-900/8 dark:border-white/10 flex items-center justify-between gap-3">
      <div className="min-w-0">
        <div className="text-xs font-semibold text-slate-900 dark:text-white">{label}</div>
        {hint && (
          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{hint}</div>
        )}
      </div>
      <AppleSwitch checked={checked} onChange={onChange} label={label} />
    </div>
  );
}

export function UserWizardModal({
  open,
  editingUser,
  branches,
  locations,
  departments,
  managers,
  forms,
  companyTimezone = 'Asia/Kolkata',
  saving,
  serverError,
  onClose,
  onSubmit,
}: UserWizardModalProps) {
  const [step, setStep] = useState<WizardStep>(1);
  const [form, setForm] = useState<UserWizardFormState>(() =>
    createInitialUserWizardState({ timezone: companyTimezone })
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [bannerStep, setBannerStep] = useState<WizardStep | null>(null);

  const stepErrorCounts = computeStepErrorCounts(errors);
  const validationBanner =
    bannerStep && stepErrorCounts[bannerStep] > 0
      ? `Please fix the highlighted required field(s) in Step ${bannerStep} (${
          STEPS.find((s) => s.num === bannerStep)?.title ?? 'Step'
        }) before submitting.`
      : null;

  // Initialize form ONLY when modal opens or editing target changes
  useEffect(() => {
    if (!open) return;
    setStep(1);
    setErrors({});
    setBannerStep(null);

    if (editingUser) {
      setForm(userToWizardFormState(editingUser));
    } else {
      setForm(
        createInitialUserWizardState({
          workLocationId: '',
          reportingTo: '',
          departmentId: '',
          timezone: companyTimezone,
        })
      );
    }
  }, [open, editingUser, companyTimezone]);

  const updateField = <K extends keyof UserWizardFormState>(
    key: K,
    value: UserWizardFormState[K]
  ) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (errors[key]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const handleFinalSubmit = async () => {
    const isEditing = Boolean(editingUser);
    const allowEmptyReportingManager = Boolean(
      editingUser && editingUser.role === 'super_admin' && !editingUser.reportingTo
    );

    const validation = validateUserWizard(form, {
      isEditing,
      allowEmptyReportingManager,
    });

    setErrors(validation.errors);

    if (!validation.valid && validation.firstErrorStep) {
      setStep(validation.firstErrorStep);
      setBannerStep(validation.firstErrorStep);
      return;
    }

    setBannerStep(null);
    const payload = buildUserSubmitPayload(form, {
      isEditing,
      branches,
      locations,
    });
    await onSubmit(payload);
  };

  const inputBorderClass = (field: string) =>
    errors[field]
      ? 'border-rose-500 dark:border-rose-400 ring-2 ring-rose-500/25'
      : '';

  const eligibleManagers = managers.filter((m) => m._id !== editingUser?._id);
  const activeForms = forms.filter((f) => f.status !== 'archived');

  return (
    <GlassModal
      open={open}
      onClose={onClose}
      title={editingUser ? `Edit User — ${editingUser.name}` : 'Add New User'}
      subtitle="Move freely across all 4 steps. Nothing is saved until you click SUBMIT on Step 4."
      maxWidth="max-w-4xl"
    >
      {/* 4 Clickable Step Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 mb-6" role="tablist" aria-label="User onboarding steps">
        {STEPS.map((s) => {
          const Icon = s.icon;
          const isActive = step === s.num;
          const errCount = stepErrorCounts[s.num];
          return (
            <button
              key={s.num}
              type="button"
              role="tab"
              aria-selected={isActive}
              data-testid={`wizard-step-card-${s.num}`}
              onClick={() => setStep(s.num)}
              className={`relative rounded-2xl p-3 text-left transition-all cursor-pointer border flex items-start gap-2.5 min-h-[64px] ${
                isActive
                  ? 'nav-pill-active border-indigo-400/60 shadow-lg'
                  : errCount > 0
                    ? 'bg-rose-500/12 border-rose-500/45 text-rose-700 dark:text-rose-200'
                    : 'btn-secondary-glass border-slate-900/10 dark:border-white/12 text-slate-700 dark:text-slate-200 hover:border-indigo-400/40'
              }`}
            >
              <div
                className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                  isActive
                    ? 'bg-white/20 text-white'
                    : errCount > 0
                      ? 'bg-rose-500/20 text-rose-600 dark:text-rose-200'
                      : 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300'
                }`}
              >
                <Icon className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-bold uppercase tracking-wider opacity-80">
                  Step {s.num}
                </div>
                <div className="text-xs font-extrabold truncate">{s.title}</div>
                <div className="text-[10px] opacity-75 truncate">{s.subtitle}</div>
              </div>
              {errCount > 0 && (
                <span
                  data-testid={`wizard-step-error-badge-${s.num}`}
                  aria-label={`${errCount} error(s) in step ${s.num}`}
                  className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-bold leading-none"
                >
                  {errCount}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Validation or Server Error Alert */}
      {(validationBanner || serverError) && (
        <div
          role="alert"
          data-testid="wizard-error-banner"
          className="mb-5 rounded-2xl px-4 py-3 text-xs font-semibold bg-rose-500/15 border border-rose-500/40 text-rose-700 dark:text-rose-200 flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{serverError || validationBanner}</span>
        </div>
      )}

      {/* Step Content (NOT auto-submitted by Enter; ONLY SUBMIT button on Step 4 submits) */}
      <div className="space-y-5">
        {/* ==================== STEP 1: USER DETAILS ==================== */}
        {step === 1 && (
          <div className="space-y-4" data-testid="wizard-step-1-panel">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="u-first-name" className="block text-xs font-semibold mb-1.5">
                  First Name <span className="text-rose-500">*</span>
                </label>
                <input
                  id="u-first-name"
                  type="text"
                  value={form.firstName}
                  onChange={(e) => updateField('firstName', e.target.value)}
                  placeholder="Ravi"
                  className={`glass-input w-full rounded-xl px-3.5 py-2.5 text-sm ${inputBorderClass('firstName')}`}
                />
                <FieldError message={errors.firstName} />
              </div>

              <div>
                <label htmlFor="u-last-name" className="block text-xs font-semibold mb-1.5">
                  Last Name
                </label>
                <input
                  id="u-last-name"
                  type="text"
                  value={form.lastName}
                  onChange={(e) => updateField('lastName', e.target.value)}
                  placeholder="Kumar"
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                />
              </div>

              <div>
                <label htmlFor="u-phone" className="block text-xs font-semibold mb-1.5">
                  Mobile Number <span className="text-rose-500">*</span>
                </label>
                <div className="flex gap-2">
                  <select
                    aria-label="Country Code"
                    value={form.countryCode}
                    onChange={(e) => updateField('countryCode', e.target.value)}
                    className="glass-input rounded-xl px-2.5 py-2.5 text-xs font-bold w-28 shrink-0"
                  >
                    {SUPPORTED_COUNTRY_CODES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.code}
                      </option>
                    ))}
                  </select>
                  <input
                    id="u-phone"
                    type="tel"
                    value={form.phone}
                    onChange={(e) => updateField('phone', e.target.value)}
                    placeholder="9410460640"
                    className={`glass-input flex-1 rounded-xl px-3.5 py-2.5 text-sm font-mono-tabular ${inputBorderClass('phone')}`}
                  />
                </div>
                <FieldError message={errors.phone} />
              </div>

              <div>
                <label htmlFor="u-email" className="block text-xs font-semibold mb-1.5">
                  Email <span className="text-slate-400 font-normal">(Optional)</span>
                </label>
                <input
                  id="u-email"
                  type="email"
                  value={form.email}
                  onChange={(e) => updateField('email', e.target.value)}
                  placeholder="ravi@company.com (optional)"
                  className={`glass-input w-full rounded-xl px-3.5 py-2.5 text-sm ${inputBorderClass('email')}`}
                />
                <FieldError message={errors.email} />
              </div>

              <div>
                <label htmlFor="u-password" className="block text-xs font-semibold mb-1.5">
                  {editingUser ? (
                    <>
                      Reset Password <span className="text-slate-400 font-normal">(Optional)</span>
                    </>
                  ) : (
                    <>
                      Password <span className="text-rose-500">*</span>
                    </>
                  )}
                </label>
                <input
                  id="u-password"
                  type="password"
                  value={form.password}
                  onChange={(e) => updateField('password', e.target.value)}
                  placeholder={editingUser ? 'Leave blank to keep current password' : 'Min 6 characters'}
                  className={`glass-input w-full rounded-xl px-3.5 py-2.5 text-sm ${inputBorderClass('password')}`}
                />
                <FieldError message={errors.password} />
              </div>

              <div>
                <label htmlFor="u-user-type" className="block text-xs font-semibold mb-1.5">
                  User Type <span className="text-rose-500">*</span>
                </label>
                <select
                  id="u-user-type"
                  value={form.userType}
                  onChange={(e) => updateField('userType', e.target.value as UserType)}
                  className={`glass-input w-full rounded-xl px-3.5 py-2.5 text-sm ${inputBorderClass('userType')}`}
                >
                  <option value="on-field">On-field</option>
                  <option value="office">Office</option>
                  <option value="vehicle">Vehicle</option>
                </select>
                <FieldError message={errors.userType} />
              </div>

              <div>
                <label htmlFor="u-work-location" className="block text-xs font-semibold mb-1.5">
                  Work Location <span className="text-rose-500">*</span>
                </label>
                <select
                  id="u-work-location"
                  value={form.workLocationId}
                  onChange={(e) => updateField('workLocationId', e.target.value)}
                  className={`glass-input w-full rounded-xl px-3.5 py-2.5 text-sm ${inputBorderClass('workLocationId')}`}
                >
                  <option value="">Select work location...</option>
                  {branches.length > 0 && (
                    <optgroup label="Branches">
                      {branches.map((b) => (
                        <option key={b._id} value={b._id}>
                          {b.name} ({b.radiusMeters}m)
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {locations.length > 0 && (
                    <optgroup label="Saved Locations">
                      {locations.map((l) => (
                        <option key={l._id} value={l._id}>
                          {l.name} ({l.radiusMeters}m)
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
                <FieldError message={errors.workLocationId} />
              </div>

              <div>
                <label htmlFor="u-reporting-manager" className="block text-xs font-semibold mb-1.5">
                  Reporting Manager <span className="text-rose-500">*</span>
                </label>
                <select
                  id="u-reporting-manager"
                  value={form.reportingTo}
                  onChange={(e) => updateField('reportingTo', e.target.value)}
                  className={`glass-input w-full rounded-xl px-3.5 py-2.5 text-sm ${inputBorderClass('reportingTo')}`}
                >
                  <option value="">Select reporting manager...</option>
                  {eligibleManagers.map((m) => (
                    <option key={m._id} value={m._id}>
                      {m.name} ({m.role.replace('_', ' ')})
                    </option>
                  ))}
                </select>
                <FieldError message={errors.reportingTo} />
              </div>
            </div>
          </div>
        )}

        {/* ==================== STEP 2: CONFIGURATION ==================== */}
        {step === 2 && (
          <div className="space-y-5" data-testid="wizard-step-2-panel">
            {/* Attendance Section */}
            <section className="rounded-2xl p-4 bg-white/35 dark:bg-white/5 border border-slate-900/10 dark:border-white/12 space-y-3.5">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-indigo-600 dark:text-indigo-300">
                Attendance
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="u-cfg-work-loc" className="block text-xs font-semibold mb-1">
                    Work Location
                  </label>
                  <select
                    id="u-cfg-work-loc"
                    value={form.workLocationId}
                    onChange={(e) => updateField('workLocationId', e.target.value)}
                    className="glass-input w-full rounded-xl px-3 py-2 text-xs font-medium"
                  >
                    <option value="">Select work location...</option>
                    {branches.length > 0 && (
                      <optgroup label="Branches">
                        {branches.map((b) => (
                          <option key={b._id} value={b._id}>
                            {b.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {locations.length > 0 && (
                      <optgroup label="Saved Locations">
                        {locations.map((l) => (
                          <option key={l._id} value={l._id}>
                            {l.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </div>

                <div>
                  <label htmlFor="u-cfg-loc-mode" className="block text-xs font-semibold mb-1">
                    Work Location Configuration
                  </label>
                  <select
                    id="u-cfg-loc-mode"
                    value={form.workLocationConfig}
                    onChange={(e) =>
                      updateField('workLocationConfig', e.target.value as WorkLocationConfigMode)
                    }
                    className="glass-input w-full rounded-xl px-3 py-2 text-xs font-medium"
                  >
                    <option value="fixed">Fixed</option>
                    <option value="flexible">Flexible</option>
                    <option value="auto-geofence">Auto Geo-fence</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="u-cfg-capturing" className="block text-xs font-semibold mb-1">
                    Attendance Capturing
                  </label>
                  <select
                    id="u-cfg-capturing"
                    value={form.attendanceCapturing}
                    onChange={(e) =>
                      updateField('attendanceCapturing', e.target.value as AttendanceCapturingMode)
                    }
                    className="glass-input w-full rounded-xl px-3 py-2 text-xs font-medium"
                  >
                    <option value="self">Self</option>
                    <option value="manager">Manager</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="u-cfg-hours" className="block text-xs font-semibold mb-1">
                    Working Hours
                  </label>
                  <select
                    id="u-cfg-hours"
                    value={form.workingHoursLabel}
                    onChange={(e) => updateField('workingHoursLabel', e.target.value)}
                    className="glass-input w-full rounded-xl px-3 py-2 text-xs font-medium"
                  >
                    {WORKING_HOURS_OPTIONS.map((opt) => (
                      <option key={opt.label} value={opt.label}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="u-cfg-timezone" className="block text-xs font-semibold mb-1">
                    Timezone
                  </label>
                  <select
                    id="u-cfg-timezone"
                    value={form.timezone}
                    onChange={(e) => updateField('timezone', e.target.value)}
                    className="glass-input w-full rounded-xl px-3 py-2 text-xs font-medium"
                  >
                    {TIMEZONE_OPTIONS.map((tz) => (
                      <option key={tz.value} value={tz.value}>
                        {tz.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <ToggleRow
                  label="Selfie Attendance"
                  checked={form.selfieAttendance}
                  onChange={(v) => updateField('selfieAttendance', v)}
                />
                <ToggleRow
                  label="Face Attendance"
                  checked={form.faceAttendance}
                  onChange={(v) => updateField('faceAttendance', v)}
                />
                <ToggleRow
                  label="Device Binding"
                  checked={form.deviceBinding}
                  onChange={(v) => updateField('deviceBinding', v)}
                />
                <ToggleRow
                  label="Work Offline"
                  checked={form.workOffline}
                  onChange={(v) => updateField('workOffline', v)}
                />
                <ToggleRow
                  label="Mark Absent if not checked-in"
                  checked={form.markAbsentIfNotCheckedIn}
                  onChange={(v) => updateField('markAbsentIfNotCheckedIn', v)}
                />
                <ToggleRow
                  label="Multiple Check-in / Check-out"
                  checked={form.multipleCheckinCheckout}
                  onChange={(v) => updateField('multipleCheckinCheckout', v)}
                />
              </div>
            </section>

            {/* Tracking Section */}
            <section className="rounded-2xl p-4 bg-white/35 dark:bg-white/5 border border-slate-900/10 dark:border-white/12 space-y-3.5">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-indigo-600 dark:text-indigo-300">
                Tracking
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                <ToggleRow
                  label="Track Location"
                  hint="Collect live GPS batches during active shifts"
                  checked={form.trackingEnabled}
                  onChange={(v) => updateField('trackingEnabled', v)}
                />
                <div>
                  <label htmlFor="u-cfg-freq" className="block text-xs font-semibold mb-1">
                    Track Location Frequency
                  </label>
                  <select
                    id="u-cfg-freq"
                    value={form.trackLocationFrequencyMinutes}
                    onChange={(e) =>
                      updateField('trackLocationFrequencyMinutes', Number(e.target.value))
                    }
                    className="glass-input w-full rounded-xl px-3 py-2.5 text-xs font-semibold"
                  >
                    {TRACKING_FREQUENCY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <ToggleRow
                  label="Battery Level"
                  checked={form.trackBatteryLevel}
                  onChange={(v) => updateField('trackBatteryLevel', v)}
                />
                <ToggleRow
                  label="Screenshot Tracking"
                  hint="Mobile app only"
                  checked={form.screenshotTracking}
                  onChange={(v) => updateField('screenshotTracking', v)}
                />
                <ToggleRow
                  label="Track App Activity"
                  hint="Mobile app only"
                  checked={form.trackAppActivity}
                  onChange={(v) => updateField('trackAppActivity', v)}
                />
                <ToggleRow
                  label="Allow Mock Location"
                  hint="Default OFF for anti-spoofing"
                  checked={form.allowMockLocation}
                  onChange={(v) => updateField('allowMockLocation', v)}
                />
                <ToggleRow
                  label="Track Location Accuracy"
                  checked={form.trackLocationAccuracy}
                  onChange={(v) => updateField('trackLocationAccuracy', v)}
                />
              </div>
            </section>

            {/* Leave & Location */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <section className="rounded-2xl p-4 bg-white/35 dark:bg-white/5 border border-slate-900/10 dark:border-white/12 space-y-2.5">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-indigo-600 dark:text-indigo-300">
                  Leave
                </h3>
                <div>
                  <label htmlFor="u-cfg-leave" className="block text-xs font-semibold mb-1">
                    Leave Balance
                  </label>
                  <select
                    id="u-cfg-leave"
                    value={form.leaveBalancePolicy}
                    onChange={(e) => updateField('leaveBalancePolicy', e.target.value)}
                    className="glass-input w-full rounded-xl px-3 py-2.5 text-xs font-medium"
                  >
                    {LEAVE_POLICY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </section>

              <section className="rounded-2xl p-4 bg-white/35 dark:bg-white/5 border border-slate-900/10 dark:border-white/12 space-y-2.5">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-indigo-600 dark:text-indigo-300">
                  Location
                </h3>
                <div>
                  <label htmlFor="u-cfg-radius" className="block text-xs font-semibold mb-1">
                    Location Radius (meters)
                  </label>
                  <input
                    id="u-cfg-radius"
                    type="number"
                    min={20}
                    max={50000}
                    value={form.locationRadiusMeters}
                    onChange={(e) => updateField('locationRadiusMeters', e.target.value)}
                    placeholder="100"
                    className={`glass-input w-full rounded-xl px-3 py-2.5 text-xs font-mono-tabular ${inputBorderClass('locationRadiusMeters')}`}
                  />
                  <FieldError message={errors.locationRadiusMeters} />
                </div>
              </section>
            </div>

            {/* Other Settings */}
            <section className="rounded-2xl p-4 bg-white/35 dark:bg-white/5 border border-slate-900/10 dark:border-white/12 space-y-3">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-indigo-600 dark:text-indigo-300">
                Other Settings
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <ToggleRow
                  label="Hide Clients"
                  checked={form.hideClients}
                  onChange={(v) => updateField('hideClients', v)}
                />
                <ToggleRow
                  label="Notify me when user Login/Logout"
                  checked={form.notifyOnLoginLogout}
                  onChange={(v) => updateField('notifyOnLoginLogout', v)}
                />
                <ToggleRow
                  label="Allow Add Notes"
                  checked={form.allowAddNotes}
                  onChange={(v) => updateField('allowAddNotes', v)}
                />
                <ToggleRow
                  label="Allow User to Add Client"
                  checked={form.allowAddClient}
                  onChange={(v) => updateField('allowAddClient', v)}
                />
                <ToggleRow
                  label="Allow User to Add Product"
                  checked={form.allowAddProduct}
                  onChange={(v) => updateField('allowAddProduct', v)}
                />
              </div>
            </section>
          </div>
        )}

        {/* ==================== STEP 3: MEETING NOTES ==================== */}
        {step === 3 && (
          <div className="space-y-4" data-testid="wizard-step-3-panel">
            <div className="rounded-2xl p-4 bg-white/35 dark:bg-white/5 border border-slate-900/10 dark:border-white/12 space-y-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Lifecycle Meeting Notes &amp; Forms
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Attach optional custom forms from your Form Builder to trigger at login, visit check-in, check-out, or logout.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {[
                  { id: 'u-form-login', key: 'loginFormId' as const, label: 'Login Form' },
                  { id: 'u-form-checkin', key: 'checkinFormId' as const, label: 'Check-in Form' },
                  { id: 'u-form-checkout', key: 'checkoutFormId' as const, label: 'Check-out Form' },
                  { id: 'u-form-logout', key: 'logoutFormId' as const, label: 'Logout Form' },
                ].map((item) => (
                  <div key={item.key}>
                    <label htmlFor={item.id} className="block text-xs font-semibold mb-1.5">
                      {item.label}
                    </label>
                    <select
                      id={item.id}
                      value={form[item.key]}
                      onChange={(e) => updateField(item.key, e.target.value)}
                      className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                    >
                      <option value="">No Form</option>
                      {activeForms.map((f) => (
                        <option key={f._id} value={f._id}>
                          {f.name}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ==================== STEP 4: OTHERS ==================== */}
        {step === 4 && (
          <div className="space-y-4" data-testid="wizard-step-4-panel">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="u-emp-type" className="block text-xs font-semibold mb-1.5">
                  Employment Type <span className="text-rose-500">*</span>
                </label>
                <select
                  id="u-emp-type"
                  value={form.employmentType}
                  onChange={(e) =>
                    updateField(
                      'employmentType',
                      e.target.value as 'full-time' | 'contract' | 'part-time'
                    )
                  }
                  className={`glass-input w-full rounded-xl px-3.5 py-2.5 text-sm ${inputBorderClass('employmentType')}`}
                >
                  <option value="full-time">Full Time</option>
                  <option value="contract">Contract</option>
                  <option value="part-time">Part Time</option>
                </select>
                <FieldError message={errors.employmentType} />
              </div>

              <div>
                <label htmlFor="u-emp-id" className="block text-xs font-semibold mb-1.5">
                  Employee ID <span className="text-rose-500">*</span>
                </label>
                <input
                  id="u-emp-id"
                  type="text"
                  value={form.employeeCode}
                  onChange={(e) => updateField('employeeCode', e.target.value)}
                  placeholder="EMP-101"
                  className={`glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-tabular ${inputBorderClass('employeeCode')}`}
                />
                <FieldError message={errors.employeeCode} />
              </div>

              <div>
                <label htmlFor="u-doj" className="block text-xs font-semibold mb-1.5">
                  Date of Joining
                </label>
                <input
                  id="u-doj"
                  type="date"
                  value={form.joiningDate}
                  onChange={(e) => updateField('joiningDate', e.target.value)}
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-tabular"
                />
              </div>

              <div>
                <label htmlFor="u-title" className="block text-xs font-semibold mb-1.5">
                  Title
                </label>
                <input
                  id="u-title"
                  type="text"
                  value={form.jobTitle}
                  onChange={(e) => updateField('jobTitle', e.target.value)}
                  placeholder="Field Sales Executive"
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                />
              </div>

              <div>
                <label htmlFor="u-dept" className="block text-xs font-semibold mb-1.5">
                  Department Name <span className="text-rose-500">*</span>
                </label>
                <select
                  id="u-dept"
                  value={form.departmentId}
                  onChange={(e) => updateField('departmentId', e.target.value)}
                  className={`glass-input w-full rounded-xl px-3.5 py-2.5 text-sm ${inputBorderClass('departmentId')}`}
                >
                  <option value="">Select department...</option>
                  {departments.map((d) => (
                    <option key={d._id} value={d._id}>
                      {d.name}
                    </option>
                  ))}
                </select>
                <FieldError message={errors.departmentId} />
              </div>

              <div>
                <label htmlFor="u-role" className="block text-xs font-semibold mb-1.5">
                  User Role
                </label>
                <select
                  id="u-role"
                  value={form.role}
                  onChange={(e) => updateField('role', e.target.value as Role)}
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                >
                  <option value="employee">User</option>
                  <option value="manager">Manager</option>
                  <option value="admin">Admin</option>
                  <option value="super_admin">Super Admin</option>
                </select>
              </div>

              {editingUser && (
                <div>
                  <label htmlFor="u-status" className="block text-xs font-semibold mb-1.5">
                    Account Status
                  </label>
                  <select
                    id="u-status"
                    value={form.status}
                    onChange={(e) =>
                      updateField('status', e.target.value as 'active' | 'inactive' | 'suspended')
                    }
                    className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                  >
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                    <option value="suspended">Suspended</option>
                  </select>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Footer Navigation — Steps 1-3: PREVIOUS / NEXT only; Step 4: PREVIOUS / SUBMIT */}
        <div className="flex items-center justify-between gap-3 pt-4 border-t border-slate-900/10 dark:border-white/12">
          <div>
            {step > 1 ? (
              <button
                type="button"
                data-testid="wizard-prev-btn"
                onClick={() => setStep((s) => (s - 1) as WizardStep)}
                className="btn-secondary-glass rounded-full px-5 py-2.5 text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 cursor-pointer min-h-[42px]"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>PREVIOUS</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onClose}
                className="btn-secondary-glass rounded-full px-5 py-2.5 text-xs font-semibold cursor-pointer min-h-[42px]"
              >
                Cancel
              </button>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            {step < 4 ? (
              <button
                type="button"
                data-testid="wizard-next-btn"
                onClick={() => setStep((s) => (s + 1) as WizardStep)}
                className="btn-primary-glass rounded-full px-6 py-2.5 text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 cursor-pointer min-h-[42px]"
              >
                <span>NEXT</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                disabled={saving}
                data-testid="wizard-submit-btn"
                onClick={handleFinalSubmit}
                className="btn-primary-glass rounded-full px-7 py-2.5 text-xs font-bold uppercase tracking-wider flex items-center gap-2 cursor-pointer min-h-[42px]"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{saving ? 'SUBMITTING...' : 'SUBMIT'}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </GlassModal>
  );
}

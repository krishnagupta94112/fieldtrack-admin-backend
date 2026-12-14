import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildUserSubmitPayload,
  createInitialUserWizardState,
  validateUserWizard,
} from './userWizardValidation';

test('validateUserWizard catches empty required fields across Step 1 and Step 4 and jumps to Step 1 first', () => {
  const empty = createInitialUserWizardState();
  const result = validateUserWizard(empty, { isEditing: false });

  assert.equal(result.valid, false);
  assert.equal(result.firstErrorStep, 1);
  assert.ok(result.errors.firstName);
  assert.ok(result.errors.phone);
  assert.ok(result.errors.password);
  assert.ok(result.errors.workLocationId);
  assert.ok(result.errors.reportingTo);
  assert.ok(result.errors.employeeCode);
  assert.ok(result.errors.departmentId);
  assert.equal(result.stepErrorCounts[1], 5);
  assert.equal(result.stepErrorCounts[4], 2);
});

test('validateUserWizard jumps to Step 4 when Step 1 is valid (even without optional email) and Step 4 is missing', () => {
  const state = createInitialUserWizardState();
  state.firstName = 'Vikram';
  state.lastName = 'Rathore';
  state.phone = '9410460640';
  state.email = ''; // email is optional
  state.password = 'Secret@123';
  state.workLocationId = 'branch-1';
  state.reportingTo = 'mgr-1';

  const result = validateUserWizard(state, { isEditing: false });
  assert.equal(result.valid, false);
  assert.equal(result.firstErrorStep, 4);
  assert.equal(result.stepErrorCounts[1], 0);
  assert.equal(result.stepErrorCounts[4], 2);
});

test('validateUserWizard passes on valid complete 4-step form without email and in edit mode without password', () => {
  const state = createInitialUserWizardState();
  state.firstName = 'Vikram';
  state.phone = '9410460640';
  state.email = '';
  state.password = 'Secret@123';
  state.workLocationId = 'branch-1';
  state.reportingTo = 'mgr-1';
  state.employeeCode = 'EMP-901';
  state.departmentId = 'dept-1';

  const createRes = validateUserWizard(state, { isEditing: false });
  assert.equal(createRes.valid, true);
  assert.equal(createRes.firstErrorStep, null);

  state.password = '';
  const editRes = validateUserWizard(state, { isEditing: true });
  assert.equal(editRes.valid, true);
});

test('buildUserSubmitPayload normalizes phone, maps branch/location, and includes all Step 2-4 fields', () => {
  const state = createInitialUserWizardState();
  state.firstName = 'Vikram';
  state.lastName = 'Rathore';
  state.countryCode = '+91';
  state.phone = '94104 60640';
  state.password = 'Secret@123';
  state.userType = 'vehicle';
  state.workLocationId = 'loc-1';
  state.reportingTo = 'mgr-1';
  state.trackLocationFrequencyMinutes = 10;
  state.locationRadiusMeters = '250';
  state.loginFormId = 'form-login';
  state.employeeCode = 'EMP-9410';
  state.departmentId = 'dept-1';
  state.role = 'manager';

  const payload = buildUserSubmitPayload(state, {
    isEditing: false,
    branches: [],
    locations: [
      {
        _id: 'loc-1',
        companyId: 'c1',
        name: 'Depot A',
        address: 'Addr',
        latitude: 12.97,
        longitude: 77.59,
        radiusMeters: 100,
        assignedUserIds: [],
        notes: '',
        status: 'active',
        createdAt: '',
        updatedAt: '',
      },
    ],
  });

  assert.equal(payload.name, 'Vikram Rathore');
  assert.equal(payload.phone, '+919410460640');
  assert.equal(payload.workLocationType, 'location');
  assert.equal(payload.branchId, null);
  assert.equal(payload.employeeCode, 'EMP-9410');
  const cfg = payload.config as Record<string, unknown>;
  assert.equal(cfg.attendanceLocationId, 'loc-1');
  assert.equal(cfg.trackingIntervalSeconds, 600);
  assert.equal(cfg.locationRadiusMeters, 250);
  assert.deepEqual(cfg.meetingNotes, {
    loginFormId: 'form-login',
    checkinFormId: null,
    checkoutFormId: null,
    logoutFormId: null,
  });
});

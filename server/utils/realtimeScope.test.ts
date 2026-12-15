import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canSubscriberReceiveEvent,
  parseJwtExpirySeconds,
  shouldEmitThrottledLocation,
} from './realtimeScope';

const companyUsers = [
  { _id: 'admin1', companyId: 'compA', reportingTo: null },
  { _id: 'mgrA', companyId: 'compA', reportingTo: 'admin1' },
  { _id: 'mgrB', companyId: 'compA', reportingTo: 'admin1' },
  { _id: 'empA1', companyId: 'compA', reportingTo: 'mgrA' },
  { _id: 'empB1', companyId: 'compA', reportingTo: 'mgrB' },
];

test('Company isolation: events for company A NEVER reach company B subscriber (even super_admin)', () => {
  const compBAdmin = { userId: 'bAdmin', companyId: 'compB', role: 'super_admin' as const };
  assert.equal(
    canSubscriberReceiveEvent(
      compBAdmin,
      'customer',
      { companyId: 'compA', companyWide: true },
      companyUsers
    ),
    false
  );
  assert.equal(
    canSubscriberReceiveEvent(
      compBAdmin,
      'attendance',
      { companyId: 'compA', subjectUserIds: ['empA1'] },
      companyUsers
    ),
    false
  );
});

test('Manager subtree scoping: manager receives own subtree events, NOT peer team events', () => {
  const mgrA = { userId: 'mgrA', companyId: 'compA', role: 'manager' as const };
  const mgrB = { userId: 'mgrB', companyId: 'compA', role: 'manager' as const };

  // Event for empA1 (reports to mgrA)
  assert.equal(
    canSubscriberReceiveEvent(
      mgrA,
      'attendance',
      { companyId: 'compA', subjectUserIds: ['empA1'] },
      companyUsers
    ),
    true
  );
  assert.equal(
    canSubscriberReceiveEvent(
      mgrB,
      'attendance',
      { companyId: 'compA', subjectUserIds: ['empA1'] },
      companyUsers
    ),
    false
  );

  // Company-wide unassigned customer reaches both managers
  assert.equal(
    canSubscriberReceiveEvent(
      mgrB,
      'customer',
      { companyId: 'compA', companyWide: true },
      companyUsers
    ),
    true
  );
});

test('Employee scoping: receives own events and company-wide unassigned customers, never other employees or admin-only events', () => {
  const empA1 = { userId: 'empA1', companyId: 'compA', role: 'employee' as const };

  assert.equal(
    canSubscriberReceiveEvent(
      empA1,
      'task',
      { companyId: 'compA', subjectUserIds: ['empA1'], recipientUserIds: ['empA1'] },
      companyUsers
    ),
    true
  );
  assert.equal(
    canSubscriberReceiveEvent(
      empA1,
      'task',
      { companyId: 'compA', subjectUserIds: ['empB1'], recipientUserIds: ['empB1'] },
      companyUsers
    ),
    false
  );
  assert.equal(
    canSubscriberReceiveEvent(
      empA1,
      'customer',
      { companyId: 'compA', companyWide: true },
      companyUsers
    ),
    true
  );
  assert.equal(
    canSubscriberReceiveEvent(
      empA1,
      'user',
      { companyId: 'compA', subjectUserIds: ['empA1'], adminsAndManagersOnly: true },
      companyUsers
    ),
    false
  );
});

test('Notifications are strictly delivered only to their recipientUserIds', () => {
  const admin = { userId: 'admin1', companyId: 'compA', role: 'super_admin' as const };
  const mgrA = { userId: 'mgrA', companyId: 'compA', role: 'manager' as const };

  assert.equal(
    canSubscriberReceiveEvent(
      admin,
      'notification',
      { companyId: 'compA', recipientUserIds: ['mgrA'] },
      companyUsers
    ),
    false
  );
  assert.equal(
    canSubscriberReceiveEvent(
      mgrA,
      'notification',
      { companyId: 'compA', recipientUserIds: ['mgrA'] },
      companyUsers
    ),
    true
  );
});

test('shouldEmitThrottledLocation enforces at most 1 event per user per 10 seconds', () => {
  assert.equal(shouldEmitThrottledLocation(undefined, 1000), true);
  assert.equal(shouldEmitThrottledLocation(1000, 5000), false);
  assert.equal(shouldEmitThrottledLocation(1000, 10999), false);
  assert.equal(shouldEmitThrottledLocation(1000, 11000), true);
});

test('parseJwtExpirySeconds parses h/d/m/s and numeric strings cleanly', () => {
  assert.equal(parseJwtExpirySeconds('24h'), 86400);
  assert.equal(parseJwtExpirySeconds('7d'), 604800);
  assert.equal(parseJwtExpirySeconds('30m'), 1800);
  assert.equal(parseJwtExpirySeconds('3600'), 3600);
  assert.equal(parseJwtExpirySeconds('invalid', 1234), 1234);
});

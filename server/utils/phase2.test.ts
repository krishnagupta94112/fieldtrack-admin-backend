import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canDeductLeaveBalance,
  computeKmReimbursement,
  computeLeaveDays,
  computeNextRepeatDate,
  computeNextScheduleRun,
  escapeCsvCell,
  parseCustomerCsv,
} from './phase2';

test('computeNextRepeatDate handles daily, weekly, monthly, and month-end clamping', () => {
  assert.equal(computeNextRepeatDate('2026-12-14', 'none'), null);
  assert.equal(computeNextRepeatDate('2026-12-14', 'daily'), '2026-12-15');
  assert.equal(computeNextRepeatDate('2026-12-14', 'weekly'), '2026-12-21');
  assert.equal(computeNextRepeatDate('2026-01-31', 'monthly'), '2026-02-28');
});

test('computeLeaveDays and canDeductLeaveBalance enforce quotas and half-days', () => {
  assert.equal(computeLeaveDays('2026-12-15', '2026-12-17', 'none', 'leave'), 3);
  assert.equal(computeLeaveDays('2026-12-15', '2026-12-15', 'first', 'leave'), 0.5);
  assert.equal(computeLeaveDays('2026-12-15', '2026-12-15', 'none', 'permission'), 0);

  const balance = { allotted: 10, used: 7, pending: 1 };
  assert.equal(canDeductLeaveBalance(balance, 2).ok, true);
  assert.equal(canDeductLeaveBalance(balance, 2.5).ok, false);
  // Approving an existing pending 1-day request excludes its own pending count
  assert.equal(canDeductLeaveBalance(balance, 1, 1).ok, true);
});

test('computeKmReimbursement computes amount server-side and flags >20% above tracked km', () => {
  const withinTolerance = computeKmReimbursement(12, 8, 10);
  assert.equal(withinTolerance.amount, 96);
  assert.equal(withinTolerance.exceedsTrackedFlag, false);
  assert.equal(withinTolerance.variancePercent, 20);

  const flagged = computeKmReimbursement(13.5, 8, 10);
  assert.equal(flagged.amount, 108);
  assert.equal(flagged.exceedsTrackedFlag, true);
  assert.equal(flagged.variancePercent, 35);

  const unlinked = computeKmReimbursement(15, 6, null);
  assert.equal(unlinked.amount, 90);
  assert.equal(unlinked.exceedsTrackedFlag, false);
});

test('parseCustomerCsv imports valid rows and reports row-level errors cleanly', () => {
  const csv = [
    'name,phone,address,assigned employee phone,tags',
    'Delta Clinic,+919845001122,"12 MG Road, Bengaluru",+919800000101,enterprise;clinic',
    'Bad Phone Row,123,"No valid phone",+919800000101,retail',
    'Omega Mart,+919845003344,"88 Indiranagar, Bengaluru",+919800000102,retail',
  ].join('\n');

  const result = parseCustomerCsv(csv);
  assert.equal(result.validRows.length, 2);
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].rowNumber, 3);
  assert.deepEqual(result.validRows[0].tags, ['enterprise', 'clinic']);
});

test('escapeCsvCell neutralizes spreadsheet formula injection', () => {
  assert.equal(escapeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(escapeCsvCell('+123'), "'+123");
  assert.equal(escapeCsvCell('Normal, Text'), '"Normal, Text"');
});

test('computeNextScheduleRun produces a future ISO timestamp', () => {
  const base = new Date('2026-12-14T10:00:00Z');
  const nextDaily = computeNextScheduleRun('daily', '08:00', base);
  assert.equal(nextDaily, '2026-12-15T08:00:00.000Z');
});

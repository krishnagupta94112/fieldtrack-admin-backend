import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canAccessUser,
  getAccessibleUserIds,
  getSubtreeUserIds,
  hasPermission,
} from './permissions';

const sampleUsers = [
  { _id: 'sa1', companyId: 'compA', reportingTo: null },
  { _id: 'mgr1', companyId: 'compA', reportingTo: 'sa1' },
  { _id: 'mgr2', companyId: 'compA', reportingTo: 'sa1' },
  { _id: 'emp1', companyId: 'compA', reportingTo: 'mgr1' },
  { _id: 'emp2', companyId: 'compA', reportingTo: 'mgr1' },
  { _id: 'emp3', companyId: 'compA', reportingTo: 'emp2' }, // nested report
  { _id: 'emp4', companyId: 'compA', reportingTo: 'mgr2' },
  { _id: 'other1', companyId: 'compB', reportingTo: null },
];

test('RBAC permission matrix enforces role capabilities strictly', () => {
  assert.equal(hasPermission('super_admin', 'settings', 'edit'), true);
  assert.equal(hasPermission('admin', 'users', 'delete'), true);
  assert.equal(hasPermission('manager', 'tracking', 'view'), true);
  assert.equal(hasPermission('manager', 'settings', 'edit'), false);
  assert.equal(hasPermission('manager', 'users', 'create'), false);
  assert.equal(hasPermission('employee', 'dashboard', 'view'), false);
  assert.equal(hasPermission('employee', 'users', 'view'), false);
});

test('manager subtree includes self and nested reports, excludes peer teams and other companies', () => {
  const mgr1Visible = getAccessibleUserIds(
    { userId: 'mgr1', companyId: 'compA', role: 'manager' },
    sampleUsers
  );
  assert.deepEqual([...mgr1Visible].sort(), ['emp1', 'emp2', 'emp3', 'mgr1']);
  assert.equal(mgr1Visible.has('emp4'), false);
  assert.equal(mgr1Visible.has('other1'), false);
});

test('multi-tenancy prevents even super_admin from accessing another company user', () => {
  const allowed = canAccessUser(
    { userId: 'sa1', companyId: 'compA', role: 'super_admin' },
    { _id: 'other1', companyId: 'compB' },
    sampleUsers
  );
  assert.equal(allowed, false);
});

test('subtree traversal is safe against reporting cycles', () => {
  const cyclic = [
    { _id: 'a', reportingTo: 'b' },
    { _id: 'b', reportingTo: 'a' },
    { _id: 'c', reportingTo: 'b' },
  ];
  const ids = getSubtreeUserIds('a', cyclic);
  assert.deepEqual([...ids].sort(), ['a', 'b', 'c']);
});

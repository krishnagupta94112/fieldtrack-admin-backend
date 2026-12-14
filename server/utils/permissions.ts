import type { Role, UserDoc } from '../types';

export type PermissionResource =
  | 'dashboard'
  | 'users'
  | 'orgTree'
  | 'tracking'
  | 'reports'
  | 'settings'
  | 'branches'
  | 'departments'
  | 'roles'
  | 'visits'
  | 'notifications'
  | 'auditLogs'
  | 'tasks'
  | 'customers'
  | 'locations'
  | 'leave'
  | 'reimbursements'
  | 'forms';

export type PermissionAction = 'view' | 'create' | 'edit' | 'delete' | 'approve' | 'export';

export interface RoleDefinition {
  role: Role;
  label: string;
  description: string;
  scope: 'company' | 'subtree' | 'self';
  permissions: Record<PermissionResource, PermissionAction[]>;
}

export const ROLE_PERMISSION_MATRIX: Record<Role, RoleDefinition> = {
  super_admin: {
    role: 'super_admin',
    label: 'Super Admin',
    description:
      'Full access to company configuration, users, tracking, tasks, CRM, leave, reimbursements, forms, reports, and audit logs.',
    scope: 'company',
    permissions: {
      dashboard: ['view'],
      users: ['view', 'create', 'edit', 'delete'],
      orgTree: ['view'],
      tracking: ['view'],
      reports: ['view', 'create', 'edit', 'delete', 'export'],
      settings: ['view', 'edit'],
      branches: ['view', 'create', 'edit', 'delete'],
      departments: ['view', 'create', 'edit', 'delete'],
      roles: ['view'],
      visits: ['view', 'approve'],
      notifications: ['view', 'edit'],
      auditLogs: ['view'],
      tasks: ['view', 'create', 'edit', 'delete'],
      customers: ['view', 'create', 'edit', 'delete', 'export'],
      locations: ['view', 'create', 'edit', 'delete'],
      leave: ['view', 'create', 'edit', 'delete', 'approve'],
      reimbursements: ['view', 'edit', 'approve', 'export'],
      forms: ['view', 'create', 'edit', 'delete', 'export'],
    },
  },
  admin: {
    role: 'admin',
    label: 'Admin',
    description:
      'Manages branches, departments, users, tasks, customers, locations, leave, reimbursements, forms, tracking, and reports.',
    scope: 'company',
    permissions: {
      dashboard: ['view'],
      users: ['view', 'create', 'edit', 'delete'],
      orgTree: ['view'],
      tracking: ['view'],
      reports: ['view', 'create', 'edit', 'delete', 'export'],
      settings: ['view', 'edit'],
      branches: ['view', 'create', 'edit', 'delete'],
      departments: ['view', 'create', 'edit', 'delete'],
      roles: ['view'],
      visits: ['view', 'approve'],
      notifications: ['view', 'edit'],
      auditLogs: ['view'],
      tasks: ['view', 'create', 'edit', 'delete'],
      customers: ['view', 'create', 'edit', 'delete', 'export'],
      locations: ['view', 'create', 'edit', 'delete'],
      leave: ['view', 'create', 'edit', 'delete', 'approve'],
      reimbursements: ['view', 'edit', 'approve', 'export'],
      forms: ['view', 'create', 'edit', 'delete', 'export'],
    },
  },
  manager: {
    role: 'manager',
    label: 'Manager',
    description:
      'Manages tasks, customer visits, leave/reimbursement approvals, tracking, and reports strictly for their reporting subtree.',
    scope: 'subtree',
    permissions: {
      dashboard: ['view'],
      users: ['view'],
      orgTree: ['view'],
      tracking: ['view'],
      reports: ['view', 'create', 'export'],
      settings: [],
      branches: ['view'],
      departments: ['view'],
      roles: ['view'],
      visits: ['view', 'approve'],
      notifications: ['view', 'edit'],
      auditLogs: [],
      tasks: ['view', 'create', 'edit'],
      customers: ['view', 'create', 'edit', 'export'],
      locations: ['view'],
      leave: ['view', 'approve'],
      reimbursements: ['view', 'approve', 'export'],
      forms: ['view', 'export'],
    },
  },
  employee: {
    role: 'employee',
    label: 'Employee',
    description:
      'Field staff using mobile APIs for self attendance, visits, tasks, customers, leave, claims, and forms only.',
    scope: 'self',
    permissions: {
      dashboard: [],
      users: [],
      orgTree: [],
      tracking: [],
      reports: [],
      settings: [],
      branches: [],
      departments: [],
      roles: [],
      visits: [],
      notifications: ['view', 'edit'],
      auditLogs: [],
      tasks: [],
      customers: [],
      locations: [],
      leave: [],
      reimbursements: [],
      forms: [],
    },
  },
};

export function hasPermission(
  role: Role,
  resource: PermissionResource,
  action: PermissionAction
): boolean {
  const def = ROLE_PERMISSION_MATRIX[role];
  if (!def) return false;
  return def.permissions[resource]?.includes(action) ?? false;
}

/**
 * Returns the set of user IDs visible to a manager (their own ID plus all direct and indirect reports).
 * Protected against cycles in reportingTo graphs.
 */
export function getSubtreeUserIds(
  rootUserId: string,
  companyUsers: Pick<UserDoc, '_id' | 'reportingTo'>[]
): Set<string> {
  const childrenByManager = new Map<string, string[]>();
  for (const u of companyUsers) {
    if (u.reportingTo) {
      const list = childrenByManager.get(u.reportingTo) ?? [];
      list.push(u._id);
      childrenByManager.set(u.reportingTo, list);
    }
  }

  const visited = new Set<string>([rootUserId]);
  const queue: string[] = [rootUserId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    const children = childrenByManager.get(current) ?? [];
    for (const childId of children) {
      if (!visited.has(childId)) {
        visited.add(childId);
        queue.push(childId);
      }
    }
  }
  return visited;
}

export function getAccessibleUserIds(
  actor: { userId: string; companyId: string; role: Role },
  companyUsers: Pick<UserDoc, '_id' | 'companyId' | 'reportingTo'>[]
): Set<string> {
  const sameCompany = companyUsers.filter((u) => u.companyId === actor.companyId);
  if (actor.role === 'super_admin' || actor.role === 'admin') {
    return new Set(sameCompany.map((u) => u._id));
  }
  if (actor.role === 'manager') {
    return getSubtreeUserIds(actor.userId, sameCompany);
  }
  return new Set([actor.userId]);
}

export function canAccessUser(
  actor: { userId: string; companyId: string; role: Role },
  targetUser: Pick<UserDoc, '_id' | 'companyId'>,
  companyUsers: Pick<UserDoc, '_id' | 'companyId' | 'reportingTo'>[]
): boolean {
  if (actor.companyId !== targetUser.companyId) {
    return false;
  }
  const accessible = getAccessibleUserIds(actor, companyUsers);
  return accessible.has(targetUser._id);
}

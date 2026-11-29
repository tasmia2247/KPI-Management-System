import { Role } from '../../common/enums.js';

/**
 * Seed data for the Users & Roles admin screens. Loaded into the `rbac_roles`,
 * `rbac_permissions` and `rbac_role_permissions` tables by RbacSeedService on
 * startup. Once seeded, Super Admin edits everything through the UI.
 */

export interface SeedRole {
  code: string;
  label: string;
  description: string;
  baseRole: Role;
}

export interface SeedPermission {
  module: string;
  action: string;
  code: string;
  description: string;
  grantedTo: Role[];
}

export const SEED_ROLES: SeedRole[] = [
  {
    code: 'SUPER_ADMIN',
    label: 'Super Admin',
    baseRole: Role.SUPER_ADMIN,
    description:
      'Full system oversight: manages user accounts, roles and settings, and can view every KRA, KPI and task across the organisation.',
  },
  {
    code: 'HR_ADMIN',
    label: 'HR Admin',
    baseRole: Role.HR_ADMIN,
    description:
      'Owns KRA/KPI library, master data, scoring policy, evaluation cycles, HR audit and the carry-forward workflow. Can also assign tasks.',
  },
  {
    code: 'MANAGER',
    label: 'Department Manager',
    baseRole: Role.MANAGER,
    description:
      'Assigns, edits and verifies tasks for employees in their department or reporting line. Raises KRA/KPI change requests.',
  },
  {
    code: 'EMPLOYEE',
    label: 'Employee',
    baseRole: Role.EMPLOYEE,
    description:
      'Submits weekly progress on assigned tasks, views own results and reports, and reads the KRA/KPI library for context.',
  },
  {
    code: 'MANAGEMENT',
    label: 'Management',
    baseRole: Role.MANAGEMENT,
    description:
      'Organisation-wide read access to KPI results and reports. Can record management decisions (recognition, promotion, improvement plans).',
  },
];

const ALL_ROLES: Role[] = [
  Role.SUPER_ADMIN, Role.HR_ADMIN, Role.MANAGER, Role.EMPLOYEE, Role.MANAGEMENT,
];

export const SEED_PERMISSIONS: SeedPermission[] = [
  { module: 'Overview', action: 'View dashboard', code: 'dashboard.view',
    description: 'Open the role-specific landing dashboard.', grantedTo: ALL_ROLES },
  { module: 'Overview', action: 'View notifications', code: 'notifications.view',
    description: 'Read and manage own notification inbox.', grantedTo: ALL_ROLES },

  { module: 'Master Data', action: 'View master data', code: 'master-data.view',
    description: 'View departments, designations and employee directory.',
    grantedTo: [Role.SUPER_ADMIN, Role.HR_ADMIN, Role.MANAGER, Role.EMPLOYEE] },
  { module: 'Master Data', action: 'Manage master data', code: 'master-data.manage',
    description: 'Create and edit departments, designations and employee records.',
    grantedTo: [Role.SUPER_ADMIN, Role.HR_ADMIN] },

  { module: 'KRA/KPI Library', action: 'View library', code: 'library.view',
    description: 'Browse the approved KRA and KPI catalog.', grantedTo: ALL_ROLES },
  { module: 'KRA/KPI Library', action: 'Manage library', code: 'library.manage',
    description: 'Create, edit, approve and retire KRA and KPI definitions.',
    grantedTo: [Role.SUPER_ADMIN, Role.HR_ADMIN] },
  { module: 'KRA/KPI Library', action: 'Request library changes', code: 'library.request-change',
    description: 'Submit change requests for new or revised KRAs and KPIs.',
    grantedTo: [Role.SUPER_ADMIN, Role.MANAGER] },
  { module: 'KRA/KPI Library', action: 'Approve library changes', code: 'library.approve-change',
    description: 'Review and approve or reject library change requests.',
    grantedTo: [Role.SUPER_ADMIN, Role.HR_ADMIN] },

  { module: 'Evaluation Cycles', action: 'View cycles', code: 'cycles.view',
    description: 'See cycle timelines, status and deadlines.', grantedTo: ALL_ROLES },
  { module: 'Evaluation Cycles', action: 'Manage cycles', code: 'cycles.manage',
    description: 'Create, open, finalise, close and publish cycles.',
    grantedTo: [Role.SUPER_ADMIN, Role.HR_ADMIN] },

  { module: 'Tasks', action: 'View own task set', code: 'tasks.view-own',
    description: 'View assigned tasks, their KPIs and weightages.',
    grantedTo: [Role.SUPER_ADMIN, Role.HR_ADMIN, Role.MANAGER, Role.EMPLOYEE] },
  { module: 'Tasks', action: 'View every employee’s task set', code: 'tasks.view-all',
    description: 'See every KRA/KPI assigned to each employee across departments.',
    grantedTo: [Role.SUPER_ADMIN, Role.HR_ADMIN] },
  { module: 'Tasks', action: 'Assign tasks', code: 'tasks.assign',
    description: 'Draft, save and activate task sets (must total 100%).',
    grantedTo: [Role.SUPER_ADMIN, Role.HR_ADMIN, Role.MANAGER] },
  { module: 'Tasks', action: 'Carry tasks forward', code: 'tasks.carry-forward',
    description: 'Carry incomplete tasks into the next cycle.',
    grantedTo: [Role.SUPER_ADMIN, Role.HR_ADMIN] },

  { module: 'Progress', action: 'Submit weekly progress', code: 'progress.submit',
    description: 'Submit weekly progress updates on own tasks.',
    grantedTo: [Role.SUPER_ADMIN, Role.HR_ADMIN, Role.MANAGER, Role.EMPLOYEE] },
  { module: 'Progress', action: 'Verify progress', code: 'progress.verify',
    description: 'Approve, revise or send back submitted progress updates.',
    grantedTo: [Role.SUPER_ADMIN, Role.HR_ADMIN, Role.MANAGER] },

  { module: 'HR Audit', action: 'Conduct HR audit', code: 'audit.conduct',
    description: 'Audit, finalise, return or re-open employee evaluations.',
    grantedTo: [Role.SUPER_ADMIN, Role.HR_ADMIN] },

  { module: 'Results & Reports', action: 'View KPI results', code: 'results.view',
    description: 'Read finalised KPI results within your scope.',
    grantedTo: [Role.SUPER_ADMIN, Role.HR_ADMIN, Role.MANAGER, Role.MANAGEMENT] },
  { module: 'Results & Reports', action: 'Record management decisions', code: 'results.add-decision',
    description: 'Log recognition, promotion consideration and improvement-plan decisions.',
    grantedTo: [Role.SUPER_ADMIN, Role.MANAGEMENT] },
  { module: 'Results & Reports', action: 'View reports', code: 'reports.view',
    description: 'Open organisation, department and team reports.',
    grantedTo: [Role.SUPER_ADMIN, Role.HR_ADMIN, Role.MANAGER, Role.MANAGEMENT, Role.EMPLOYEE] },

  { module: 'Audit Trail', action: 'View audit trail', code: 'audit-log.view',
    description: 'Inspect the system-wide audit log (scoped by role).',
    grantedTo: [Role.SUPER_ADMIN, Role.HR_ADMIN, Role.MANAGER, Role.EMPLOYEE] },

  { module: 'Administration', action: 'Manage user accounts', code: 'users.manage',
    description: 'Create, edit, deactivate accounts and reset passwords.',
    grantedTo: [Role.SUPER_ADMIN] },
  { module: 'Administration', action: 'Manage system settings', code: 'settings.manage',
    description: 'Change system-wide configuration (SMTP, retention, feature flags).',
    grantedTo: [Role.SUPER_ADMIN] },
  { module: 'Administration', action: 'View system health', code: 'health.view',
    description: 'Inspect database, cache and queue health.',
    grantedTo: [Role.SUPER_ADMIN] },
];

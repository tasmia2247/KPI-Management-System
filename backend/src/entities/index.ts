import {
  CycleExtension,
  EmployeeCycle,
  EvaluationCycle,
  ScoringPolicy,
} from './cycle.entities.js';
import {
  AuditRecord,
  CycleSnapshot,
  KpiResult,
  ManagementDecision,
} from './evaluation.entities.js';
import {
  PasswordResetToken,
  Session,
  User,
} from './identity.entities.js';
import {
  PermissionRecord,
  RolePermissionGrant,
  RoleRecord,
} from './rbac.entities.js';
import {
  Kpi,
  KpiChangeRequest,
  Kra,
  LibraryVersion,
} from './library.entities.js';
import {
  Department,
  Designation,
  Employee,
  EmployeeHistory,
  Responsibility,
} from './org.entities.js';
import {
  AuditLog,
  JobRun,
  Notification,
  SystemSetting,
} from './system.entities.js';
import {
  Evidence,
  ProgressUpdate,
  Task,
  TaskChangeRequest,
  TaskVersion,
  Verification,
} from './task.entities.js';

export * from './base.js';
export * from './cycle.entities.js';
export * from './evaluation.entities.js';
export * from './identity.entities.js';
export * from './library.entities.js';
export * from './org.entities.js';
export * from './rbac.entities.js';
export * from './system.entities.js';
export * from './task.entities.js';

export const ALL_ENTITIES = [
  Department,
  Designation,
  Employee,
  EmployeeHistory,
  Responsibility,
  User,
  Session,
  PasswordResetToken,
  Kra,
  Kpi,
  LibraryVersion,
  KpiChangeRequest,
  ScoringPolicy,
  EvaluationCycle,
  CycleExtension,
  EmployeeCycle,
  Task,
  TaskVersion,
  TaskChangeRequest,
  ProgressUpdate,
  Evidence,
  Verification,
  AuditRecord,
  CycleSnapshot,
  KpiResult,
  ManagementDecision,
  Notification,
  AuditLog,
  SystemSetting,
  JobRun,
  RoleRecord,
  PermissionRecord,
  RolePermissionGrant,
];

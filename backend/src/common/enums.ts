export enum Role {
  SUPER_ADMIN = 'SUPER_ADMIN',
  HR_ADMIN = 'HR_ADMIN',
  MANAGER = 'MANAGER',
  EMPLOYEE = 'EMPLOYEE',
  MANAGEMENT = 'MANAGEMENT',
}

export enum CycleType {
  THREE_MONTH = 'THREE_MONTH',
  SIX_MONTH = 'SIX_MONTH',
}

export enum CycleStatus {
  DRAFT = 'DRAFT',
  OPEN = 'OPEN',
  UNDER_EVALUATION = 'UNDER_EVALUATION',
  FINALISED = 'FINALISED',
  CLOSED = 'CLOSED',
}

export enum TaskSetStatus {
  DRAFT = 'DRAFT',
  ACTIVE = 'ACTIVE',
}

export enum TaskStatus {
  DRAFT = 'DRAFT',
  ASSIGNED = 'ASSIGNED',
  IN_PROGRESS = 'IN_PROGRESS',
  PENDING_VERIFICATION = 'PENDING_VERIFICATION',
  VERIFIED = 'VERIFIED',
  OVERDUE = 'OVERDUE',
  COMPLETED = 'COMPLETED',
  CANCELLED = 'CANCELLED',
  CARRIED_FORWARD = 'CARRIED_FORWARD',
}

/**
 * Whether a task was planned by the HOD/Manager or added by the employee
 * themself as "other" work under the cycle's HR-reserved share.
 */
export enum TaskOrigin {
  ASSIGNED = 'ASSIGNED',
  OTHER = 'OTHER',
}

/** Task statuses that still expect weekly progress updates. */
export const LIVE_TASK_STATUSES = [
  TaskStatus.ASSIGNED,
  TaskStatus.IN_PROGRESS,
  TaskStatus.PENDING_VERIFICATION,
  TaskStatus.VERIFIED,
  TaskStatus.OVERDUE,
];

/** Task statuses that count toward an employee's 100% weightage total. */
export const SCORED_TASK_STATUSES = [
  ...LIVE_TASK_STATUSES,
  TaskStatus.COMPLETED,
  TaskStatus.CARRIED_FORWARD,
];

export enum UpdateStatus {
  DRAFT = 'DRAFT',
  SUBMITTED = 'SUBMITTED',
  PENDING_REVIEW = 'PENDING_REVIEW',
  APPROVED = 'APPROVED',
  REVISED = 'REVISED',
  SENT_BACK = 'SENT_BACK',
  MISSED = 'MISSED',
}

export const VERIFIED_UPDATE_STATUSES = [
  UpdateStatus.APPROVED,
  UpdateStatus.REVISED,
];

export const AWAITING_REVIEW_STATUSES = [
  UpdateStatus.SUBMITTED,
  UpdateStatus.PENDING_REVIEW,
];

export enum VerificationDecision {
  APPROVED = 'APPROVED',
  REVISED = 'REVISED',
  SENT_BACK = 'SENT_BACK',
}

export enum AuditStatus {
  PENDING = 'PENDING',
  FLAGGED = 'FLAGGED',
  RETURNED = 'RETURNED',
  FINALISED = 'FINALISED',
  REOPENED = 'REOPENED',
}

export enum EvaluationStatus {
  PENDING_EVALUATION = 'PENDING_EVALUATION',
  FINALISED = 'FINALISED',
  INCOMPLETE = 'INCOMPLETE',
  NOT_EVALUATED = 'NOT_EVALUATED',
}

export enum HrAuditAction {
  RETURNED = 'RETURNED',
  FINALISED = 'FINALISED',
  REOPENED = 'REOPENED',
  MARKED_INCOMPLETE = 'MARKED_INCOMPLETE',
  MARKED_NOT_EVALUATED = 'MARKED_NOT_EVALUATED',
}

export enum MeasurementType {
  /** Percentage completion, higher is better — the only pilot-approved formula. */
  PERCENTAGE_HIGHER_BETTER = 'PERCENTAGE_HIGHER_BETTER',
  LOWER_BETTER = 'LOWER_BETTER',
  BINARY_MILESTONE = 'BINARY_MILESTONE',
}

export enum ChangeRequestType {
  NEW_KRA = 'NEW_KRA',
  NEW_KPI = 'NEW_KPI',
  CHANGE_KRA = 'CHANGE_KRA',
  CHANGE_KPI = 'CHANGE_KPI',
}

export enum RequestStatus {
  PENDING = 'PENDING',
  APPROVED = 'APPROVED',
  REJECTED = 'REJECTED',
}

export enum MissingDataPolicy {
  /** Missing data is flagged; HR must mark Incomplete / Not Evaluated. */
  FLAG_ONLY = 'FLAG_ONLY',
  /** HR may explicitly score a task as zero, with a recorded reason. */
  ZERO_WITH_REASON = 'ZERO_WITH_REASON',
}

export enum DepartmentAggregation {
  SIMPLE_AVERAGE = 'SIMPLE_AVERAGE',
}

export enum CarryForwardPolicy {
  RETAIN_WEIGHTAGE = 'RETAIN_WEIGHTAGE',
  REASSIGN_WEIGHTAGE = 'REASSIGN_WEIGHTAGE',
}

export enum DecisionType {
  RECOGNITION = 'RECOGNITION',
  DEVELOPMENT = 'DEVELOPMENT',
  PROMOTION_CONSIDERATION = 'PROMOTION_CONSIDERATION',
  IMPROVEMENT_PLAN = 'IMPROVEMENT_PLAN',
  OTHER = 'OTHER',
}

export enum EvidenceType {
  FILE = 'FILE',
  LINK = 'LINK',
}

export enum ExtensionType {
  ASSIGNMENT = 'ASSIGNMENT',
  SUBMISSION = 'SUBMISSION',
}

export enum EmploymentStatus {
  ACTIVE = 'ACTIVE',
  ON_LEAVE = 'ON_LEAVE',
  SEPARATED = 'SEPARATED',
}

export enum NotificationType {
  TASK_ASSIGNED = 'TASK_ASSIGNED',
  TASK_CHANGED = 'TASK_CHANGED',
  UPDATE_DUE = 'UPDATE_DUE',
  UPDATE_MISSED = 'UPDATE_MISSED',
  UPDATE_SUBMITTED = 'UPDATE_SUBMITTED',
  UPDATE_APPROVED = 'UPDATE_APPROVED',
  UPDATE_REVISED = 'UPDATE_REVISED',
  UPDATE_SENT_BACK = 'UPDATE_SENT_BACK',
  AUDIT_RETURNED = 'AUDIT_RETURNED',
  AUDIT_QUEUE = 'AUDIT_QUEUE',
  CYCLE_OPENED = 'CYCLE_OPENED',
  CYCLE_FINALISED = 'CYCLE_FINALISED',
  CYCLE_DEADLINE = 'CYCLE_DEADLINE',
  RESULT_PUBLISHED = 'RESULT_PUBLISHED',
  CHANGE_REQUEST = 'CHANGE_REQUEST',
  ACCOUNT = 'ACCOUNT',
}

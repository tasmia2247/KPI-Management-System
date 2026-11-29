/** Shapes returned by the KPI API (see /api/docs on the API server). */

export type Role = "SUPER_ADMIN" | "HR_ADMIN" | "MANAGER" | "EMPLOYEE" | "MANAGEMENT";
export type CycleStatus = "DRAFT" | "OPEN" | "UNDER_EVALUATION" | "FINALISED" | "CLOSED";
export type CycleType = "THREE_MONTH" | "SIX_MONTH";
export type TaskStatus =
  | "DRAFT" | "ASSIGNED" | "IN_PROGRESS" | "PENDING_VERIFICATION" | "VERIFIED"
  | "OVERDUE" | "COMPLETED" | "CANCELLED" | "CARRIED_FORWARD";
export type UpdateStatus =
  | "DRAFT" | "SUBMITTED" | "PENDING_REVIEW" | "APPROVED" | "REVISED" | "SENT_BACK" | "MISSED";
export type AuditStatus = "PENDING" | "FLAGGED" | "RETURNED" | "FINALISED" | "REOPENED";
export type EvaluationStatus = "PENDING_EVALUATION" | "FINALISED" | "INCOMPLETE" | "NOT_EVALUATED";
export type RequestStatus = "PENDING" | "APPROVED" | "REJECTED";

export interface RoleRecord {
  id: string;
  code: string;
  label: string;
  description: string;
  baseRole: Role;
  isSystem: boolean;
  isActive: boolean;
  userCount: number;
  permissionCount: number;
}

export interface PermissionRecord {
  id: string;
  module: string;
  action: string;
  code: string;
  description: string;
  isActive: boolean;
  isSystem: boolean;
  grantedRoles: { id: string; code: string; label: string }[];
}

export interface PermissionTemplate {
  roleId: string;
  code: string;
  label: string;
  description: string;
  permissions: PermissionRecord[];
}

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  employeeId: string | null;
  departmentId: string | null;
  mustChangePassword: boolean;
}

export interface Department {
  id: string;
  code: string;
  name: string;
  headEmployeeId: string | null;
  isActive: boolean;
}

export interface Designation {
  id: string;
  title: string;
  departmentId: string | null;
  isActive: boolean;
}

export interface Employee {
  id: string;
  employeeCode: string;
  fullName: string;
  email: string;
  departmentId: string;
  designationId: string;
  lineManagerId: string | null;
  alternateReviewerId: string | null;
  employmentStatus: "ACTIVE" | "ON_LEAVE" | "SEPARATED";
  joinedOn: string | null;
  isActive: boolean;
  department?: Department;
  designation?: Designation;
}

export interface UserAccount {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  employeeId: string | null;
  employee: Employee | null;
  isActive: boolean;
  mustChangePassword: boolean;
  lockedUntil: string | null;
  lastLoginAt: string | null;
}

export interface Kra {
  id: string;
  code: string;
  name: string;
  description: string;
  departmentIds: string[];
  version: number;
  isActive: boolean;
}

export interface Kpi {
  id: string;
  code: string;
  kraId: string;
  name: string;
  description: string;
  measurementDefinition: string;
  unit: string;
  target: string;
  measurementType: "PERCENTAGE_HIGHER_BETTER" | "LOWER_BETTER" | "BINARY_MILESTONE";
  evidenceRequired: boolean;
  departmentIds: string[];
  designationIds: string[];
  version: number;
  isActive: boolean;
}

export interface Library {
  kras: Kra[];
  kpis: Kpi[];
}

export interface ScoringPolicy {
  id: string;
  version: number;
  isCurrent: boolean;
  formulaVersion: string;
  minTaskWeightage: number;
  maxTaskWeightage: number;
  marksAffectScore: boolean;
  maxMarksPerTask: number | null;
  requireKpiLink: boolean;
  otherTasksShare: number;
  exceptionCategories: string[];
  missingDataPolicy: "FLAG_ONLY" | "ZERO_WITH_REASON";
  departmentAggregation: "SIMPLE_AVERAGE";
  carryForwardPolicy: "RETAIN_WEIGHTAGE" | "REASSIGN_WEIGHTAGE";
  taskChangeNeedsHrApproval: boolean;
  employeeCanViewResults: boolean;
  lateSubmissionGraceDays: number;
  roundingDecimals: number;
  changeReason: string | null;
  createdAt: string;
}

export interface Cycle {
  id: string;
  name: string;
  type: CycleType;
  startDate: string;
  endDate: string;
  assignmentDeadline: string;
  weeklySubmissionDay: number;
  verificationDeadline: string;
  auditDeadline: string;
  finalisationDate: string;
  status: CycleStatus;
  policyId: string;
  resultsPublished: boolean;
}

export interface ComplianceIssue {
  code: string;
  severity: "ERROR" | "WARNING";
  message: string;
  taskId?: string;
}

export interface EmployeeCycle {
  id: string;
  cycleId: string;
  employeeId: string;
  departmentId: string;
  taskSetStatus: "DRAFT" | "ACTIVE";
  auditStatus: AuditStatus;
  evaluationStatus: EvaluationStatus;
  complianceIssues: ComplianceIssue[];
  hrComment: string | null;
  finalisedAt: string | null;
}

export interface Task {
  id: string;
  cycleId: string;
  employeeId: string;
  employeeCycleId: string;
  kraId: string | null;
  kpiId: string | null;
  kpiVersion: number | null;
  exceptionCategory: string | null;
  title: string;
  description: string;
  startDate: string;
  dueDate: string;
  marks: number;
  weightage: number;
  expectedOutcome: string;
  evidenceRequired: boolean;
  status: TaskStatus;
  origin: "ASSIGNED" | "OTHER";
  version: number;
  latestVerifiedPercent: number | null;
  baselinePercent: number;
  carriedFromTaskId: string | null;
  kpi?: Kpi | null;
  kra?: Kra | null;
}

export interface Evidence {
  id: string;
  progressUpdateId: string;
  type: "FILE" | "LINK";
  name: string;
  url: string | null;
  mimeType: string | null;
  sizeBytes: number | null;
}

export interface Verification {
  id: string;
  progressUpdateId: string;
  decision: "APPROVED" | "REVISED" | "SENT_BACK";
  reportedPercent: number | null;
  verifiedPercent: number | null;
  remarks: string | null;
  reason: string | null;
  verifiedById: string;
  verifiedAt: string;
}

export interface ProgressUpdate {
  id: string;
  taskId: string;
  employeeId: string;
  cycleId: string;
  weekStart: string;
  version: number;
  isCurrent: boolean;
  reportedPercent: number | null;
  remarks: string;
  decreaseExplanation: string | null;
  status: UpdateStatus;
  submittedAt: string | null;
  isLate: boolean;
  verifiedPercent: number | null;
  managerFeedback: string | null;
  evidence?: Evidence[];
  verifications?: Verification[];
}

export interface TaskSet {
  cycle: Cycle;
  policy: ScoringPolicy;
  employee: Employee;
  employeeCycle: EmployeeCycle | null;
  tasks: Task[];
  weightageTotal: number;
  otherWeightageTotal: number;
  assignedShareExpected: number;
  otherShareExpected: number;
  pendingChange: { id: string; reason: string; createdAt: string } | null;
  canManage: boolean;
}

export interface TaskSetRow {
  employee: Employee;
  employeeCycleId: string | null;
  taskSetStatus: "DRAFT" | "ACTIVE" | "NOT_STARTED";
  auditStatus: AuditStatus | null;
  evaluationStatus: EvaluationStatus | null;
  taskCount: number;
  weightageTotal: number;
}

export interface MyTask extends Task {
  thisWeek: ProgressUpdate | null;
  needsAttention: ProgressUpdate[];
  latestFeedback: string | null;
  canSubmitThisWeek: boolean;
}

export interface MyTasks {
  cycle: Cycle;
  employeeCycle: EmployeeCycle | null;
  currentWeek: {
    weekStart: string;
    weekEnd: string;
    open: boolean;
    late: boolean;
    deadline: string;
    reason?: string;
  };
  tasks: MyTask[];
}

export interface TaskDetail {
  task: Task & { employee: Employee; cycle: Cycle };
  versions: { id: string; version: number; reason: string | null; effectiveDate: string | null; createdAt: string }[];
  updates: ProgressUpdate[];
}

export interface QueueItem extends ProgressUpdate {
  task: Task;
  employee: Employee;
  evidence: Evidence[];
}

export interface TeamSummaryRow {
  employee: Employee;
  taskCount: number;
  completed: number;
  overdue: number;
  pendingVerification: number;
  missedWeeks: number;
  verifiedProgress: number;
}

export interface TaskScore {
  taskId: string;
  title: string;
  kraName: string | null;
  kpiName: string | null;
  kpiVersion: number | null;
  marks: number;
  weightage: number;
  achievement: number;
  baseline: number;
  scoredAchievement: number;
  weightedScore: number;
  zeroRuleReason?: string;
}

export interface ResultRow {
  id: string;
  cycleId: string;
  cycleName: string;
  cycleType: CycleType;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  designation: string;
  departmentId: string;
  departmentName: string;
  status: EvaluationStatus;
  overallScore: number | null;
  runNumber: number;
  formulaVersion: string;
  policyVersion: number;
  calculatedAt: string;
  reason: string | null;
  taskScores: TaskScore[];
}

export interface Decision {
  id: string;
  resultId: string;
  decisionType: string;
  note: string;
  decidedAt: string;
  decidedByName: string;
  employeeName?: string;
  departmentName?: string;
  cycleName?: string;
  overallScore?: number | null;
}

export interface ResultDetail {
  result: {
    id: string;
    status: EvaluationStatus;
    overallScore: number | null;
    taskScores: TaskScore[];
    runNumber: number;
    isCurrent: boolean;
    calculatedAt: string;
    reason: string | null;
    inputsHash: string;
  };
  cycle: Cycle;
  employee: Employee;
  method: { formulaVersion: string; policyVersion: number; description: string; departmentAggregation: string };
  history: { id: string; runNumber: number; status: EvaluationStatus; overallScore: number | null; isCurrent: boolean; calculatedAt: string; reason: string | null }[];
  decisions: Decision[];
}

export interface AuditQueueRow extends EmployeeCycle {
  employee: Employee;
  errorCount: number;
  warningCount: number;
  result: { id: string; overallScore: number | null; status: EvaluationStatus; runNumber: number } | null;
}

export interface AuditLogEntry {
  id: string;
  actorId: string | null;
  actorEmail: string | null;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string | null;
  oldValue: unknown;
  newValue: unknown;
  reason: string | null;
  ip: string | null;
  createdAt: string;
}

export interface AuditDetail {
  employeeCycle: EmployeeCycle;
  employee: Employee;
  cycle: Cycle;
  policy: ScoringPolicy;
  issues: ComplianceIssue[];
  tasks: (Task & { cutoffAchievement: number | null; updates: ProgressUpdate[] })[];
  auditRecords: { id: string; action: string; comment: string | null; createdAt: string }[];
  results: ResultDetail["history"];
  trail: AuditLogEntry[];
}

export interface ReportColumn {
  key: string;
  header: string;
  align?: "left" | "right" | "center";
  format?: "score" | "percent" | "number" | "date";
}

export interface ReportTable {
  name: string;
  title: string;
  context: string[];
  generatedAt: string;
  generatedBy: string;
  columns: ReportColumn[];
  rows: Record<string, string | number | null>[];
  chart?: { type: "bar" | "line"; labelKey: string; series: { key: string; label: string }[] };
}

export interface Notification {
  id: string;
  type: string;
  title: string;
  message: string;
  link: string | null;
  isRead: boolean;
  createdAt: string;
}

export interface ChangeRequest {
  id: string;
  type: "NEW_KRA" | "NEW_KPI" | "CHANGE_KRA" | "CHANGE_KPI";
  targetId: string | null;
  payload: Record<string, unknown>;
  justification: string;
  status: RequestStatus;
  reviewComment: string | null;
  createdAt: string;
}

export interface TaskChangeRequest {
  id: string;
  employeeCycleId: string;
  payload: Record<string, unknown>[];
  reason: string;
  effectiveDate: string;
  status: RequestStatus;
  reviewComment: string | null;
  createdAt: string;
  employeeCycle: EmployeeCycle & { employee: Employee; cycle: Cycle };
}

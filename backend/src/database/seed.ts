import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DataSource, type EntityManager } from 'typeorm';
import type { AuthUser } from '../common/auth.js';
import { addDays, today, weekStartOf, weeksBetween } from '../common/dates.js';
import {
  CarryForwardPolicy,
  CycleStatus,
  CycleType,
  DecisionType,
  DepartmentAggregation,
  EmploymentStatus,
  EvaluationStatus,
  MissingDataPolicy,
  Role,
  TaskSetStatus,
  TaskStatus,
  UpdateStatus,
  VerificationDecision,
} from '../common/enums.js';
import {
  Department,
  Designation,
  Employee,
  EmployeeCycle,
  EmployeeHistory,
  type EvaluationCycle,
  type Kpi,
  KpiResult,
  ProgressUpdate,
  ScoringPolicy,
  Task,
  TaskVersion,
  User,
  Verification,
} from '../entities/index.js';
import { AuthService } from '../modules/auth/auth.service.js';
import { ResultsService } from '../modules/calculation/results.service.js';
import { CyclesService } from '../modules/cycles/cycles.service.js';
import { HrAuditService } from '../modules/hr-audit/hr-audit.service.js';
import { LibraryService } from '../modules/library/library.service.js';
import { ProgressService } from '../modules/progress/progress.service.js';
import { TaskStateService } from '../modules/tasks/task-state.service.js';
import { TasksService } from '../modules/tasks/tasks.service.js';

const SYSTEM: AuthUser = {
  id: '00000000-0000-0000-0000-000000000000',
  email: 'seed@system',
  displayName: 'Seed',
  role: Role.HR_ADMIN,
  employeeId: null,
  departmentId: null,
  sessionId: 'seed',
  mustChangePassword: false,
};

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} in the environment (or .env) before seeding.`);
  return value;
}

/**
 * Baseline data every installation needs: the first scoring policy (the SRS
 * §11 recommended defaults, for HR to review) and the first Super Admin.
 * Safe to run repeatedly.
 */
async function seedBaseline(app: INestApplicationContext) {
  const ds = app.get(DataSource);
  const auth = app.get(AuthService);

  if (!(await ds.manager.count(ScoringPolicy))) {
    await ds.manager.insert(ScoringPolicy, {
      version: 1,
      isCurrent: true,
      formulaVersion: 'WA-1.0',
      minTaskWeightage: 5,
      maxTaskWeightage: 60,
      marksAffectScore: false,
      maxMarksPerTask: 100,
      requireKpiLink: true,
      exceptionCategories: [],
      missingDataPolicy: MissingDataPolicy.FLAG_ONLY,
      departmentAggregation: DepartmentAggregation.SIMPLE_AVERAGE,
      carryForwardPolicy: CarryForwardPolicy.REASSIGN_WEIGHTAGE,
      taskChangeNeedsHrApproval: true,
      employeeCanViewResults: true,
      lateSubmissionGraceDays: 2,
      roundingDecimals: 1,
      changeReason: 'Initial policy: SRS v1.1 Section 11 recommended defaults, pending HR approval.',
    });
    console.log('Created scoring policy v1 (SRS recommended defaults).');
  }

  const email = required('SEED_ADMIN_EMAIL').trim().toLowerCase();
  if (!(await ds.manager.findOne(User, { where: { email } }))) {
    const password = required('SEED_ADMIN_PASSWORD');
    await auth.assertPasswordPolicy(password);
    await ds.manager.insert(User, {
      email,
      displayName: 'Super Admin',
      role: Role.SUPER_ADMIN,
      passwordHash: await auth.hashPassword(password),
      // Outside development the first sign-in must replace the seeded password.
      mustChangePassword: process.env.NODE_ENV === 'production',
      passwordChangedAt: new Date(),
    });
    console.log(`Created Super Admin account ${email}.`);
  }
}

// ---------------------------------------------------------------------------
// Demo data (development only)
// ---------------------------------------------------------------------------

interface DemoPerson {
  code: string;
  name: string;
  login: string;
  dept: string;
  designation: string;
  role: Role;
  manager?: string;
  alternate?: string;
}

const PEOPLE: DemoPerson[] = [
  { code: 'EMP-001', name: 'Farhan Kabir', login: 'director', dept: 'MGMT', designation: 'Director, Corporate Services', role: Role.MANAGER },
  { code: 'EMP-010', name: 'Nusrat Jahan', login: 'hr.manager', dept: 'HR', designation: 'HR Manager', role: Role.MANAGER, manager: 'EMP-001', alternate: 'EMP-011' },
  { code: 'EMP-011', name: 'Tahmina Akter', login: 'hr.admin', dept: 'HR', designation: 'HR Officer', role: Role.HR_ADMIN, manager: 'EMP-010' },
  { code: 'EMP-012', name: 'Rafiq Hasan', login: 'rafiq', dept: 'HR', designation: 'HR Executive', role: Role.EMPLOYEE, manager: 'EMP-010' },
  { code: 'EMP-013', name: 'Sadia Islam', login: 'sadia', dept: 'HR', designation: 'HR Executive', role: Role.EMPLOYEE, manager: 'EMP-010' },
  { code: 'EMP-020', name: 'Imran Hossain', login: 'ict.manager', dept: 'ICT', designation: 'ICT Manager', role: Role.MANAGER, manager: 'EMP-001', alternate: 'EMP-011' },
  { code: 'EMP-021', name: 'Arif Chowdhury', login: 'arif', dept: 'ICT', designation: 'Network Engineer', role: Role.EMPLOYEE, manager: 'EMP-020' },
  { code: 'EMP-022', name: 'Mitu Rahman', login: 'mitu', dept: 'ICT', designation: 'Software Engineer', role: Role.EMPLOYEE, manager: 'EMP-020' },
  { code: 'EMP-023', name: 'Sabbir Ahmed', login: 'sabbir', dept: 'ICT', designation: 'Software Engineer', role: Role.EMPLOYEE, manager: 'EMP-020' },
  { code: 'EMP-024', name: 'Lamia Karim', login: 'lamia', dept: 'ICT', designation: 'IT Support Officer', role: Role.EMPLOYEE, manager: 'EMP-020' },
];

/** [KRA code, KRA name, department, KPIs: [code, name, target, evidence?]] */
const LIBRARY: [string, string, string | null, [string, string, string, boolean?][]][] = [
  ['KRA-ICT-01', 'Infrastructure Reliability', 'ICT', [
    ['KPI-ICT-NET', 'Network Monitoring Coverage', 'All critical links monitored with alerts actioned'],
    ['KPI-ICT-SRV', 'Server Maintenance Completion', 'Planned maintenance schedule completed'],
    ['KPI-ICT-BKP', 'Backup Verification', 'Weekly restore test evidence recorded', true],
  ]],
  ['KRA-ICT-02', 'IT Service Delivery', 'ICT', [
    ['KPI-ICT-SUP', 'IT Support Request Resolution', 'Support requests resolved within agreed time'],
    ['KPI-ICT-AST', 'IT Asset Register Accuracy', 'Asset register reconciled and up to date'],
  ]],
  ['KRA-ICT-03', 'Software Delivery', 'ICT', [
    ['KPI-ICT-DEV', 'Software Development Milestones', 'Planned release milestones delivered'],
    ['KPI-ICT-QA', 'Code Review and Testing Completion', 'All changes reviewed and tested before release'],
  ]],
  ['KRA-HR-01', 'Talent Acquisition', 'HR', [
    ['KPI-HR-REC', 'Recruitment Plan Completion', 'Approved vacancies filled per plan'],
  ]],
  ['KRA-HR-02', 'Learning and Development', 'HR', [
    ['KPI-HR-TRN', 'Training Calendar Delivery', 'Planned training sessions delivered'],
  ]],
  ['KRA-HR-03', 'HR Operations', 'HR', [
    ['KPI-HR-REC2', 'Employee Records Accuracy', 'Personnel files audited and corrected'],
    ['KPI-HR-POL', 'HR Policy Documentation', 'Scheduled policy documents reviewed and published'],
  ]],
  ['KRA-MGT-01', 'Team Leadership', null, [
    ['KPI-MGT-TEAM', 'Team Performance Management', 'Team tasks assigned, reviewed and verified on schedule'],
    ['KPI-MGT-PLAN', 'Departmental Plan Delivery', 'Approved departmental plan milestones delivered'],
  ]],
];

/** Finalised Q3 cycle: [employee code, [kpi code, title, weightage, verified %][]] */
const Q3: [string, [string, string, number, number][]][] = [
  // The SRS §5.1 worked example — must score 86.0.
  ['EMP-021', [
    ['KPI-ICT-NET', 'Network Monitoring', 30, 90],
    ['KPI-ICT-SRV', 'Server Maintenance', 25, 80],
    ['KPI-ICT-SUP', 'IT Support', 25, 100],
    ['KPI-ICT-DEV', 'Software Development', 20, 70],
  ]],
  ['EMP-022', [
    ['KPI-ICT-DEV', 'HR self-service portal — release 1', 40, 85],
    ['KPI-ICT-QA', 'Automated test coverage for payroll export', 35, 90],
    ['KPI-ICT-SUP', 'Second-line application support', 25, 100],
  ]],
  ['EMP-023', [
    ['KPI-ICT-DEV', 'Inventory module API integration', 50, 70],
    ['KPI-ICT-QA', 'Code review backlog clearance', 30, 80],
    ['KPI-ICT-AST', 'Software licence register clean-up', 20, 60],
  ]],
  ['EMP-024', [
    ['KPI-ICT-SUP', 'Helpdesk request resolution', 60, 95],
    ['KPI-ICT-AST', 'Laptop and peripheral asset audit', 40, 88],
  ]],
  ['EMP-012', [
    ['KPI-HR-REC', 'Q3 recruitment drive — production staff', 50, 75],
    ['KPI-HR-REC2', 'Personnel file audit — Unit 1', 50, 82],
  ]],
  ['EMP-020', [
    ['KPI-MGT-PLAN', 'ICT annual plan — Q3 milestones', 60, 90],
    ['KPI-MGT-TEAM', 'ICT team task reviews', 40, 85],
  ]],
  ['EMP-010', [
    ['KPI-MGT-PLAN', 'HR annual plan — Q3 milestones', 50, 80],
    ['KPI-MGT-TEAM', 'HR team task reviews', 50, 90],
  ]],
];

async function seedDemo(app: INestApplicationContext) {
  const ds = app.get(DataSource);
  const auth = app.get(AuthService);
  const cycles = app.get(CyclesService);
  const library = app.get(LibraryService);
  const tasks = app.get(TasksService);
  const progress = app.get(ProgressService);
  const hrAudit = app.get(HrAuditService);
  const results = app.get(ResultsService);
  const taskState = app.get(TaskStateService);

  if (await ds.manager.count(Department)) {
    console.log('Demo data already present — skipped. Use db:reset to start over.');
    return;
  }
  const passwordHash = await auth.hashPassword(required('SEED_DEMO_PASSWORD'));
  const domain = process.env.SEED_DEMO_DOMAIN ?? 'kpi.local';

  // ---- Organisation ------------------------------------------------------
  const dept: Record<string, Department> = {};
  for (const [code, name] of [['HR', 'Human Resources'], ['ICT', 'Information & Communication Technology'], ['MGMT', 'Corporate Management']]) {
    dept[code] = await ds.manager.save(ds.manager.create(Department, { code, name }));
  }
  const designation: Record<string, Designation> = {};
  for (const p of PEOPLE) {
    designation[p.designation] ??= await ds.manager.save(
      ds.manager.create(Designation, { title: p.designation, departmentId: dept[p.dept].id }),
    );
  }
  const emp: Record<string, Employee> = {};
  const user: Record<string, AuthUser> = {};
  for (const p of PEOPLE) {
    emp[p.code] = await ds.manager.save(
      ds.manager.create(Employee, {
        employeeCode: p.code,
        fullName: p.name,
        email: `${p.login}@${domain}`,
        departmentId: dept[p.dept].id,
        designationId: designation[p.designation].id,
        employmentStatus: EmploymentStatus.ACTIVE,
        joinedOn: '2022-01-01',
      }),
    );
  }
  for (const p of PEOPLE) {
    emp[p.code].lineManagerId = p.manager ? emp[p.manager].id : null;
    emp[p.code].alternateReviewerId = p.alternate ? emp[p.alternate].id : null;
    await ds.manager.save(emp[p.code]);
    await ds.manager.insert(EmployeeHistory, {
      employeeId: emp[p.code].id,
      departmentId: emp[p.code].departmentId,
      designationId: emp[p.code].designationId,
      lineManagerId: emp[p.code].lineManagerId,
      effectiveFrom: '2022-01-01',
    });
    const row = await ds.manager.save(
      ds.manager.create(User, {
        email: `${p.login}@${domain}`,
        displayName: p.name,
        role: p.role,
        employeeId: emp[p.code].id,
        passwordHash,
        passwordChangedAt: new Date(),
      }),
    );
    user[p.code] = {
      id: row.id, email: row.email, displayName: row.displayName, role: row.role,
      employeeId: emp[p.code].id, departmentId: emp[p.code].departmentId,
      sessionId: 'seed', mustChangePassword: false,
    };
  }
  await ds.manager.update(Department, dept.HR.id, { headEmployeeId: emp['EMP-010'].id });
  await ds.manager.update(Department, dept.ICT.id, { headEmployeeId: emp['EMP-020'].id });
  const ceo = await ds.manager.save(
    ds.manager.create(User, {
      email: `ceo@${domain}`, displayName: 'Managing Director', role: Role.MANAGEMENT,
      passwordHash, passwordChangedAt: new Date(),
    }),
  );
  const ceoUser: AuthUser = { ...SYSTEM, id: ceo.id, email: ceo.email, displayName: ceo.displayName, role: Role.MANAGEMENT };
  const hr = user['EMP-011'];

  // ---- KRA/KPI library ---------------------------------------------------
  const kpi: Record<string, Kpi> = {};
  for (const [kraCode, kraName, deptCode, kpis] of LIBRARY) {
    const departmentIds = deptCode ? [dept[deptCode].id] : [];
    const kra = await library.createKra(hr, { code: kraCode, name: kraName, description: `${kraName} — approved by HR for the pilot.`, departmentIds });
    for (const [code, name, target, evidenceRequired] of kpis) {
      kpi[code] = await library.createKpi(hr, {
        code, kraId: kra.id, name, target,
        description: `${name}.`,
        measurementDefinition: 'Cumulative percentage of the agreed scope completed, verified by the line manager.',
        unit: '%',
        evidenceRequired: evidenceRequired ?? false,
        departmentIds,
        designationIds: [],
      });
    }
  }

  // ---- Q3 2026: a completed, finalised and published cycle ---------------
  let q3 = await cycles.create(hr, {
    name: 'Q3 2026 (Jul–Sep)', type: CycleType.THREE_MONTH,
    startDate: '2026-07-01', endDate: '2026-09-30', assignmentDeadline: '2026-07-15',
    weeklySubmissionDay: 4, verificationDeadline: '2026-10-07',
    auditDeadline: '2026-10-14', finalisationDate: '2026-10-20',
  });
  q3 = await cycles.transition(hr, q3.id, CycleStatus.OPEN);
  const q3Weeks = weeksBetween(q3.startDate, q3.endDate);

  for (const [code, list] of Q3) {
    const e = emp[code];
    const manager = user[e.lineManagerId === emp['EMP-001'].id ? 'EMP-001' : PEOPLE.find((p) => p.code === code)!.manager!];
    await ds.transaction(async (m) => {
      const ec = await m.save(
        m.create(EmployeeCycle, {
          cycleId: q3.id, employeeId: e.id, departmentId: e.departmentId, designationId: e.designationId,
          taskSetStatus: TaskSetStatus.ACTIVE, activatedAt: new Date('2026-07-06T04:00:00Z'), activatedById: manager.id,
        }),
      );
      for (const [kpiCode, title, weightage, achieved] of list) {
        const task = await insertTask(m, q3, ec, e, kpi[kpiCode], manager, {
          title, weightage, startDate: '2026-07-06', dueDate: '2026-09-30',
        });
        await insertHistory(m, task, q3Weeks.slice(1), achieved, manager);
        await taskState.refresh(m, task.id);
      }
    });
  }
  // One employee had no assigned work this cycle (demonstrates Not Evaluated).
  const sadiaEc = await ds.manager.save(
    ds.manager.create(EmployeeCycle, {
      cycleId: q3.id, employeeId: emp['EMP-013'].id, departmentId: emp['EMP-013'].departmentId,
      designationId: emp['EMP-013'].designationId, taskSetStatus: TaskSetStatus.DRAFT,
    }),
  );

  await cycles.transition(hr, q3.id, CycleStatus.UNDER_EVALUATION);
  await hrAudit.refreshCompliance(q3.id);
  for (const ec of await ds.manager.find(EmployeeCycle, { where: { cycleId: q3.id, taskSetStatus: TaskSetStatus.ACTIVE } })) {
    await hrAudit.finalise(hr, ec.id, { comment: 'Audited: weightage, KPI linkage and verification records are compliant.' });
  }
  await hrAudit.mark(hr, sadiaEc.id, {
    status: EvaluationStatus.NOT_EVALUATED,
    reason: 'On approved long leave for most of the cycle; no tasks were assigned.',
  });
  await cycles.transition(hr, q3.id, CycleStatus.FINALISED);
  await cycles.publishResults(hr, q3.id);

  const lamia = await ds.manager.findOneOrFail(KpiResult, { where: { cycleId: q3.id, employeeId: emp['EMP-024'].id, isCurrent: true } });
  await results.addDecision(ceoUser, lamia.id, DecisionType.RECOGNITION, 'Consistently high service-desk performance; nominate for the quarterly recognition award.');

  // ---- Q4 2026: the open cycle the pilot is working in -------------------
  let q4 = await cycles.create(hr, {
    name: 'Q4 2026 (Oct–Dec)', type: CycleType.THREE_MONTH,
    startDate: '2026-10-01', endDate: '2026-12-31', assignmentDeadline: '2026-11-30',
    weeklySubmissionDay: 0, verificationDeadline: '2027-01-07',
    auditDeadline: '2027-01-14', finalisationDate: '2027-01-20',
  });
  q4 = await cycles.transition(hr, q4.id, CycleStatus.OPEN);
  const ictManager = user['EMP-020'];
  const thisWeek = weekStartOf(today());
  const pastWeeks = weeksBetween('2026-10-05', addDays(thisWeek, -1));

  const assign = async (code: string, list: [string, string, number, string, number][]) => {
    const set = await tasks.saveDraft(
      ictManager, q4.id, emp[code].id,
      list.map(([kpiCode, title, weightage, dueDate]) => ({
        kpiId: kpi[kpiCode].id, title, weightage, marks: 100,
        startDate: '2026-10-05', dueDate,
        description: `${title} for ${q4.name}.`,
        expectedOutcome: kpi[kpiCode].target,
      })),
    );
    await tasks.activate(ictManager, set.employeeCycle!.id);
    const created = await ds.manager.find(Task, { where: { employeeCycleId: set.employeeCycle!.id }, order: { createdAt: 'ASC' } });
    await ds.transaction(async (m) => {
      for (const [i, task] of created.entries()) {
        await insertHistory(m, task, pastWeeks, list[i][4], ictManager);
        await taskState.refresh(m, task.id);
      }
    });
    return created;
  };

  // Two Software Engineers with different KPI sets (AC-11).
  const arifTasks = await assign('EMP-021', [
    ['KPI-ICT-NET', 'Network Monitoring', 30, '2026-12-31', 45],
    ['KPI-ICT-SRV', 'Server Maintenance', 25, '2026-12-31', 40],
    ['KPI-ICT-SUP', 'IT Support', 25, '2026-12-31', 50],
    // Continues past the cycle end: a cross-cycle task (§5.4).
    ['KPI-ICT-DEV', 'Network automation scripts', 20, '2027-02-15', 25],
  ]);
  await assign('EMP-022', [
    ['KPI-ICT-DEV', 'HR self-service portal — release 2', 50, '2026-12-20', 40],
    ['KPI-ICT-QA', 'Regression test suite for portal', 30, '2026-12-31', 35],
    ['KPI-ICT-SUP', 'Second-line application support', 20, '2026-12-31', 50],
  ]);
  await assign('EMP-024', [
    ['KPI-ICT-SUP', 'Helpdesk request resolution', 60, '2026-12-31', 48],
    ['KPI-ICT-AST', 'Year-end IT asset reconciliation', 40, '2026-12-31', 30],
  ]);
  // A draft set that does not yet total 100% (AC-2).
  await tasks.saveDraft(ictManager, q4.id, emp['EMP-023'].id, [
    { kpiId: kpi['KPI-ICT-DEV'].id, title: 'Inventory module — reporting screens', weightage: 50, marks: 100, startDate: '2026-10-05', dueDate: '2026-12-31' },
    { kpiId: kpi['KPI-ICT-AST'].id, title: 'Software licence renewal tracker', weightage: 30, marks: 100, startDate: '2026-10-05', dueDate: '2026-12-31' },
  ]);

  // This week's update, submitted and waiting in the manager's queue.
  const arif = user['EMP-021'];
  for (const [task, percent] of [[arifTasks[0], 55], [arifTasks[2], 60]] as const) {
    const draft = await progress.saveDraft(arif, task.id, thisWeek, {
      reportedPercent: percent,
      remarks: 'Progress for this week as per the task plan.',
    });
    await progress.submit(arif, draft.id);
  }

  console.log(`Demo data created. Accounts use the SEED_DEMO_PASSWORD value: ${[...PEOPLE.map((p) => p.login), 'ceo'].map((l) => `${l}@${domain}`).join(', ')}`);
}

async function insertTask(
  m: EntityManager,
  cycle: EvaluationCycle,
  ec: EmployeeCycle,
  employee: Employee,
  kpi: Kpi,
  assigner: AuthUser,
  data: { title: string; weightage: number; startDate: string; dueDate: string },
): Promise<Task> {
  const task = await m.save(
    m.create(Task, {
      ...data,
      cycleId: cycle.id, employeeId: employee.id, employeeCycleId: ec.id,
      departmentId: employee.departmentId, kraId: kpi.kraId, kpiId: kpi.id, kpiVersion: kpi.version,
      description: `${data.title} for ${cycle.name}.`, expectedOutcome: kpi.target,
      marks: 100, evidenceRequired: false, status: TaskStatus.ASSIGNED, version: 1,
      assignedById: assigner.id, createdBy: assigner.id,
    }),
  );
  await m.insert(TaskVersion, {
    taskId: task.id, version: 1, snapshot: { ...task }, reason: 'Initial assignment',
    effectiveDate: data.startDate, createdBy: assigner.id,
  });
  return task;
}

/** Weekly cumulative updates rising evenly to `finalPercent`, all approved. */
async function insertHistory(
  m: EntityManager,
  task: Task,
  weeks: string[],
  finalPercent: number,
  verifier: AuthUser,
) {
  for (const [i, weekStart] of weeks.entries()) {
    const percent = Math.round((finalPercent * (i + 1)) / weeks.length);
    const submittedAt = new Date(`${addDays(weekStart, 3)}T09:00:00Z`);
    const update = await m.save(
      m.create(ProgressUpdate, {
        taskId: task.id, employeeId: task.employeeId, cycleId: task.cycleId, weekStart,
        version: 1, isCurrent: true, reportedPercent: percent,
        remarks: `Cumulative progress ${percent}% as of the week of ${weekStart}.`,
        status: UpdateStatus.APPROVED, submittedAt, verifiedPercent: percent,
        managerFeedback: i === weeks.length - 1 ? 'Verified against the task plan.' : null,
      }),
    );
    await m.insert(Verification, {
      progressUpdateId: update.id, taskId: task.id, decision: VerificationDecision.APPROVED,
      reportedPercent: percent, verifiedPercent: percent, verifiedById: verifier.id,
      verifiedAt: new Date(submittedAt.getTime() + 86_400_000), createdBy: verifier.id,
    });
  }
}

export async function runSeed(kind: 'baseline' | 'demo') {
  const { AppModule } = await import('../app.module.js');
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  try {
    await seedBaseline(app);
    if (kind === 'demo') await seedDemo(app);
  } finally {
    await app.close();
  }
}

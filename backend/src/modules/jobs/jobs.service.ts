import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, LessThan, Repository } from 'typeorm';
import { AccessService } from '../../common/access.service.js';
import {
  addDays,
  dayOfWeek,
  diffDays,
  submissionDeadline,
  today,
  weekStartOf,
} from '../../common/dates.js';
import { CycleStatus, NotificationType, Role } from '../../common/enums.js';
import { env } from '../../config/env.js';
import { JobRun } from '../../entities/index.js';
import { AuthService } from '../auth/auth.service.js';
import { CyclesService } from '../cycles/cycles.service.js';
import { HrAuditService } from '../hr-audit/hr-audit.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { ProgressService } from '../progress/progress.service.js';
import { TaskStateService } from '../tasks/task-state.service.js';

const tz = { timeZone: env.timezone };

/**
 * Background jobs run by the System actor (SRS §2.3, §12.1).
 *
 * Every job is idempotent — re-running it produces no duplicates — and takes
 * a PostgreSQL advisory lock, so it runs once even if several API instances
 * are deployed. Each execution is recorded in `job_runs` for ICT (NFR-16).
 */
@Injectable()
export class JobsService {
  private readonly logger = new Logger(JobsService.name);

  readonly jobs: Record<string, () => Promise<string>> = {
    'weekly-reminders': () => this.weeklyReminders(),
    'mark-missed-updates': async () =>
      `${await this.progress.markMissedWeeks()} task-week(s) flagged as missed`,
    'mark-overdue-tasks': async () =>
      `${await this.taskState.markOverdue(this.dataSource.manager)} task(s) checked for overdue`,
    'deadline-reminders': () => this.deadlineReminders(),
    'compliance-refresh': async () =>
      `${await this.hrAudit.refreshAllUnderEvaluation()} evaluation(s) flagged`,
    housekeeping: () => this.housekeeping(),
  };

  constructor(
    @InjectRepository(JobRun) private readonly runs: Repository<JobRun>,
    private readonly dataSource: DataSource,
    private readonly cycles: CyclesService,
    private readonly progress: ProgressService,
    private readonly taskState: TaskStateService,
    private readonly hrAudit: HrAuditService,
    private readonly notifications: NotificationsService,
    private readonly access: AccessService,
    private readonly auth: AuthService,
  ) {}

  @Cron('0 15 0 * * *', tz) overdue() { return this.scheduled('mark-overdue-tasks'); }
  @Cron('0 30 0 * * *', tz) missed() { return this.scheduled('mark-missed-updates'); }
  @Cron('0 45 0 * * *', tz) compliance() { return this.scheduled('compliance-refresh'); }
  @Cron('0 0 9 * * *', tz) reminders() { return this.scheduled('weekly-reminders'); }
  @Cron('0 5 9 * * *', tz) deadlines() { return this.scheduled('deadline-reminders'); }
  @Cron('0 0 3 * * *', tz) cleanup() { return this.scheduled('housekeeping'); }

  private async scheduled(name: string) {
    if (!env.jobsEnabled) return;
    await this.run(name);
  }

  /** Runs one job under an advisory lock and records the outcome. */
  async run(name: string): Promise<JobRun | null> {
    const job = this.jobs[name];
    if (!job) throw new Error(`Unknown job ${name}`);
    const runner = this.dataSource.createQueryRunner();
    await runner.connect();
    try {
      const [{ locked }] = (await runner.query(
        'SELECT pg_try_advisory_lock(hashtext($1)) AS locked',
        [`kpi-job:${name}`],
      )) as { locked: boolean }[];
      if (!locked) {
        this.logger.log(`Job ${name} is already running on another instance; skipped`);
        return null;
      }
      const run = await this.runs.save(this.runs.create({ name, status: 'RUNNING' }));
      try {
        run.details = await job();
        run.status = 'SUCCESS';
        this.logger.log(`Job ${name} succeeded: ${run.details}`);
      } catch (err) {
        run.status = 'FAILED';
        run.details = (err as Error).stack ?? String(err);
        this.logger.error(`Job ${name} failed`, run.details);
      }
      run.finishedAt = new Date();
      await this.runs.save(run);
      await runner.query('SELECT pg_advisory_unlock(hashtext($1))', [`kpi-job:${name}`]);
      return run;
    } finally {
      await runner.release();
    }
  }

  /** Latest run of every job, for the Super Admin health screen. */
  async status() {
    const out = [];
    for (const name of Object.keys(this.jobs)) {
      out.push({
        name,
        lastRun: await this.runs.findOne({ where: { name }, order: { id: 'DESC' } }),
        lastSuccess: await this.runs.findOne({
          where: { name, status: 'SUCCESS' },
          order: { id: 'DESC' },
          select: ['id', 'finishedAt'],
        }),
      });
    }
    return out;
  }

  /**
   * Weekly update reminders (FR-5.8, §7.3): the day before and on the
   * submission day to employees with updates outstanding.
   */
  private async weeklyReminders(): Promise<string> {
    const now = today();
    const week = weekStartOf(now);
    let reminded = 0;
    for (const cycle of await this.cycles.openCycles()) {
      const deadline = submissionDeadline(week, cycle.weeklySubmissionDay);
      const daysLeft = diffDays(now, deadline);
      if (daysLeft !== 0 && daysLeft !== 1) continue;
      const owed = await this.progress.outstanding(cycle.id, week);
      for (const [employeeId, tasks] of owed) {
        await this.notifications.notify({
          userIds: await this.notifications.userIdsForEmployees([employeeId]),
          type: NotificationType.UPDATE_DUE,
          title: daysLeft === 0 ? 'Weekly progress update due today' : 'Weekly progress update due tomorrow',
          message: `You have ${tasks.length} task(s) awaiting this week's cumulative progress update (${cycle.name}).`,
          link: '/my/tasks',
          dedupKey: `due:${cycle.id}:${week}:${daysLeft}`,
        });
        reminded++;
      }
    }
    return `${reminded} employee reminder(s) sent`;
  }

  /** Cycle deadline reminders to Managers and HR, 3 days and 1 day before. */
  private async deadlineReminders(): Promise<string> {
    const now = today();
    let sent = 0;
    const hr = await this.notifications.userIdsByRole(Role.HR_ADMIN);
    const managers = await this.notifications.userIdsByRole(Role.MANAGER);
    for (const cycle of await this.cycles.activeCycles()) {
      const checkpoints: [string, string, string[], CycleStatus[], string][] = [
        ['Task assignment deadline', cycle.assignmentDeadline, managers, [CycleStatus.OPEN], '/manager/assign'],
        ['Manager verification deadline', cycle.verificationDeadline, [...managers, ...hr], [CycleStatus.OPEN, CycleStatus.UNDER_EVALUATION], '/manager/verification'],
        ['HR audit deadline', cycle.auditDeadline, hr, [CycleStatus.UNDER_EVALUATION], '/hr/audit'],
        ['Finalisation date', cycle.finalisationDate, hr, [CycleStatus.UNDER_EVALUATION], '/hr/audit'],
        ['Cycle end date', cycle.endDate, hr, [CycleStatus.OPEN], '/hr/cycles'],
      ];
      for (const [label, date, userIds, statuses, link] of checkpoints) {
        const daysLeft = diffDays(now, date);
        if (![0, 1, 3].includes(daysLeft) || !statuses.includes(cycle.status)) continue;
        await this.notifications.notify({
          userIds,
          type: NotificationType.CYCLE_DEADLINE,
          title: `${label}: ${daysLeft === 0 ? 'today' : `in ${daysLeft} day(s)`}`,
          message: `${cycle.name} — ${label.toLowerCase()} is ${date}.`,
          link,
          dedupKey: `deadline:${cycle.id}:${label}:${date}:${daysLeft}`,
        });
        sent++;
      }
      // HR audit queue reminder each Monday while under evaluation (§7.3).
      if (cycle.status === CycleStatus.UNDER_EVALUATION && dayOfWeek(now) === 1) {
        const pending = await this.hrAudit.pendingCount(cycle.id);
        if (pending) {
          await this.notifications.notify({
            userIds: hr,
            type: NotificationType.AUDIT_QUEUE,
            title: `${pending} evaluation(s) awaiting HR audit`,
            message: `${cycle.name}: audit deadline ${cycle.auditDeadline}.`,
            link: '/hr/audit',
            dedupKey: `audit-queue:${cycle.id}:${now}`,
          });
          sent++;
        }
      }
    }
    return `${sent} deadline reminder(s) sent`;
  }

  private async housekeeping(): Promise<string> {
    const purged = await this.auth.purgeExpired();
    const old = await this.runs.delete({ startedAt: LessThan(new Date(Date.now() - 90 * 86_400_000)) });
    // Warm the employee cache after the nightly maintenance window.
    await this.access.allEmployees();
    return `${purged} expired session/reset token(s) and ${old.affected ?? 0} old job record(s) removed (${addDays(today(), 0)})`;
  }
}

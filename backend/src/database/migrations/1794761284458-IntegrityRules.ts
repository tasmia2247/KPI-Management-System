import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Database-level integrity rules that hold no matter what the application
 * (or anyone with SQL access) does:
 *
 *  - Append-only records (NFR-11, FR-10.4): the audit trail, verification
 *    decisions, HR audit actions, cycle snapshots and library/task version
 *    history reject UPDATE, DELETE and TRUNCATE — including for admins.
 *  - Range checks (SRS §6.1): percentages 0–100, weightage 0–100, valid dates.
 */
const APPEND_ONLY = [
  'audit_logs',
  'verifications',
  'audit_records',
  'cycle_snapshots',
  'library_versions',
  'task_versions',
];

const CHECKS: [table: string, name: string, expression: string][] = [
  ['progress_updates', 'chk_progress_reported_percent', 'reported_percent IS NULL OR reported_percent BETWEEN 0 AND 100'],
  ['progress_updates', 'chk_progress_verified_percent', 'verified_percent IS NULL OR verified_percent BETWEEN 0 AND 100'],
  ['verifications', 'chk_verification_percent', 'verified_percent IS NULL OR verified_percent BETWEEN 0 AND 100'],
  ['tasks', 'chk_task_weightage', 'weightage > 0 AND weightage <= 100'],
  ['tasks', 'chk_task_marks', 'marks > 0'],
  ['tasks', 'chk_task_baseline', 'baseline_percent BETWEEN 0 AND 100'],
  ['tasks', 'chk_task_verified', 'latest_verified_percent IS NULL OR latest_verified_percent BETWEEN 0 AND 100'],
  ['tasks', 'chk_task_dates', 'start_date <= due_date'],
  ['evaluation_cycles', 'chk_cycle_dates', 'start_date < end_date'],
  ['evaluation_cycles', 'chk_cycle_submission_day', 'weekly_submission_day BETWEEN 0 AND 6'],
  ['kpi_results', 'chk_result_score', 'overall_score IS NULL OR overall_score BETWEEN 0 AND 100'],
  ['kpi_results', 'chk_result_score_status', "(status = 'FINALISED') = (overall_score IS NOT NULL)"],
  ['cycle_snapshots', 'chk_snapshot_achievement', 'cutoff_achievement BETWEEN 0 AND 100'],
  ['scoring_policies', 'chk_policy_weightage', 'min_task_weightage > 0 AND min_task_weightage <= max_task_weightage AND max_task_weightage <= 100'],
];

export class IntegrityRules1794761284458 implements MigrationInterface {
  name = 'IntegrityRules1794761284458';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE FUNCTION reject_modification() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION '% is append-only: % is not permitted', TG_TABLE_NAME, TG_OP
          USING ERRCODE = 'insufficient_privilege';
      END;
      $$ LANGUAGE plpgsql
    `);
    for (const table of APPEND_ONLY) {
      await queryRunner.query(
        `CREATE TRIGGER ${table}_append_only BEFORE UPDATE OR DELETE ON ${table} FOR EACH ROW EXECUTE FUNCTION reject_modification()`,
      );
      await queryRunner.query(
        `CREATE TRIGGER ${table}_no_truncate BEFORE TRUNCATE ON ${table} FOR EACH STATEMENT EXECUTE FUNCTION reject_modification()`,
      );
    }
    for (const [table, name, expression] of CHECKS) {
      await queryRunner.query(`ALTER TABLE ${table} ADD CONSTRAINT ${name} CHECK (${expression})`);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const [table, name] of CHECKS) {
      await queryRunner.query(`ALTER TABLE ${table} DROP CONSTRAINT ${name}`);
    }
    for (const table of APPEND_ONLY) {
      await queryRunner.query(`DROP TRIGGER ${table}_no_truncate ON ${table}`);
      await queryRunner.query(`DROP TRIGGER ${table}_append_only ON ${table}`);
    }
    await queryRunner.query('DROP FUNCTION reject_modification()');
  }
}

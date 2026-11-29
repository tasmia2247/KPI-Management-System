import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * "Other tasks" feature: an employee can add their own tasks under a
 * HR-reserved share of the 100% weightage pool, on top of what their manager
 * assigned. Adds the `origin` discriminator to tasks (ASSIGNED | OTHER) and
 * the `other_tasks_share` knob to the scoring policy.
 */
export class OtherTasks1795100000000 implements MigrationInterface {
  name = 'OtherTasks1795100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "tasks" ADD "origin" character varying(20) NOT NULL DEFAULT 'ASSIGNED'`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_tasks_origin" ON "tasks" ("origin")`,
    );
    await queryRunner.query(
      `ALTER TABLE "scoring_policies" ADD "other_tasks_share" numeric(5,2) NOT NULL DEFAULT 0`,
    );
    await queryRunner.query(
      `ALTER TABLE "scoring_policies" ADD CONSTRAINT "chk_policy_other_share" CHECK (other_tasks_share >= 0 AND other_tasks_share < 100)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "scoring_policies" DROP CONSTRAINT "chk_policy_other_share"`,
    );
    await queryRunner.query(
      `ALTER TABLE "scoring_policies" DROP COLUMN "other_tasks_share"`,
    );
    await queryRunner.query(`DROP INDEX "IDX_tasks_origin"`);
    await queryRunner.query(`ALTER TABLE "tasks" DROP COLUMN "origin"`);
  }
}

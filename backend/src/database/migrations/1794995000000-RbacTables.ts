import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds the dynamic RBAC storage behind the Users & Roles admin screens:
 *   - rbac_roles          display roles (5 built-in system rows + any custom)
 *   - rbac_permissions    the system's permission catalog
 *   - rbac_role_permissions  which role is granted which permission
 *
 * Seed data (the 5 system roles, the 23 catalog permissions and the initial
 * grants) is populated by RbacSeedService on application startup, not here, so
 * the migration stays schema-only.
 */
export class RbacTables1794995000000 implements MigrationInterface {
  name = 'RbacTables1794995000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE "rbac_roles" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "created_by" uuid,
      "updated_by" uuid,
      "code" character varying(40) NOT NULL,
      "label" character varying(80) NOT NULL,
      "description" text NOT NULL DEFAULT '',
      "base_role" character varying(20) NOT NULL,
      "is_system" boolean NOT NULL DEFAULT false,
      "is_active" boolean NOT NULL DEFAULT true,
      CONSTRAINT "PK_rbac_roles" PRIMARY KEY ("id")
    )`);
    await queryRunner.query(`CREATE UNIQUE INDEX "IDX_rbac_roles_code" ON "rbac_roles" ("code")`);

    await queryRunner.query(`CREATE TABLE "rbac_permissions" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "created_by" uuid,
      "updated_by" uuid,
      "module" character varying(40) NOT NULL,
      "action" character varying(80) NOT NULL,
      "code" character varying(80) NOT NULL,
      "description" text NOT NULL DEFAULT '',
      "is_active" boolean NOT NULL DEFAULT true,
      "is_system" boolean NOT NULL DEFAULT false,
      CONSTRAINT "PK_rbac_permissions" PRIMARY KEY ("id")
    )`);
    await queryRunner.query(`CREATE UNIQUE INDEX "IDX_rbac_permissions_code" ON "rbac_permissions" ("code")`);

    await queryRunner.query(`CREATE TABLE "rbac_role_permissions" (
      "role_id" uuid NOT NULL,
      "permission_id" uuid NOT NULL,
      CONSTRAINT "PK_rbac_role_permissions" PRIMARY KEY ("role_id", "permission_id"),
      CONSTRAINT "FK_rbac_rp_role" FOREIGN KEY ("role_id") REFERENCES "rbac_roles"("id") ON DELETE CASCADE,
      CONSTRAINT "FK_rbac_rp_perm" FOREIGN KEY ("permission_id") REFERENCES "rbac_permissions"("id") ON DELETE CASCADE
    )`);
    await queryRunner.query(`CREATE INDEX "IDX_rbac_rp_role" ON "rbac_role_permissions" ("role_id")`);
    await queryRunner.query(`CREATE INDEX "IDX_rbac_rp_perm" ON "rbac_role_permissions" ("permission_id")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "rbac_role_permissions"`);
    await queryRunner.query(`DROP TABLE "rbac_permissions"`);
    await queryRunner.query(`DROP TABLE "rbac_roles"`);
  }
}

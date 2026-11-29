import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  type Relation,
} from 'typeorm';
import { Role } from '../common/enums.js';
import { BaseEntity } from './base.js';

/**
 * A role in the Users & Roles admin screen. The 5 built-in roles (SUPER_ADMIN,
 * HR_ADMIN, MANAGER, EMPLOYEE, MANAGEMENT) are seeded as system rows; Super
 * Admin may add further custom roles, which inherit runtime behaviour from a
 * chosen `baseRole`.
 */
@Entity('rbac_roles')
export class RoleRecord extends BaseEntity {
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 40 })
  code: string;

  @Column({ type: 'varchar', length: 80 })
  label: string;

  @Column({ type: 'text', default: '' })
  description: string;

  /** The built-in enum role whose @Roles-decorator checks still apply. */
  @Column({ type: 'varchar', length: 20 })
  baseRole: Role;

  /** True for the 5 seeded roles — label/description editable, but not removable. */
  @Column({ type: 'boolean', default: false })
  isSystem: boolean;

  @Column({ type: 'boolean', default: true })
  isActive: boolean;
}

/**
 * A fine-grained permission in the system, derived initially from the @Roles
 * decorators on each controller. Super Admin can toggle `isActive` to disable
 * the capability for everyone, or edit the label/description.
 */
@Entity('rbac_permissions')
export class PermissionRecord extends BaseEntity {
  @Column({ type: 'varchar', length: 40 })
  module: string;

  @Column({ type: 'varchar', length: 80 })
  action: string;

  @Index({ unique: true })
  @Column({ type: 'varchar', length: 80 })
  code: string;

  @Column({ type: 'text', default: '' })
  description: string;

  @Column({ type: 'boolean', default: true })
  isActive: boolean;

  @Column({ type: 'boolean', default: false })
  isSystem: boolean;
}

/**
 * Join table recording which permission is granted to which role. Super Admin
 * changes these grants through the Permissions / Roles tabs.
 */
@Entity('rbac_role_permissions')
export class RolePermissionGrant {
  @PrimaryColumn({ type: 'uuid' })
  roleId: string;

  @PrimaryColumn({ type: 'uuid' })
  permissionId: string;

  @ManyToOne(() => RoleRecord, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'role_id' })
  role: Relation<RoleRecord>;

  @ManyToOne(() => PermissionRecord, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'permission_id' })
  permission: Relation<PermissionRecord>;
}

import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import type { AuthUser } from '../../common/auth.js';
import { Role } from '../../common/enums.js';
import {
  PermissionRecord,
  RolePermissionGrant,
  RoleRecord,
  User,
} from '../../entities/index.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { SEED_PERMISSIONS, SEED_ROLES } from './rbac-catalog.js';

export interface RoleView {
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

export interface PermissionView {
  id: string;
  module: string;
  action: string;
  code: string;
  description: string;
  isActive: boolean;
  isSystem: boolean;
  grantedRoles: { id: string; code: string; label: string }[];
}

/**
 * Dynamic RBAC backing the Users & Roles admin screens. The 5 built-in roles
 * and the seed permissions are created on first boot; after that Super Admin
 * manages everything through the API.
 */
@Injectable()
export class RbacService implements OnApplicationBootstrap {
  private readonly logger = new Logger(RbacService.name);

  constructor(
    @InjectRepository(RoleRecord) private readonly roles: Repository<RoleRecord>,
    @InjectRepository(PermissionRecord) private readonly perms: Repository<PermissionRecord>,
    @InjectRepository(RolePermissionGrant) private readonly grants: Repository<RolePermissionGrant>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly audit: AuditLogService,
    private readonly dataSource: DataSource,
  ) {}

  async onApplicationBootstrap() {
    await this.seedIfMissing();
  }

  // ---- Seed ---------------------------------------------------------------

  private async seedIfMissing() {
    const roleByBase = new Map<Role, RoleRecord>();
    for (const seed of SEED_ROLES) {
      let row = await this.roles.findOne({ where: { code: seed.code } });
      if (!row) {
        row = await this.roles.save(this.roles.create({
          code: seed.code,
          label: seed.label,
          description: seed.description,
          baseRole: seed.baseRole,
          isSystem: true,
          isActive: true,
        }));
        this.logger.log(`Seeded role ${seed.code}`);
      }
      roleByBase.set(seed.baseRole, row);
    }

    const permByCode = new Map<string, PermissionRecord>();
    for (const seed of SEED_PERMISSIONS) {
      let row = await this.perms.findOne({ where: { code: seed.code } });
      if (!row) {
        row = await this.perms.save(this.perms.create({
          module: seed.module,
          action: seed.action,
          code: seed.code,
          description: seed.description,
          isActive: true,
          isSystem: true,
        }));
        this.logger.log(`Seeded permission ${seed.code}`);
      }
      permByCode.set(seed.code, row);
    }

    for (const seed of SEED_PERMISSIONS) {
      const perm = permByCode.get(seed.code)!;
      for (const base of seed.grantedTo) {
        const role = roleByBase.get(base);
        if (!role) continue;
        const exists = await this.grants.findOne({
          where: { roleId: role.id, permissionId: perm.id },
        });
        if (!exists) {
          await this.grants.insert({ roleId: role.id, permissionId: perm.id });
        }
      }
    }
  }

  // ---- Roles --------------------------------------------------------------

  async listRoles(): Promise<RoleView[]> {
    const roles = await this.roles.find({ order: { isSystem: 'DESC', label: 'ASC' } });
    const grants = await this.grants.find();
    const grantCount = new Map<string, number>();
    for (const g of grants) grantCount.set(g.roleId, (grantCount.get(g.roleId) ?? 0) + 1);
    const users = await this.users
      .createQueryBuilder('u')
      .select('u.role', 'role')
      .addSelect('COUNT(*)::int', 'count')
      .groupBy('u.role')
      .getRawMany<{ role: Role; count: number }>();
    const userCountByBase = new Map(users.map((u) => [u.role, u.count]));
    return roles.map((r) => ({
      id: r.id, code: r.code, label: r.label, description: r.description,
      baseRole: r.baseRole, isSystem: r.isSystem, isActive: r.isActive,
      // Users still carry the enum base role; non-system roles report 0 until
      // they are assigned to accounts in a follow-up iteration.
      userCount: r.isSystem ? (userCountByBase.get(r.baseRole) ?? 0) : 0,
      permissionCount: grantCount.get(r.id) ?? 0,
    }));
  }

  async createRole(
    actor: AuthUser,
    dto: { code: string; label: string; description?: string; baseRole: Role },
  ): Promise<RoleView> {
    const code = dto.code.trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9_]{1,39}$/.test(code)) {
      throw new BadRequestException('Role code must be UPPER_SNAKE, 2-40 characters.');
    }
    if (await this.roles.findOne({ where: { code } })) {
      throw new ConflictException(`A role with code ${code} already exists.`);
    }
    const row = await this.roles.save(this.roles.create({
      code,
      label: dto.label.trim(),
      description: (dto.description ?? '').trim(),
      baseRole: dto.baseRole,
      isSystem: false,
      isActive: true,
      createdBy: actor.id,
      updatedBy: actor.id,
    }));
    await this.audit.log({
      actor, action: 'RBAC_ROLE_CREATED', entityType: 'RoleRecord', entityId: row.id,
      newValue: { code, label: dto.label, baseRole: dto.baseRole },
    });
    return (await this.listRoles()).find((r) => r.id === row.id)!;
  }

  async updateRole(
    actor: AuthUser,
    id: string,
    dto: { label?: string; description?: string; isActive?: boolean; baseRole?: Role },
  ): Promise<RoleView> {
    const row = await this.roles.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Role not found');
    const patch: Partial<RoleRecord> = {};
    if (dto.label !== undefined) patch.label = dto.label.trim();
    if (dto.description !== undefined) patch.description = dto.description.trim();
    if (dto.isActive !== undefined) {
      if (row.isSystem && dto.isActive === false) {
        throw new BadRequestException('System roles cannot be deactivated.');
      }
      patch.isActive = dto.isActive;
    }
    if (dto.baseRole !== undefined) {
      if (row.isSystem && dto.baseRole !== row.baseRole) {
        throw new BadRequestException('A system role\'s base role cannot be changed.');
      }
      patch.baseRole = dto.baseRole;
    }
    await this.roles.update(id, { ...patch, updatedBy: actor.id });
    await this.audit.log({
      actor, action: 'RBAC_ROLE_UPDATED', entityType: 'RoleRecord', entityId: id,
      oldValue: row, newValue: patch,
    });
    return (await this.listRoles()).find((r) => r.id === id)!;
  }

  async deleteRole(actor: AuthUser, id: string): Promise<{ id: string }> {
    const row = await this.roles.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Role not found');
    if (row.isSystem) throw new BadRequestException('System roles cannot be deleted.');
    await this.roles.delete(id);
    await this.audit.log({
      actor, action: 'RBAC_ROLE_DELETED', entityType: 'RoleRecord', entityId: id,
      oldValue: row,
    });
    return { id };
  }

  // ---- Permissions --------------------------------------------------------

  async listPermissions(): Promise<PermissionView[]> {
    const perms = await this.perms.find({ order: { module: 'ASC', code: 'ASC' } });
    const roles = await this.roles.find();
    const roleById = new Map(roles.map((r) => [r.id, r]));
    const grants = await this.grants.find();
    const grantsByPerm = new Map<string, string[]>();
    for (const g of grants) {
      const arr = grantsByPerm.get(g.permissionId) ?? [];
      arr.push(g.roleId);
      grantsByPerm.set(g.permissionId, arr);
    }
    return perms.map((p) => ({
      id: p.id, module: p.module, action: p.action, code: p.code,
      description: p.description, isActive: p.isActive, isSystem: p.isSystem,
      grantedRoles: (grantsByPerm.get(p.id) ?? [])
        .map((rid) => roleById.get(rid))
        .filter((r): r is RoleRecord => !!r)
        .map((r) => ({ id: r.id, code: r.code, label: r.label })),
    }));
  }

  async createPermission(
    actor: AuthUser,
    dto: { module: string; action: string; code: string; description?: string },
  ): Promise<PermissionView> {
    const code = dto.code.trim().toLowerCase();
    if (!/^[a-z][a-z0-9.-]{1,79}$/.test(code)) {
      throw new BadRequestException('Permission code must be lowercase kebab-case with dots, 2-80 characters.');
    }
    if (await this.perms.findOne({ where: { code } })) {
      throw new ConflictException(`A permission with code ${code} already exists.`);
    }
    const row = await this.perms.save(this.perms.create({
      module: dto.module.trim(),
      action: dto.action.trim(),
      code,
      description: (dto.description ?? '').trim(),
      isActive: true,
      isSystem: false,
      createdBy: actor.id,
      updatedBy: actor.id,
    }));
    await this.audit.log({
      actor, action: 'RBAC_PERMISSION_CREATED', entityType: 'PermissionRecord',
      entityId: row.id, newValue: { module: dto.module, action: dto.action, code },
    });
    return (await this.listPermissions()).find((p) => p.id === row.id)!;
  }

  async updatePermission(
    actor: AuthUser,
    id: string,
    dto: { module?: string; action?: string; description?: string; isActive?: boolean },
  ): Promise<PermissionView> {
    const row = await this.perms.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Permission not found');
    const patch: Partial<PermissionRecord> = {};
    if (dto.module !== undefined) patch.module = dto.module.trim();
    if (dto.action !== undefined) patch.action = dto.action.trim();
    if (dto.description !== undefined) patch.description = dto.description.trim();
    if (dto.isActive !== undefined) patch.isActive = dto.isActive;
    await this.perms.update(id, { ...patch, updatedBy: actor.id });
    await this.audit.log({
      actor, action: 'RBAC_PERMISSION_UPDATED', entityType: 'PermissionRecord',
      entityId: id, oldValue: row, newValue: patch,
    });
    return (await this.listPermissions()).find((p) => p.id === id)!;
  }

  async deletePermission(actor: AuthUser, id: string): Promise<{ id: string }> {
    const row = await this.perms.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Permission not found');
    if (row.isSystem) throw new BadRequestException('System permissions cannot be deleted. Toggle status off instead.');
    await this.perms.delete(id);
    await this.audit.log({
      actor, action: 'RBAC_PERMISSION_DELETED', entityType: 'PermissionRecord',
      entityId: id, oldValue: row,
    });
    return { id };
  }

  // ---- Grants -------------------------------------------------------------

  async setGrant(
    actor: AuthUser,
    permissionId: string,
    roleId: string,
    granted: boolean,
  ): Promise<void> {
    const perm = await this.perms.findOne({ where: { id: permissionId } });
    if (!perm) throw new NotFoundException('Permission not found');
    const role = await this.roles.findOne({ where: { id: roleId } });
    if (!role) throw new NotFoundException('Role not found');

    const existing = await this.grants.findOne({ where: { roleId, permissionId } });
    if (granted && !existing) {
      await this.grants.insert({ roleId, permissionId });
    } else if (!granted && existing) {
      await this.grants.delete({ roleId, permissionId });
    } else {
      return;
    }
    await this.audit.log({
      actor,
      action: granted ? 'RBAC_PERMISSION_GRANTED' : 'RBAC_PERMISSION_REVOKED',
      entityType: 'RolePermissionGrant',
      entityId: `${roleId}:${permissionId}`,
      newValue: { role: role.code, permission: perm.code, granted },
    });
  }

  async permissionTemplates() {
    const roles = await this.listRoles();
    const perms = await this.listPermissions();
    const grantsByRole = new Map<string, PermissionView[]>();
    for (const p of perms) {
      for (const r of p.grantedRoles) {
        const arr = grantsByRole.get(r.id) ?? [];
        arr.push(p);
        grantsByRole.set(r.id, arr);
      }
    }
    return roles.map((r) => ({
      roleId: r.id,
      code: r.code,
      label: `${r.label} default`,
      description: `Default permission bundle for ${r.label} accounts.`,
      permissions: grantsByRole.get(r.id) ?? [],
    }));
  }

  // ---- Runtime helpers ----------------------------------------------------

  /** All active permission codes a given base role has been granted. */
  async activePermissionsForRole(base: Role): Promise<string[]> {
    const role = await this.roles.findOne({ where: { baseRole: base, isSystem: true } });
    if (!role) return [];
    const grants = await this.grants.find({ where: { roleId: role.id } });
    if (!grants.length) return [];
    const perms = await this.perms.find({
      where: { id: In(grants.map((g) => g.permissionId)), isActive: true },
    });
    return perms.map((p) => p.code);
  }
}

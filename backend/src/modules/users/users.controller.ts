import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Injectable,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { Not, Repository } from 'typeorm';
import { type AuthUser, CurrentUser, Roles } from '../../common/auth.js';
import { CACHE, CacheService } from '../../common/cache.service.js';
import { NotificationType, Role } from '../../common/enums.js';
import { Employee, User } from '../../entities/index.js';
import { AuditLogService, diff } from '../audit-log/audit-log.service.js';
import { AuthService } from '../auth/auth.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { RbacService } from './rbac.service.js';

class CreateUserDto {
  @IsEmail()
  @MaxLength(255)
  email: string;

  @IsString()
  @MinLength(2)
  @MaxLength(150)
  displayName: string;

  @IsEnum(Role)
  role: Role;

  @IsOptional()
  @IsUUID()
  employeeId?: string;
}

class UpdateUserDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  displayName?: string;

  @IsOptional()
  @IsEnum(Role)
  role?: Role;

  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsUUID()
  employeeId?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

/**
 * Account administration is a Super Admin function (FR-1.5). It covers
 * accounts, roles and activation only — it grants no authority over HR
 * policy, achievements or scores (AC-16).
 */
@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Employee) private readonly employees: Repository<Employee>,
    private readonly auth: AuthService,
    private readonly audit: AuditLogService,
    private readonly cache: CacheService,
    private readonly notifications: NotificationsService,
  ) {}

  list() {
    return this.users.find({
      relations: { employee: { department: true, designation: true } },
      order: { displayName: 'ASC' },
    });
  }

  private async assertLink(
    role: Role,
    employeeId: string | null | undefined,
    exceptUserId?: string,
  ) {
    if ([Role.MANAGER, Role.EMPLOYEE].includes(role) && !employeeId) {
      throw new BadRequestException(
        'Manager and Employee accounts must be linked to an employee record.',
      );
    }
    if (!employeeId) return;
    const employee = await this.employees.findOne({ where: { id: employeeId } });
    if (!employee) throw new BadRequestException('Employee record not found.');
    const taken = await this.users.findOne({
      where: {
        employeeId,
        ...(exceptUserId ? { id: Not(exceptUserId) } : {}),
      },
    });
    if (taken) {
      throw new ConflictException(
        `That employee is already linked to the account ${taken.email}.`,
      );
    }
  }

  async create(actor: AuthUser, dto: CreateUserDto) {
    const email = dto.email.trim().toLowerCase();
    if (await this.users.findOne({ where: { email } })) {
      throw new ConflictException('An account with this email already exists.');
    }
    await this.assertLink(dto.role, dto.employeeId);
    const tempPassword = this.auth.generateTempPassword();
    const user = await this.users.save(
      this.users.create({
        email,
        displayName: dto.displayName.trim(),
        role: dto.role,
        employeeId: dto.employeeId ?? null,
        passwordHash: await this.auth.hashPassword(tempPassword),
        mustChangePassword: true,
        createdBy: actor.id,
        updatedBy: actor.id,
      }),
    );
    await this.audit.log({
      actor,
      action: 'USER_CREATED',
      entityType: 'User',
      entityId: user.id,
      newValue: { email, role: dto.role, employeeId: dto.employeeId ?? null },
    });
    // The temporary password is shown once and must be changed at first login.
    return { id: user.id, email, temporaryPassword: tempPassword };
  }

  async update(actor: AuthUser, id: string, dto: UpdateUserDto) {
    const user = await this.users.findOne({ where: { id } });
    if (!user) throw new NotFoundException('User not found');
    if (id === actor.id && (dto.isActive === false || (dto.role && dto.role !== user.role))) {
      throw new BadRequestException(
        'You cannot deactivate your own account or change your own role.',
      );
    }
    const role = dto.role ?? user.role;
    const employeeId =
      dto.employeeId === undefined ? user.employeeId : dto.employeeId;
    await this.assertLink(role, employeeId, id);

    const changes = diff(user, { ...dto, employeeId });
    if (!changes) return { id };
    await this.users.update(id, { ...changes.new, updatedBy: actor.id });

    if (dto.isActive === false) await this.auth.revokeAllSessions(id);
    this.cache.invalidate(`${CACHE.principal.ns}:${id}`);

    await this.audit.log({
      actor,
      action:
        dto.isActive === false
          ? 'USER_DEACTIVATED'
          : dto.isActive === true && !user.isActive
            ? 'USER_ACTIVATED'
            : changes.new.role
              ? 'USER_ROLE_CHANGED'
              : 'USER_UPDATED',
      entityType: 'User',
      entityId: id,
      oldValue: changes.old,
      newValue: changes.new,
    });
    return { id };
  }

  async resetPassword(actor: AuthUser, id: string) {
    const user = await this.users.findOne({ where: { id } });
    if (!user) throw new NotFoundException('User not found');
    const tempPassword = this.auth.generateTempPassword();
    await this.users.update(id, {
      passwordHash: await this.auth.hashPassword(tempPassword),
      mustChangePassword: true,
      failedLoginCount: 0,
      lockedUntil: null,
      updatedBy: actor.id,
    });
    await this.auth.revokeAllSessions(id);
    await this.audit.log({
      actor,
      action: 'PASSWORD_RESET_BY_ADMIN',
      entityType: 'User',
      entityId: id,
    });
    await this.notifications.notify({
      userIds: [id],
      type: NotificationType.ACCOUNT,
      title: 'Your password was reset',
      message:
        'An administrator reset your password. You will be asked to choose a new one when you sign in.',
    });
    return { temporaryPassword: tempPassword };
  }

  async unlock(actor: AuthUser, id: string) {
    const user = await this.users.findOne({ where: { id } });
    if (!user) throw new NotFoundException('User not found');
    await this.users.update(id, { failedLoginCount: 0, lockedUntil: null });
    await this.audit.log({
      actor,
      action: 'ACCOUNT_UNLOCKED',
      entityType: 'User',
      entityId: id,
    });
    return { id };
  }
}

class CreateRoleDto {
  @IsString() @MinLength(2) @MaxLength(40) code: string;
  @IsString() @MinLength(2) @MaxLength(80) label: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string;
  @IsEnum(Role) baseRole: Role;
}

class UpdateRoleDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(80) label?: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsEnum(Role) baseRole?: Role;
}

class CreatePermissionDto {
  @IsString() @MinLength(2) @MaxLength(40) module: string;
  @IsString() @MinLength(2) @MaxLength(80) action: string;
  @IsString() @MinLength(2) @MaxLength(80) code: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string;
}

class UpdatePermissionDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(40) module?: string;
  @IsOptional() @IsString() @MinLength(2) @MaxLength(80) action?: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

class SetGrantDto {
  @IsUUID() roleId: string;
  @IsBoolean() granted: boolean;
}

@Roles(Role.SUPER_ADMIN)
@Controller('users')
export class UsersController {
  constructor(
    private readonly service: UsersService,
    private readonly rbac: RbacService,
  ) {}

  @Get()
  list() {
    return this.service.list();
  }

  // ---- RBAC catalog -----------------------------------------------------

  @Get('catalog/roles')
  roles() {
    return this.rbac.listRoles();
  }

  @Post('catalog/roles')
  createRole(@CurrentUser() user: AuthUser, @Body() dto: CreateRoleDto) {
    return this.rbac.createRole(user, dto);
  }

  @Patch('catalog/roles/:id')
  updateRole(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRoleDto,
  ) {
    return this.rbac.updateRole(user, id, dto);
  }

  @Delete('catalog/roles/:id')
  deleteRole(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.rbac.deleteRole(user, id);
  }

  @Get('catalog/permissions')
  permissions() {
    return this.rbac.listPermissions();
  }

  @Post('catalog/permissions')
  createPermission(@CurrentUser() user: AuthUser, @Body() dto: CreatePermissionDto) {
    return this.rbac.createPermission(user, dto);
  }

  @Patch('catalog/permissions/:id')
  updatePermission(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePermissionDto,
  ) {
    return this.rbac.updatePermission(user, id, dto);
  }

  @Delete('catalog/permissions/:id')
  deletePermission(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.rbac.deletePermission(user, id);
  }

  @Post('catalog/permissions/:id/grant')
  @HttpCode(200)
  async setGrant(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetGrantDto,
  ) {
    await this.rbac.setGrant(user, id, dto.roleId, dto.granted);
    return { ok: true };
  }

  @Get('catalog/permission-templates')
  permissionTemplates() {
    return this.rbac.permissionTemplates();
  }

  // ---- Users -----------------------------------------------------------

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateUserDto) {
    return this.service.create(user, dto);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserDto,
  ) {
    return this.service.update(user, id, dto);
  }

  @Post(':id/reset-password')
  @HttpCode(200)
  resetPassword(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.resetPassword(user, id);
  }

  @Post(':id/unlock')
  @HttpCode(200)
  unlock(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.unlock(user, id);
  }
}

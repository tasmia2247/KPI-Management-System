import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, IsNull, Repository } from 'typeorm';
import { AccessService } from '../../common/access.service.js';
import type { AuthUser } from '../../common/auth.js';
import { CACHE, CacheService } from '../../common/cache.service.js';
import { addDays, today } from '../../common/dates.js';
import { Role } from '../../common/enums.js';
import {
  Department,
  Designation,
  Employee,
  EmployeeHistory,
  Responsibility,
} from '../../entities/index.js';
import { AuditLogService, diff } from '../audit-log/audit-log.service.js';
import type {
  DepartmentDto,
  DesignationDto,
  EmployeeDto,
  ResponsibilityDto,
  UpdateEmployeeDto,
} from './master-data.dto.js';

/** HR-owned organisation master data (FR-1.4). Reads are cached. */
@Injectable()
export class MasterDataService {
  constructor(
    @InjectRepository(Department)
    private readonly departments: Repository<Department>,
    @InjectRepository(Designation)
    private readonly designations: Repository<Designation>,
    @InjectRepository(Employee) private readonly employees: Repository<Employee>,
    @InjectRepository(EmployeeHistory)
    private readonly history: Repository<EmployeeHistory>,
    @InjectRepository(Responsibility)
    private readonly responsibilities: Repository<Responsibility>,
    private readonly dataSource: DataSource,
    private readonly access: AccessService,
    private readonly cache: CacheService,
    private readonly audit: AuditLogService,
  ) {}

  /** Master data feeds scope decisions, so principals are refreshed too. */
  private invalidate() {
    this.cache.invalidate(CACHE.master.ns, CACHE.principal.ns, CACHE.reports.ns);
  }

  // ---- Departments -------------------------------------------------------

  listDepartments(): Promise<Department[]> {
    return this.cache.wrap(`${CACHE.master.ns}:departments`, CACHE.master.ttl, () =>
      this.departments.find({ order: { name: 'ASC' } }),
    );
  }

  async createDepartment(actor: AuthUser, dto: DepartmentDto) {
    const row = await this.departments.save(
      this.departments.create({
        code: dto.code.trim().toUpperCase(),
        name: dto.name.trim(),
        headEmployeeId: dto.headEmployeeId ?? null,
        isActive: dto.isActive ?? true,
        createdBy: actor.id,
        updatedBy: actor.id,
      }),
    );
    this.invalidate();
    await this.audit.log({
      actor,
      action: 'DEPARTMENT_CREATED',
      entityType: 'Department',
      entityId: row.id,
      newValue: dto,
    });
    return row;
  }

  async updateDepartment(actor: AuthUser, id: string, dto: Partial<DepartmentDto>) {
    const row = await this.departments.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Department not found');
    const patch = {
      ...dto,
      code: dto.code?.trim().toUpperCase(),
      name: dto.name?.trim(),
    };
    const changes = diff(row, patch);
    if (!changes) return row;
    await this.departments.update(id, { ...changes.new, updatedBy: actor.id });
    this.invalidate();
    await this.audit.log({
      actor,
      action: dto.isActive === false ? 'DEPARTMENT_DEACTIVATED' : 'DEPARTMENT_UPDATED',
      entityType: 'Department',
      entityId: id,
      oldValue: changes.old,
      newValue: changes.new,
    });
    return this.departments.findOneOrFail({ where: { id } });
  }

  // ---- Designations ------------------------------------------------------

  listDesignations(): Promise<Designation[]> {
    return this.cache.wrap(`${CACHE.master.ns}:designations`, CACHE.master.ttl, () =>
      this.designations.find({ order: { title: 'ASC' } }),
    );
  }

  async createDesignation(actor: AuthUser, dto: DesignationDto) {
    const row = await this.designations.save(
      this.designations.create({
        title: dto.title.trim(),
        departmentId: dto.departmentId ?? null,
        isActive: dto.isActive ?? true,
        createdBy: actor.id,
        updatedBy: actor.id,
      }),
    );
    this.invalidate();
    await this.audit.log({
      actor,
      action: 'DESIGNATION_CREATED',
      entityType: 'Designation',
      entityId: row.id,
      newValue: dto,
    });
    return row;
  }

  async updateDesignation(actor: AuthUser, id: string, dto: Partial<DesignationDto>) {
    const row = await this.designations.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Designation not found');
    const changes = diff(row, { ...dto, title: dto.title?.trim() });
    if (!changes) return row;
    await this.designations.update(id, { ...changes.new, updatedBy: actor.id });
    this.invalidate();
    await this.audit.log({
      actor,
      action: dto.isActive === false ? 'DESIGNATION_DEACTIVATED' : 'DESIGNATION_UPDATED',
      entityType: 'Designation',
      entityId: id,
      oldValue: changes.old,
      newValue: changes.new,
    });
    return this.designations.findOneOrFail({ where: { id } });
  }

  // ---- Employees ---------------------------------------------------------

  /** Employees visible to the caller, by role and department scope. */
  async listEmployees(user: AuthUser): Promise<Employee[]> {
    const all = await this.access.allEmployees();
    switch (user.role) {
      case Role.HR_ADMIN:
      case Role.MANAGEMENT:
      case Role.SUPER_ADMIN:
        return all;
      case Role.MANAGER:
        return all.filter(
          (e) =>
            e.id === user.employeeId ||
            e.departmentId === user.departmentId ||
            this.access.canVerify(user, e),
        );
      default:
        return all.filter((e) => e.id === user.employeeId);
    }
  }

  private async validateEmployeeRefs(
    dto: Partial<EmployeeDto>,
    selfId?: string,
  ) {
    if (dto.departmentId) {
      const d = await this.departments.findOne({ where: { id: dto.departmentId } });
      if (!d?.isActive) throw new BadRequestException('Select an active department.');
    }
    if (dto.designationId) {
      const d = await this.designations.findOne({ where: { id: dto.designationId } });
      if (!d?.isActive) throw new BadRequestException('Select an active designation.');
    }
    for (const [field, id] of [
      ['Line manager', dto.lineManagerId],
      ['Alternate reviewer', dto.alternateReviewerId],
    ] as const) {
      if (!id) continue;
      if (id === selfId) {
        throw new BadRequestException(`${field} cannot be the employee themself.`);
      }
      const e = await this.employees.findOne({ where: { id } });
      if (!e?.isActive) throw new BadRequestException(`${field} must be an active employee.`);
    }
    // Reject reporting loops (A → B → A).
    if (selfId && dto.lineManagerId) {
      let cursor: string | null = dto.lineManagerId;
      for (let depth = 0; cursor && depth < 50; depth++) {
        if (cursor === selfId) {
          throw new BadRequestException(
            'This line manager would create a circular reporting chain.',
          );
        }
        const next: Employee | null = await this.employees.findOne({
          where: { id: cursor },
          select: ['id', 'lineManagerId'],
        });
        cursor = next?.lineManagerId ?? null;
      }
    }
  }

  async createEmployee(actor: AuthUser, dto: EmployeeDto) {
    await this.validateEmployeeRefs(dto);
    const effectiveFrom = dto.effectiveFrom ?? dto.joinedOn ?? today();
    const employee = await this.dataSource.transaction(async (m) => {
      const row = await m.save(
        m.create(Employee, {
          employeeCode: dto.employeeCode.trim().toUpperCase(),
          fullName: dto.fullName.trim(),
          email: dto.email.trim().toLowerCase(),
          departmentId: dto.departmentId,
          designationId: dto.designationId,
          lineManagerId: dto.lineManagerId ?? null,
          alternateReviewerId: dto.alternateReviewerId ?? null,
          employmentStatus: dto.employmentStatus,
          joinedOn: dto.joinedOn ?? null,
          isActive: dto.isActive ?? true,
          createdBy: actor.id,
          updatedBy: actor.id,
        }),
      );
      await m.insert(EmployeeHistory, {
        employeeId: row.id,
        departmentId: row.departmentId,
        designationId: row.designationId,
        lineManagerId: row.lineManagerId,
        effectiveFrom,
        createdBy: actor.id,
      });
      await this.audit.log({
        actor,
        action: 'EMPLOYEE_CREATED',
        entityType: 'Employee',
        entityId: row.id,
        newValue: dto,
        manager: m,
      });
      return row;
    });
    this.invalidate();
    return employee;
  }

  /**
   * Updates an employee. A change of department, designation or line manager
   * closes the current effective-dated history row and opens a new one, so
   * transfers stay traceable (OI-6).
   */
  async updateEmployee(actor: AuthUser, id: string, dto: UpdateEmployeeDto) {
    const row = await this.employees.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Employee not found');
    await this.validateEmployeeRefs(dto, id);
    const { effectiveFrom, ...fields } = dto;
    const changes = diff(row, {
      ...fields,
      employeeCode: fields.employeeCode?.trim().toUpperCase(),
      fullName: fields.fullName?.trim(),
      email: fields.email?.trim().toLowerCase(),
    });
    if (!changes) return row;
    const placementChanged =
      'departmentId' in changes.new ||
      'designationId' in changes.new ||
      'lineManagerId' in changes.new;
    const from = effectiveFrom ?? today();

    await this.dataSource.transaction(async (m) => {
      await m.update(Employee, id, { ...changes.new, updatedBy: actor.id });
      if (placementChanged) {
        const open = await m.findOne(EmployeeHistory, {
          where: { employeeId: id, effectiveTo: IsNull() },
          order: { effectiveFrom: 'DESC' },
        });
        if (open && open.effectiveFrom >= from) {
          throw new BadRequestException(
            `The effective date must be after ${open.effectiveFrom}, when the current placement started.`,
          );
        }
        if (open) {
          await m.update(EmployeeHistory, open.id, {
            effectiveTo: addDays(from, -1),
            updatedBy: actor.id,
          });
        }
        const merged = { ...row, ...changes.new };
        await m.insert(EmployeeHistory, {
          employeeId: id,
          departmentId: merged.departmentId,
          designationId: merged.designationId,
          lineManagerId: merged.lineManagerId ?? null,
          effectiveFrom: from,
          createdBy: actor.id,
        });
      }
      await this.audit.log({
        actor,
        action:
          dto.isActive === false
            ? 'EMPLOYEE_DEACTIVATED'
            : placementChanged
              ? 'EMPLOYEE_PLACEMENT_CHANGED'
              : 'EMPLOYEE_UPDATED',
        entityType: 'Employee',
        entityId: id,
        oldValue: changes.old,
        newValue: placementChanged
          ? { ...changes.new, effectiveFrom: from }
          : changes.new,
        manager: m,
      });
    });
    this.invalidate();
    return this.employees.findOneOrFail({ where: { id } });
  }

  async employeeHistory(user: AuthUser, employeeId: string) {
    if (user.role !== Role.HR_ADMIN) {
      await this.access.assertCanView(user, employeeId);
    }
    return this.history.find({
      where: { employeeId },
      order: { effectiveFrom: 'DESC' },
    });
  }

  // ---- Responsibilities --------------------------------------------------

  async listResponsibilities(user: AuthUser, employeeId: string) {
    await this.access.assertCanView(user, employeeId);
    return this.responsibilities.find({
      where: { employeeId },
      order: { effectiveFrom: 'DESC' },
    });
  }

  private async assertCanEditResponsibilities(user: AuthUser, employeeId: string) {
    if (user.role === Role.HR_ADMIN) {
      await this.access.getEmployee(employeeId);
      return;
    }
    if (user.role !== Role.MANAGER) throw new ForbiddenException();
    await this.access.assertCanManage(user, employeeId);
  }

  async createResponsibility(actor: AuthUser, employeeId: string, dto: ResponsibilityDto) {
    await this.assertCanEditResponsibilities(actor, employeeId);
    const row = await this.responsibilities.save(
      this.responsibilities.create({
        employeeId,
        description: dto.description.trim(),
        effectiveFrom: dto.effectiveFrom ?? today(),
        effectiveTo: dto.effectiveTo ?? null,
        isActive: dto.isActive ?? true,
        createdBy: actor.id,
        updatedBy: actor.id,
      }),
    );
    await this.audit.log({
      actor,
      action: 'RESPONSIBILITY_CREATED',
      entityType: 'Responsibility',
      entityId: row.id,
      newValue: { employeeId, ...dto },
    });
    return row;
  }

  async updateResponsibility(actor: AuthUser, id: string, dto: Partial<ResponsibilityDto>) {
    const row = await this.responsibilities.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Responsibility not found');
    await this.assertCanEditResponsibilities(actor, row.employeeId);
    const changes = diff(row, dto);
    if (!changes) return row;
    await this.responsibilities.update(id, { ...changes.new, updatedBy: actor.id });
    await this.audit.log({
      actor,
      action: 'RESPONSIBILITY_UPDATED',
      entityType: 'Responsibility',
      entityId: id,
      oldValue: changes.old,
      newValue: changes.new,
    });
    return this.responsibilities.findOneOrFail({ where: { id } });
  }
}

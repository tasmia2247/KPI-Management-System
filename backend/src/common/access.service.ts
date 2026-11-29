import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Department, Employee } from '../entities/index.js';
import type { AuthUser } from './auth.js';
import { CACHE, CacheService } from './cache.service.js';
import { Role } from './enums.js';

/**
 * Organisational scope rules, in one place. Scope is always derived from
 * trusted master data (the user's linked employee record), never from ids
 * supplied in a request (SRS §4 access rules, NFR-2).
 */
@Injectable()
export class AccessService {
  constructor(
    @InjectRepository(Employee) private readonly employees: Repository<Employee>,
    @InjectRepository(Department)
    private readonly departments: Repository<Department>,
    private readonly cache: CacheService,
  ) {}

  /** All employees, cached — the pilot population is small and read-heavy. */
  allEmployees(): Promise<Employee[]> {
    return this.cache.wrap(`${CACHE.master.ns}:employees`, CACHE.master.ttl, () =>
      this.employees.find({
        relations: { department: true, designation: true },
        order: { fullName: 'ASC' },
      }),
    );
  }

  /** Department id → name, cached (shares the master-data cache entry). */
  async departmentNames(): Promise<Map<string, string>> {
    const rows = await this.cache.wrap(
      `${CACHE.master.ns}:departments`,
      CACHE.master.ttl,
      () => this.departments.find({ order: { name: 'ASC' } }),
    );
    return new Map(rows.map((d) => [d.id, d.name]));
  }

  async getEmployee(id: string): Promise<Employee> {
    const employee = (await this.allEmployees()).find((e) => e.id === id);
    if (!employee) throw new NotFoundException('Employee not found');
    return employee;
  }

  /**
   * A Manager assigns and manages tasks for employees in their own department
   * or who report to them directly — never for themselves (BR-2).
   */
  canManage(user: AuthUser, employee: Employee): boolean {
    if (user.role === Role.SUPER_ADMIN || user.role === Role.HR_ADMIN) {
      return employee.id !== user.employeeId;
    }
    return (
      user.role === Role.MANAGER &&
      !!user.employeeId &&
      employee.id !== user.employeeId &&
      (employee.departmentId === user.departmentId ||
        employee.lineManagerId === user.employeeId)
    );
  }

  /**
   * Verification additionally allows the HR-designated alternate reviewer.
   * Nobody can ever verify their own progress (FR-6.6, BR-4, AC-14).
   */
  canVerify(user: AuthUser, employee: Employee): boolean {
    if (employee.id === user.employeeId) return false;
    if (user.role === Role.SUPER_ADMIN) return true;
    if (!user.employeeId) return false;
    if (this.canManage(user, employee)) return true;
    return (
      employee.alternateReviewerId === user.employeeId &&
      [Role.MANAGER, Role.HR_ADMIN].includes(user.role)
    );
  }

  /** Read access to an employee's tasks and progress. */
  canView(user: AuthUser, employee: Employee): boolean {
    if (user.role === Role.SUPER_ADMIN || user.role === Role.HR_ADMIN) return true;
    if (user.employeeId === employee.id) return true;
    return this.canVerify(user, employee);
  }

  async assertCanManage(user: AuthUser, employeeId: string): Promise<Employee> {
    const employee = await this.getEmployee(employeeId);
    if (!this.canManage(user, employee)) {
      throw new ForbiddenException(
        user.employeeId === employeeId
          ? 'You cannot assign or manage your own tasks.'
          : 'This employee is outside your department scope.',
      );
    }
    return employee;
  }

  async assertCanVerify(user: AuthUser, employeeId: string): Promise<Employee> {
    const employee = await this.getEmployee(employeeId);
    if (!this.canVerify(user, employee)) {
      throw new ForbiddenException(
        user.employeeId === employeeId
          ? 'You cannot verify your own progress. It is routed to your next-level manager or the HR-designated alternate reviewer.'
          : 'This employee is outside your review scope.',
      );
    }
    return employee;
  }

  async assertCanView(user: AuthUser, employeeId: string): Promise<Employee> {
    const employee = await this.getEmployee(employeeId);
    if (!this.canView(user, employee)) {
      throw new ForbiddenException('You do not have access to this employee.');
    }
    return employee;
  }

  async manageableEmployees(user: AuthUser): Promise<Employee[]> {
    return (await this.allEmployees()).filter(
      (e) => e.isActive && this.canManage(user, e),
    );
  }

  async verifiableEmployees(user: AuthUser): Promise<Employee[]> {
    return (await this.allEmployees()).filter((e) => this.canVerify(user, e));
  }

  /** Employee ids who review the given employee's progress. */
  async reviewerEmployeeIds(employee: Employee): Promise<string[]> {
    const ids = new Set<string>();
    if (employee.lineManagerId) ids.add(employee.lineManagerId);
    if (employee.alternateReviewerId) ids.add(employee.alternateReviewerId);
    ids.delete(employee.id);
    return [...ids];
  }

  /**
   * Scope for reports and result listings:
   *  - HR and Management: every department
   *  - Manager: own department (plus direct reports)
   *  - Employee: own records only
   */
  async reportScope(
    user: AuthUser,
  ): Promise<{ all: true } | { all: false; employeeIds: string[] }> {
    if ([Role.SUPER_ADMIN, Role.HR_ADMIN, Role.MANAGEMENT].includes(user.role)) {
      return { all: true };
    }
    if (user.role === Role.MANAGER) {
      const team = await this.verifiableEmployees(user);
      const ids = team.map((e) => e.id);
      if (user.employeeId) ids.push(user.employeeId);
      return { all: false, employeeIds: ids };
    }
    return { all: false, employeeIds: user.employeeId ? [user.employeeId] : [] };
  }
}

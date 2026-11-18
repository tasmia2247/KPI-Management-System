import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { type AuthUser, CurrentUser, Roles } from '../../common/auth.js';
import { Role } from '../../common/enums.js';
import {
  DepartmentDto,
  DesignationDto,
  EmployeeDto,
  ResponsibilityDto,
  UpdateDepartmentDto,
  UpdateDesignationDto,
  UpdateEmployeeDto,
  UpdateResponsibilityDto,
} from './master-data.dto.js';
import { MasterDataService } from './master-data.service.js';

@ApiTags('Master data')
@Controller()
export class MasterDataController {
  constructor(private readonly service: MasterDataService) {}

  @Get('departments')
  departments() {
    return this.service.listDepartments();
  }

  @Roles(Role.HR_ADMIN)
  @Post('departments')
  createDepartment(@CurrentUser() user: AuthUser, @Body() dto: DepartmentDto) {
    return this.service.createDepartment(user, dto);
  }

  @Roles(Role.HR_ADMIN)
  @Patch('departments/:id')
  updateDepartment(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateDepartmentDto,
  ) {
    return this.service.updateDepartment(user, id, dto);
  }

  @Get('designations')
  designations() {
    return this.service.listDesignations();
  }

  @Roles(Role.HR_ADMIN)
  @Post('designations')
  createDesignation(@CurrentUser() user: AuthUser, @Body() dto: DesignationDto) {
    return this.service.createDesignation(user, dto);
  }

  @Roles(Role.HR_ADMIN)
  @Patch('designations/:id')
  updateDesignation(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateDesignationDto,
  ) {
    return this.service.updateDesignation(user, id, dto);
  }

  /** Scoped by role: HR/Management all, Manager own department, Employee self. */
  @Get('employees')
  employees(@CurrentUser() user: AuthUser) {
    return this.service.listEmployees(user);
  }

  @Roles(Role.HR_ADMIN)
  @Post('employees')
  createEmployee(@CurrentUser() user: AuthUser, @Body() dto: EmployeeDto) {
    return this.service.createEmployee(user, dto);
  }

  @Roles(Role.HR_ADMIN)
  @Patch('employees/:id')
  updateEmployee(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateEmployeeDto,
  ) {
    return this.service.updateEmployee(user, id, dto);
  }

  @Roles(Role.HR_ADMIN, Role.MANAGER, Role.EMPLOYEE)
  @Get('employees/:id/history')
  history(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.employeeHistory(user, id);
  }

  @Roles(Role.HR_ADMIN, Role.MANAGER, Role.EMPLOYEE)
  @Get('employees/:id/responsibilities')
  responsibilities(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.listResponsibilities(user, id);
  }

  @Roles(Role.HR_ADMIN, Role.MANAGER)
  @Post('employees/:id/responsibilities')
  createResponsibility(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResponsibilityDto,
  ) {
    return this.service.createResponsibility(user, id, dto);
  }

  @Roles(Role.HR_ADMIN, Role.MANAGER)
  @Patch('responsibilities/:id')
  updateResponsibility(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateResponsibilityDto,
  ) {
    return this.service.updateResponsibility(user, id, dto);
  }
}

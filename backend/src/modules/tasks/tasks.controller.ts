import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { type AuthUser, CurrentUser, Roles } from '../../common/auth.js';
import { RequestStatus, Role } from '../../common/enums.js';
import {
  BulkAssignDto,
  CarryForwardDto,
  DecideTaskChangeDto,
  ReviseDto,
  SaveDraftDto,
} from './tasks.dto.js';
import { TasksService } from './tasks.service.js';

@ApiTags('Task assignment')
@Controller()
export class TasksController {
  constructor(private readonly service: TasksService) {}

  /** Employees in the caller's scope with the state of their task set. */
  @Roles(Role.HR_ADMIN, Role.MANAGER)
  @Get('task-sets')
  list(
    @CurrentUser() user: AuthUser,
    @Query('cycleId', ParseUUIDPipe) cycleId: string,
  ) {
    return this.service.listTaskSets(user, cycleId);
  }

  @Roles(Role.HR_ADMIN, Role.MANAGER, Role.EMPLOYEE)
  @Get('task-sets/:cycleId/:employeeId')
  get(
    @CurrentUser() user: AuthUser,
    @Param('cycleId', ParseUUIDPipe) cycleId: string,
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
  ) {
    return this.service.getTaskSet(user, cycleId, employeeId);
  }

  @Roles(Role.MANAGER)
  @Put('task-sets/:cycleId/:employeeId/draft')
  saveDraft(
    @CurrentUser() user: AuthUser,
    @Param('cycleId', ParseUUIDPipe) cycleId: string,
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Body() dto: SaveDraftDto,
  ) {
    return this.service.saveDraft(user, cycleId, employeeId, dto.tasks);
  }

  @Roles(Role.MANAGER)
  @Post('task-sets/bulk')
  @HttpCode(200)
  bulk(@CurrentUser() user: AuthUser, @Body() dto: BulkAssignDto) {
    return this.service.bulkAssign(user, dto);
  }

  @Roles(Role.MANAGER)
  @Post('task-sets/:id/activate')
  @HttpCode(200)
  activate(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.activate(user, id);
  }

  @Roles(Role.MANAGER)
  @Post('task-sets/:id/revise')
  @HttpCode(200)
  revise(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReviseDto,
  ) {
    return this.service.revise(user, id, dto);
  }

  @Roles(Role.HR_ADMIN, Role.MANAGER)
  @Get('task-change-requests')
  changeRequests(
    @CurrentUser() user: AuthUser,
    @Query('status', new ParseEnumPipe(RequestStatus, { optional: true }))
    status?: RequestStatus,
  ) {
    return this.service.listChangeRequests(user, status);
  }

  @Roles(Role.HR_ADMIN)
  @Post('task-change-requests/:id/decision')
  @HttpCode(200)
  decide(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DecideTaskChangeDto,
  ) {
    return this.service.decideChangeRequest(user, id, dto);
  }

  @Roles(Role.HR_ADMIN, Role.MANAGER, Role.EMPLOYEE)
  @Get('tasks/:id')
  task(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.getTask(user, id);
  }

  @Roles(Role.MANAGER)
  @Post('tasks/:id/carry-forward')
  carryForward(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CarryForwardDto,
  ) {
    return this.service.carryForward(user, id, dto);
  }
}

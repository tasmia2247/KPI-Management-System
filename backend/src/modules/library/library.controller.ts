import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { type AuthUser, CurrentUser, Roles } from '../../common/auth.js';
import { RequestStatus, Role } from '../../common/enums.js';
import {
  ChangeRequestDto,
  DecideRequestDto,
  KpiDto,
  KraDto,
  UpdateKpiDto,
  UpdateKraDto,
} from './library.dto.js';
import { LibraryService } from './library.service.js';

enum LibraryEntity {
  KRA = 'KRA',
  KPI = 'KPI',
}

@ApiTags('KRA/KPI library')
@Controller('library')
export class LibraryController {
  constructor(private readonly service: LibraryService) {}

  /** KRAs and KPIs. Non-HR roles receive only the approved, active library. */
  @Roles(Role.HR_ADMIN, Role.MANAGER, Role.EMPLOYEE, Role.MANAGEMENT)
  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.service.list(user);
  }

  @Roles(Role.HR_ADMIN)
  @Post('kras')
  createKra(@CurrentUser() user: AuthUser, @Body() dto: KraDto) {
    return this.service.createKra(user, dto);
  }

  @Roles(Role.HR_ADMIN)
  @Patch('kras/:id')
  updateKra(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateKraDto,
  ) {
    return this.service.updateKra(user, id, dto);
  }

  @Roles(Role.HR_ADMIN)
  @Post('kpis')
  createKpi(@CurrentUser() user: AuthUser, @Body() dto: KpiDto) {
    return this.service.createKpi(user, dto);
  }

  @Roles(Role.HR_ADMIN)
  @Patch('kpis/:id')
  updateKpi(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateKpiDto,
  ) {
    return this.service.updateKpi(user, id, dto);
  }

  @Roles(Role.HR_ADMIN, Role.MANAGER, Role.MANAGEMENT)
  @Get('versions/:type/:id')
  versions(
    @Param('type', new ParseEnumPipe(LibraryEntity)) type: LibraryEntity,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.listVersions(type, id);
  }

  @Roles(Role.HR_ADMIN, Role.MANAGER)
  @Get('requests')
  requests(
    @CurrentUser() user: AuthUser,
    @Query('status', new ParseEnumPipe(RequestStatus, { optional: true }))
    status?: RequestStatus,
  ) {
    return this.service.listRequests(user, status);
  }

  @Roles(Role.MANAGER)
  @Post('requests')
  createRequest(@CurrentUser() user: AuthUser, @Body() dto: ChangeRequestDto) {
    return this.service.createRequest(user, dto);
  }

  @Roles(Role.HR_ADMIN)
  @Post('requests/:id/decision')
  @HttpCode(200)
  decide(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DecideRequestDto,
  ) {
    return this.service.decideRequest(user, id, dto);
  }
}

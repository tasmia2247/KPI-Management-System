import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import { type AuthUser, CurrentUser, Roles } from '../../common/auth.js';
import { Role } from '../../common/enums.js';
import { LinkDto, SaveProgressDto } from './progress.dto.js';
import { ProgressService } from './progress.service.js';

// Hard ceiling for the upload parser; the configurable limit (≤ 50 MB) and
// type checks are enforced in StorageService.
const upload = FileInterceptor('file', {
  storage: memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024, files: 1 },
});

@ApiTags('Weekly progress')
@Controller()
export class ProgressController {
  constructor(private readonly service: ProgressService) {}

  @Roles(Role.EMPLOYEE, Role.MANAGER, Role.HR_ADMIN)
  @Get('my/tasks')
  myTasks(
    @CurrentUser() user: AuthUser,
    @Query('cycleId', ParseUUIDPipe) cycleId: string,
  ) {
    return this.service.myTasks(user, cycleId);
  }

  /** Save the draft for one task and reporting week (week = its Monday). */
  @Roles(Role.EMPLOYEE, Role.MANAGER, Role.HR_ADMIN)
  @Put('progress/tasks/:taskId/weeks/:weekStart')
  save(
    @CurrentUser() user: AuthUser,
    @Param('taskId', ParseUUIDPipe) taskId: string,
    @Param('weekStart') weekStart: string,
    @Body() dto: SaveProgressDto,
  ) {
    return this.service.saveDraft(user, taskId, weekStart, dto);
  }

  @Roles(Role.EMPLOYEE, Role.MANAGER, Role.HR_ADMIN)
  @Post('progress/:id/submit')
  @HttpCode(200)
  submit(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.submit(user, id);
  }

  @Roles(Role.EMPLOYEE, Role.MANAGER, Role.HR_ADMIN)
  @Post('progress/:id/evidence/file')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(upload)
  addFile(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    return this.service.addFile(user, id, file);
  }

  @Roles(Role.EMPLOYEE, Role.MANAGER, Role.HR_ADMIN)
  @Post('progress/:id/evidence/link')
  addLink(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: LinkDto,
  ) {
    return this.service.addLink(user, id, dto);
  }

  @Roles(Role.EMPLOYEE, Role.MANAGER, Role.HR_ADMIN)
  @Delete('evidence/:id')
  removeEvidence(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.removeEvidence(user, id);
  }

  /** Streams an evidence file to an authorised user; never a public URL. */
  @Roles(Role.EMPLOYEE, Role.MANAGER, Role.HR_ADMIN)
  @Get('evidence/:id/download')
  async download(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { row, stream } = await this.service.download(user, id);
    res.set({
      'Content-Type': row.mimeType ?? 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${encodeURIComponent(row.name)}"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    });
    return new StreamableFile(stream);
  }
}

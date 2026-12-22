import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { RequirePermissions, RequirePlatformRoles } from '../authz/decorators.js';
import {
  AdminContentReportDetailDto,
  AdminContentReportPageDto,
  AdminContentReportQueryDto,
  ContentReportDto,
  CreateContentReportDto,
  ResolveContentReportDto,
} from './content-reports.dto.js';
import { ContentReportsService } from './content-reports.service.js';

/** Reporting something the AI made. Anyone who can see the project can. */
@ApiTags('content reports')
@Controller({ path: 'projects/:projectId', version: '1' })
export class ContentReportsController {
  constructor(private readonly reports: ContentReportsService) {}

  @Post('renders/:renderId/reports')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('project.read')
  @ApiOperation({
    summary: 'Report a night render to Nechtr',
    description: 'Nechtr support reviews it. You get a notification with the outcome.',
  })
  @ApiCreatedResponse({ type: ContentReportDto })
  @ApiConflictResponse({ description: 'render_not_ready, render_removed' })
  reportRender(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('renderId', new ParseUUIDPipe()) renderId: string,
    @Body() body: CreateContentReportDto,
  ): Promise<ContentReportDto> {
    return this.reports.create(projectId, 'render', renderId, body);
  }

  @Post('videos/:videoId/reports')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('project.read')
  @ApiOperation({ summary: 'Report a design video to Nechtr' })
  @ApiCreatedResponse({ type: ContentReportDto })
  @ApiConflictResponse({ description: 'video_not_ready, video_removed' })
  reportVideo(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('videoId', new ParseUUIDPipe()) videoId: string,
    @Body() body: CreateContentReportDto,
  ): Promise<ContentReportDto> {
    return this.reports.create(projectId, 'video', videoId, body);
  }
}

/** Nechtr staff: the review queue, across companies. */
@ApiTags('admin')
@Controller({ path: 'admin/content-reports', version: '1' })
export class AdminContentReportsController {
  constructor(private readonly reports: ContentReportsService) {}

  @Get()
  @RequirePlatformRoles('super_admin', 'support')
  @ApiOperation({ summary: 'Admin: reports of AI content, newest first (open ones by default)' })
  @ApiOkResponse({ type: AdminContentReportPageDto })
  list(@Query() query: AdminContentReportQueryDto): Promise<AdminContentReportPageDto> {
    return this.reports.list(query);
  }

  @Get(':reportId')
  @RequirePlatformRoles('super_admin', 'support')
  @ApiOperation({
    summary: 'Admin: one report with the image or video and what the AI was asked for',
    description: 'Audited as admin.content_report_viewed.',
  })
  @ApiOkResponse({ type: AdminContentReportDetailDto })
  get(
    @Param('reportId', new ParseUUIDPipe()) reportId: string,
  ): Promise<AdminContentReportDetailDto> {
    return this.reports.get(reportId);
  }

  @Post(':reportId/resolve')
  @HttpCode(HttpStatus.OK)
  @RequirePlatformRoles('super_admin', 'support')
  @ApiOperation({ summary: 'Admin: take the content down for good, or keep it' })
  @ApiOkResponse({ type: AdminContentReportDetailDto })
  @ApiConflictResponse({ description: 'report_already_resolved' })
  resolve(
    @Param('reportId', new ParseUUIDPipe()) reportId: string,
    @Body() body: ResolveContentReportDto,
  ): Promise<AdminContentReportDetailDto> {
    return this.reports.resolve(reportId, body);
  }
}

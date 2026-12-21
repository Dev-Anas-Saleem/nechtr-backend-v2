import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';

import { RequirePermissions } from '../authz/decorators.js';
import { ChecklistTemplatesService } from './checklist-templates.service.js';
import { InstallJobsService } from './install-jobs.service.js';
import {
  CancelInstallJobDto,
  ChecklistTemplateDto,
  CompleteInstallJobDto,
  CreateAsBuiltChangeDto,
  CreateChecklistItemDto,
  CreateChecklistTemplateDto,
  CreateInstallJobDto,
  CreateInstallPhotoDto,
  CreateMaterialDto,
  InstallJobDto,
  InstallJobPageDto,
  InstallJobQueryDto,
  InstallPhotoDto,
  InstallPhotoUploadDto,
  ScheduleInstallDayDto,
  UpdateChecklistItemDto,
  UpdateChecklistTemplateDto,
  UpdateInstallJobDto,
} from './installs.dto.js';

const JOB_ID = 'installJobId';
const NOT_ON_CREW = 'not_on_crew: installers work only the jobs they are crew on';

@ApiTags('installs')
@Controller({ version: '1' })
export class InstallJobsController {
  constructor(private readonly jobs: InstallJobsService) {}

  // ---- Planning (office) ----

  @Post('projects/:projectId/install-jobs')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('install.manage')
  @ApiOperation({
    summary: "Make the project's install job: crew, and a checklist copied from a template",
  })
  @ApiCreatedResponse({ type: InstallJobDto })
  @ApiConflictResponse({ description: 'install_job_exists, id_conflict' })
  @ApiUnprocessableEntityResponse({ description: 'not_a_member' })
  create(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() body: CreateInstallJobDto,
  ): Promise<InstallJobDto> {
    return this.jobs.create(projectId, body);
  }

  @Get('projects/:projectId/install-jobs')
  @RequirePermissions('install.read')
  @ApiOperation({ summary: "A project's install jobs (one live, plus any cancelled)" })
  @ApiOkResponse({ type: [InstallJobDto] })
  listForProject(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
  ): Promise<InstallJobDto[]> {
    return this.jobs.listForProject(projectId);
  }

  @Get('install-jobs')
  @RequirePermissions('install.read')
  @ApiOperation({ summary: "The company's install jobs; mine=true for a crew member's own" })
  @ApiOkResponse({ type: InstallJobPageDto })
  list(@Query() query: InstallJobQueryDto): Promise<InstallJobPageDto> {
    return this.jobs.list(query);
  }

  @Get(`install-jobs/:${JOB_ID}`)
  @RequirePermissions('install.read')
  @ApiOperation({
    summary: 'One install job: crew, days, checklist, photos, materials, as-built, order status',
  })
  @ApiOkResponse({ type: InstallJobDto })
  @ApiNotFoundResponse({ description: 'install_job_not_found' })
  get(@Param(JOB_ID, new ParseUUIDPipe()) id: string): Promise<InstallJobDto> {
    return this.jobs.get(id);
  }

  @Patch(`install-jobs/:${JOB_ID}`)
  @RequirePermissions('install.manage')
  @ApiOperation({ summary: 'Rename, note, or change the crew and its lead (audited)' })
  @ApiOkResponse({ type: InstallJobDto })
  @ApiConflictResponse({ description: 'version_conflict, install_job_completed' })
  update(
    @Param(JOB_ID, new ParseUUIDPipe()) id: string,
    @Body() body: UpdateInstallJobDto,
  ): Promise<InstallJobDto> {
    return this.jobs.update(id, body);
  }

  @Post(`install-jobs/:${JOB_ID}/days`)
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('install.manage', 'schedule.edit')
  @ApiOperation({
    summary: 'Book an install day for the crew (conflict-checked; the client is told)',
  })
  @ApiCreatedResponse({ type: InstallJobDto })
  @ApiConflictResponse({ description: 'schedule_conflict, install_job_completed' })
  scheduleDay(
    @Param(JOB_ID, new ParseUUIDPipe()) id: string,
    @Body() body: ScheduleInstallDayDto,
  ): Promise<InstallJobDto> {
    return this.jobs.scheduleDay(id, body);
  }

  @Post(`install-jobs/:${JOB_ID}/cancel`)
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('install.manage')
  @ApiOperation({ summary: 'Call the install off (audited). Its days stay on the calendar.' })
  @ApiOkResponse({ type: InstallJobDto })
  @ApiConflictResponse({ description: 'version_conflict, install_job_completed' })
  cancel(
    @Param(JOB_ID, new ParseUUIDPipe()) id: string,
    @Body() body: CancelInstallJobDto,
  ): Promise<InstallJobDto> {
    return this.jobs.cancel(id, body);
  }

  // ---- On site (crew) ----

  @Post(`install-jobs/:${JOB_ID}/start`)
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('install.work')
  @ApiOperation({ summary: 'The crew is on site (the first thing they record does this too)' })
  @ApiOkResponse({ type: InstallJobDto })
  @ApiForbiddenResponse({ description: NOT_ON_CREW })
  start(@Param(JOB_ID, new ParseUUIDPipe()) id: string): Promise<InstallJobDto> {
    return this.jobs.start(id);
  }

  @Post(`install-jobs/:${JOB_ID}/checklist`)
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('install.work')
  @ApiOperation({ summary: 'Add a step to this job’s checklist' })
  @ApiCreatedResponse({ type: InstallJobDto })
  @ApiForbiddenResponse({ description: NOT_ON_CREW })
  addChecklistItem(
    @Param(JOB_ID, new ParseUUIDPipe()) id: string,
    @Body() body: CreateChecklistItemDto,
  ): Promise<InstallJobDto> {
    return this.jobs.addChecklistItem(id, body);
  }

  @Patch(`install-jobs/:${JOB_ID}/checklist/:itemId`)
  @RequirePermissions('install.work')
  @ApiOperation({ summary: 'Tick or untick a step, or note on it (audited)' })
  @ApiOkResponse({ type: InstallJobDto })
  @ApiForbiddenResponse({ description: NOT_ON_CREW })
  updateChecklistItem(
    @Param(JOB_ID, new ParseUUIDPipe()) id: string,
    @Param('itemId', new ParseUUIDPipe()) itemId: string,
    @Body() body: UpdateChecklistItemDto,
  ): Promise<InstallJobDto> {
    return this.jobs.updateChecklistItem(id, itemId, body);
  }

  @Post(`install-jobs/:${JOB_ID}/photos`)
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('install.work')
  @ApiOperation({
    summary: 'Start a photo upload (before, during, after, or at night with the lights on)',
    description: 'PUT the bytes to upload.url with upload.headers, then call complete.',
  })
  @ApiCreatedResponse({ type: InstallPhotoUploadDto })
  @ApiForbiddenResponse({ description: NOT_ON_CREW })
  createPhoto(
    @Param(JOB_ID, new ParseUUIDPipe()) id: string,
    @Body() body: CreateInstallPhotoDto,
  ): Promise<InstallPhotoUploadDto> {
    return this.jobs.createPhoto(id, body);
  }

  @Post(`install-jobs/:${JOB_ID}/photos/:photoId/complete`)
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('install.work')
  @ApiOperation({ summary: 'Confirm a photo arrived in storage' })
  @ApiOkResponse({ type: InstallPhotoDto })
  @ApiConflictResponse({ description: 'upload_missing, upload_closed' })
  completePhoto(
    @Param(JOB_ID, new ParseUUIDPipe()) id: string,
    @Param('photoId', new ParseUUIDPipe()) photoId: string,
  ): Promise<InstallPhotoDto> {
    return this.jobs.completePhoto(id, photoId);
  }

  @Post(`install-jobs/:${JOB_ID}/materials`)
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('install.work')
  @ApiOperation({ summary: 'Record material used (catalog or custom; feet for wire)' })
  @ApiCreatedResponse({ type: InstallJobDto })
  @ApiUnprocessableEntityResponse({ description: 'material_invalid' })
  addMaterial(
    @Param(JOB_ID, new ParseUUIDPipe()) id: string,
    @Body() body: CreateMaterialDto,
  ): Promise<InstallJobDto> {
    return this.jobs.addMaterial(id, body);
  }

  @Delete(`install-jobs/:${JOB_ID}/materials/:materialId`)
  @RequirePermissions('install.work')
  @ApiOperation({ summary: 'Take a material off (recorded by mistake)' })
  @ApiOkResponse({ type: InstallJobDto })
  removeMaterial(
    @Param(JOB_ID, new ParseUUIDPipe()) id: string,
    @Param('materialId', new ParseUUIDPipe()) materialId: string,
  ): Promise<InstallJobDto> {
    return this.jobs.removeMaterial(id, materialId);
  }

  @Post(`install-jobs/:${JOB_ID}/as-built`)
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('install.work')
  @ApiOperation({
    summary: 'Record a change from the plan (added, moved, removed, replaced)',
    description:
      'Written into the lighting plan straight away when the project has one, so the as-built plan in the handover pack shows what is really in the ground.',
  })
  @ApiCreatedResponse({ type: InstallJobDto })
  @ApiNotFoundResponse({ description: 'plan_fixture_not_found' })
  @ApiUnprocessableEntityResponse({
    description: 'as_built_invalid, as_built_position_required, fixture_unavailable',
  })
  recordAsBuilt(
    @Param(JOB_ID, new ParseUUIDPipe()) id: string,
    @Body() body: CreateAsBuiltChangeDto,
  ): Promise<InstallJobDto> {
    return this.jobs.recordAsBuilt(id, body);
  }

  @Post(`install-jobs/:${JOB_ID}/complete`)
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('install.work')
  @ApiOperation({
    summary: 'Finish the install: every required step ticked; the project moves to installed',
  })
  @ApiOkResponse({ type: InstallJobDto })
  @ApiConflictResponse({ description: 'version_conflict, checklist_incomplete' })
  complete(
    @Param(JOB_ID, new ParseUUIDPipe()) id: string,
    @Body() body: CompleteInstallJobDto,
  ): Promise<InstallJobDto> {
    return this.jobs.complete(id, body);
  }
}

@ApiTags('installs')
@Controller({ path: 'checklist-templates', version: '1' })
export class ChecklistTemplatesController {
  constructor(private readonly templates: ChecklistTemplatesService) {}

  @Get()
  @RequirePermissions('install.read')
  @ApiOperation({
    summary: "The company's install checklists (Nechtr's built-in one until it has its own)",
  })
  @ApiOkResponse({ type: [ChecklistTemplateDto] })
  list(): Promise<ChecklistTemplateDto[]> {
    return this.templates.list();
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('company.settings.edit')
  @ApiOperation({ summary: 'Write an install checklist (audited)' })
  @ApiCreatedResponse({ type: ChecklistTemplateDto })
  create(@Body() body: CreateChecklistTemplateDto): Promise<ChecklistTemplateDto> {
    return this.templates.create(body);
  }

  @Patch(':templateId')
  @RequirePermissions('company.settings.edit')
  @ApiOperation({ summary: 'Change a checklist; jobs already made keep their copy' })
  @ApiOkResponse({ type: ChecklistTemplateDto })
  @ApiConflictResponse({ description: 'version_conflict' })
  update(
    @Param('templateId', new ParseUUIDPipe()) id: string,
    @Body() body: UpdateChecklistTemplateDto,
  ): Promise<ChecklistTemplateDto> {
    return this.templates.update(id, body);
  }

  @Delete(':templateId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('company.settings.edit')
  @ApiOperation({ summary: 'Delete a checklist; jobs already made keep their copy' })
  @ApiNoContentResponse()
  async remove(@Param('templateId', new ParseUUIDPipe()) id: string): Promise<void> {
    await this.templates.remove(id);
  }
}

import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';

import { AppError } from '../../common/errors/app-error.js';
import { RateLimiter } from '../../common/rate-limiter.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { Public, RequirePermissions } from '../authz/decorators.js';
import { PublicLinksController } from '../client-links/public-links.controller.js';
import { CalendarFeedDto, CalendarFeedStatusDto } from './appointments.dto.js';
import { CalendarFeedsService } from './calendar-feeds.service.js';

@ApiTags('scheduling')
@Controller({ path: 'calendar-feed', version: '1' })
export class CalendarFeedsController {
  constructor(private readonly feeds: CalendarFeedsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('schedule.read')
  @ApiOperation({
    summary: 'Make a calendar feed address of your appointments (the old one stops working)',
  })
  @ApiCreatedResponse({ type: CalendarFeedDto })
  create(): Promise<CalendarFeedDto> {
    return this.feeds.create();
  }

  @Get()
  @RequirePermissions('schedule.read')
  @ApiOperation({ summary: 'Whether you have a live calendar feed, and when it was last read' })
  @ApiOkResponse({ type: CalendarFeedStatusDto })
  status(): Promise<CalendarFeedStatusDto> {
    return this.feeds.status();
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('schedule.read')
  @ApiOperation({ summary: 'Turn your calendar feed off' })
  @ApiNoContentResponse()
  revoke(): Promise<void> {
    return this.feeds.revoke();
  }
}

/** What calendar apps fetch. No sign-in: the token in the address is the key. */
@ApiTags('public')
@Controller({ path: 'public/calendar', version: '1' })
export class PublicCalendarController {
  constructor(
    private readonly feeds: CalendarFeedsService,
    private readonly limiter: RateLimiter,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  @Get(':file')
  @Public()
  @ApiOperation({ summary: "A team member's appointments as an iCalendar feed (<token>.ics)" })
  @ApiProduces('text/calendar')
  @ApiOkResponse({ description: 'iCalendar text' })
  @ApiNotFoundResponse({ description: 'calendar_feed_not_found' })
  @ApiTooManyRequestsResponse({ description: 'rate_limited' })
  async feed(
    @Param('file') file: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    await PublicLinksController.limit(this.limiter, this.env, req);

    if (!file.endsWith('.ics')) {
      throw AppError.notFound('calendar_feed');
    }

    const body = await this.feeds.render(file.slice(0, -'.ics'.length));

    res
      .status(HttpStatus.OK)
      .type('text/calendar; charset=utf-8')
      .setHeader('Cache-Control', 'private, max-age=300')
      .send(body);
  }
}

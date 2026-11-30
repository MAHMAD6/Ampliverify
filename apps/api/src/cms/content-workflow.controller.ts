import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { IsBoolean, IsDateString, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { Request } from 'express';
import { CurrentActor } from '../common/decorators/current-actor.decorator';
import { AuthenticatedActor } from '../common/types/actor.type';
import { requestMeta } from '../common/types/request-meta.type';
import { ContentWorkflowService } from './content-workflow.service';

class ReviewDto {
  @IsBoolean() approve: boolean;
  @IsString() @MinLength(3) @MaxLength(2000) note: string;
}
class PublishDto {
  @IsOptional() @IsDateString() scheduledFor?: string | null;
}
class ReasonDto {
  @IsString() @MinLength(5) @MaxLength(2000) reason: string;
}
class HoldDto {
  @IsBoolean() hold: boolean;
  @IsString() @MinLength(5) @MaxLength(2000) reason: string;
}

/** Content revisions (review queue, scheduling, history) and Trash & Recovery (V12 WP5). */
@Controller('admin')
export class ContentWorkflowController {
  constructor(private readonly workflow: ContentWorkflowService) {}

  @Get('content-revisions')
  list(@CurrentActor() a: AuthenticatedActor, @Query('state') state?: string, @Query('kind') kind?: string, @Query('contentId') contentId?: string) {
    return this.workflow.list(a.userId, { state, kind, contentId });
  }

  @Get('content-revisions/:id')
  get(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.workflow.get(a.userId, id);
  }

  @Post('content-revisions/:id/submit')
  submit(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.workflow.submit(a.userId, id, requestMeta(req));
  }

  @Post('content-revisions/:id/review')
  review(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReviewDto, @Req() req: Request) {
    return this.workflow.review(a.userId, id, dto.approve, dto.note, requestMeta(req));
  }

  @Post('content-revisions/:id/publish')
  publish(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PublishDto, @Req() req: Request) {
    return this.workflow.publish(a.userId, id, dto.scheduledFor, requestMeta(req));
  }

  @Post('content-revisions/:id/restore')
  restoreRevision(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.workflow.restoreRevision(a.userId, id, requestMeta(req));
  }

  @Post('content-revisions/:id/discard')
  discard(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.workflow.discard(a.userId, id, requestMeta(req));
  }

  @Get('content-trash')
  trash(@CurrentActor() a: AuthenticatedActor, @Query('kind') kind?: string, @Query('state') state?: string) {
    return this.workflow.trash(a.userId, { kind, state });
  }

  @Post('content-trash/:id/restore')
  restore(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.workflow.restore(a.userId, id, requestMeta(req));
  }

  @Post('content-trash/:id/legal-hold')
  hold(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: HoldDto, @Req() req: Request) {
    return this.workflow.setLegalHold(a.userId, id, dto.hold, dto.reason, requestMeta(req));
  }

  @Post('content-trash/:id/purge-request')
  requestPurge(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto, @Req() req: Request) {
    return this.workflow.requestPurge(a.userId, id, dto.reason, requestMeta(req));
  }

  @Post('content-trash/:id/purge')
  purge(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.workflow.purge(a, id, requestMeta(req));
  }
}

import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AnnouncementStatus, SuppressionScope, TemplatePurpose } from '@prisma/client';
import { IsBoolean, IsDateString, IsEmail, IsEnum, IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { Request } from 'express';
import { CurrentActor } from '../common/decorators/current-actor.decorator';
import { Public } from '../common/decorators/public.decorator';
import { AuthenticatedActor } from '../common/types/actor.type';
import { requestMeta } from '../common/types/request-meta.type';
import { ChatService } from './chat.service';
import { CommunicationsService } from './communications.service';

class UnsubscribeDto {
  @IsString() @MaxLength(400) e: string;
  @IsString() @MaxLength(100) s: string;
}
class SuppressionDto {
  @IsEmail() @MaxLength(254) email: string;
  @IsEnum(SuppressionScope) scope: SuppressionScope;
  @IsIn(['BOUNCE', 'COMPLAINT', 'MANUAL']) reason: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string | null;
}
class ReasonDto {
  @IsString() @MinLength(5) @MaxLength(1000) reason: string;
}
class TemplateDto {
  @IsString() @MinLength(2) @MaxLength(62) key: string;
  @IsString() @MinLength(2) @MaxLength(120) name: string;
  @IsEnum(TemplatePurpose) purpose: TemplatePurpose;
  @IsString() @MinLength(2) @MaxLength(200) subject: string;
  @IsString() @MinLength(10) @MaxLength(50_000) body: string;
}
class DecisionDto {
  @IsBoolean() approve: boolean;
  @IsString() @MinLength(5) @MaxLength(2000) note: string;
}
class CampaignDto {
  @IsString() @MinLength(2) @MaxLength(160) name: string;
  @IsUUID() templateId: string;
  @IsIn(['NEWSLETTER']) audience: string;
}
class AnnouncementDto {
  @IsString() @MinLength(2) @MaxLength(160) title: string;
  @IsString() @MinLength(2) @MaxLength(2000) body: string;
  @IsOptional() @IsIn(['ALL', 'CUSTOMERS', 'SELLERS']) audience?: string;
  @IsOptional() @IsIn(['INFO', 'WARNING', 'MAINTENANCE']) tone?: string;
  @IsOptional() @IsDateString() startsAt?: string | null;
  @IsOptional() @IsDateString() endsAt?: string | null;
}
class AnnouncementStatusDto {
  @IsEnum(AnnouncementStatus) status: AnnouncementStatus;
}
class StartChatDto {
  @IsString() @MinLength(2) @MaxLength(200) subject: string;
  @IsString() @MinLength(1) @MaxLength(4000) message: string;
}
class ChatMessageDto {
  @IsString() @MinLength(1) @MaxLength(4000) body: string;
}
class DirectMessageDto {
  @IsUUID() userId: string;
  @IsString() @MinLength(2) @MaxLength(200) subject: string;
  @IsString() @MinLength(1) @MaxLength(4000) message: string;
}
class AssignDto {
  @IsOptional() @IsUUID() userId?: string | null;
}

@Controller()
export class CommunicationsController {
  constructor(
    private readonly comms: CommunicationsService,
    private readonly chat: ChatService,
  ) {}

  // ── Public ──────────────────────────────────────────────────────────────

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('public/email/unsubscribe')
  unsubscribe(@Body() dto: UnsubscribeDto) {
    return this.comms.unsubscribe(dto.e, dto.s);
  }

  // ── Signed-in users ─────────────────────────────────────────────────────

  @Get('user/announcements')
  announcementsForMe(@CurrentActor() a: AuthenticatedActor) {
    return this.comms.activeAnnouncements(a.userId);
  }

  @Get('user/chats')
  myChats(@CurrentActor() a: AuthenticatedActor) {
    return this.chat.mine(a.userId);
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('user/chats')
  startChat(@CurrentActor() a: AuthenticatedActor, @Body() dto: StartChatDto) {
    return this.chat.start(a.userId, dto.subject, dto.message);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('user/chats/ticket')
  ticket(@CurrentActor() a: AuthenticatedActor) {
    return this.chat.issueTicket(a.userId);
  }

  @Get('user/chats/:id')
  async myChat(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.chat.conversation({ userId: a.userId, staff: false }, id);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('user/chats/:id/messages')
  postMine(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ChatMessageDto) {
    return this.chat.post({ userId: a.userId, staff: false }, id, dto.body);
  }

  @Post('user/chats/:id/close')
  closeMine(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.chat.close({ userId: a.userId, staff: false }, id);
  }

  // ── Live chat (agents) ──────────────────────────────────────────────────

  @Get('admin/chats')
  inbox(@CurrentActor() a: AuthenticatedActor, @Query('status') status?: string) {
    return this.chat.inbox(a.userId, status);
  }

  @Post('admin/chats')
  directMessage(@CurrentActor() a: AuthenticatedActor, @Body() dto: DirectMessageDto) {
    return this.chat.staffStart(a.userId, dto.userId, dto.subject, dto.message);
  }

  @Get('admin/chats/:id')
  conversation(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.chat.staffConversation(a.userId, id);
  }

  @Post('admin/chats/:id/messages')
  reply(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ChatMessageDto) {
    return this.chat.staffPost(a.userId, id, dto.body);
  }

  @Post('admin/chats/:id/assign')
  assign(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AssignDto) {
    return this.chat.assign(a.userId, id, dto.userId === undefined ? a.userId : dto.userId);
  }

  @Post('admin/chats/:id/close')
  async close(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.chat.close(await this.chat.actor(a.userId), id);
  }

  // ── Communications (admin) ──────────────────────────────────────────────

  @Get('admin/comms/suppressions')
  suppressions(@CurrentActor() a: AuthenticatedActor, @Query('q') q?: string) {
    return this.comms.suppressions(a.userId, q);
  }

  @Post('admin/comms/suppressions')
  addSuppression(@CurrentActor() a: AuthenticatedActor, @Body() dto: SuppressionDto, @Req() req: Request) {
    return this.comms.addSuppression(a.userId, dto, requestMeta(req));
  }

  @Delete('admin/comms/suppressions/:id')
  removeSuppression(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto, @Req() req: Request) {
    return this.comms.removeSuppression(a.userId, id, dto.reason, requestMeta(req));
  }

  @Get('admin/comms/templates')
  templates(@CurrentActor() a: AuthenticatedActor) {
    return this.comms.templates(a.userId);
  }

  @Post('admin/comms/templates')
  requestTemplate(@CurrentActor() a: AuthenticatedActor, @Body() dto: TemplateDto, @Req() req: Request) {
    return this.comms.requestTemplate(a.userId, dto, requestMeta(req));
  }

  @Post('admin/comms/templates/:id/decision')
  decideTemplate(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DecisionDto, @Req() req: Request) {
    return this.comms.decideTemplate(a.userId, id, dto.approve, dto.note, requestMeta(req));
  }

  @Get('admin/comms/campaigns')
  campaigns(@CurrentActor() a: AuthenticatedActor) {
    return this.comms.campaigns(a.userId);
  }

  @Post('admin/comms/campaigns')
  createCampaign(@CurrentActor() a: AuthenticatedActor, @Body() dto: CampaignDto, @Req() req: Request) {
    return this.comms.createCampaign(a.userId, dto, requestMeta(req));
  }

  @Post('admin/comms/campaigns/:id/decision')
  decideCampaign(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DecisionDto, @Req() req: Request) {
    return this.comms.decideCampaign(a.userId, id, dto.approve, dto.note, requestMeta(req));
  }

  @Post('admin/comms/campaigns/:id/cancel')
  cancelCampaign(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.comms.cancelCampaign(a.userId, id, requestMeta(req));
  }

  @Get('admin/comms/delivery')
  delivery(@CurrentActor() a: AuthenticatedActor) {
    return this.comms.deliveryReport(a.userId);
  }

  @Get('admin/comms/announcements')
  announcements(@CurrentActor() a: AuthenticatedActor) {
    return this.comms.announcements(a.userId);
  }

  @Post('admin/comms/announcements')
  createAnnouncement(@CurrentActor() a: AuthenticatedActor, @Body() dto: AnnouncementDto, @Req() req: Request) {
    return this.comms.createAnnouncement(a.userId, dto, requestMeta(req));
  }

  @Post('admin/comms/announcements/:id/status')
  announcementStatus(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AnnouncementStatusDto, @Req() req: Request) {
    return this.comms.setAnnouncementStatus(a.userId, id, dto.status, requestMeta(req));
  }
}

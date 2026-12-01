import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { RestrictionAction, RestrictionScope } from '@prisma/client';
import { IsEmail, IsEnum, IsIn, IsISO8601, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { Request } from 'express';
import { CurrentActor } from '../common/decorators/current-actor.decorator';
import { AuthenticatedActor } from '../common/types/actor.type';
import { requestMeta } from '../common/types/request-meta.type';
import { ModerationService } from './moderation.service';
import { Customer360Service } from './customer360.service';
import { ApprovalsService } from './approvals.service';
import { SuperAdminAccessService } from './super-admin-access.service';
import { AdminInvitationsService } from './admin-invitations.service';
import { assertStepUp } from '../common/utils/step-up';

class InvitationDto {
  @IsEmail() @MaxLength(254) email: string;
  @IsUUID() roleId: string;
  @IsString() @MinLength(5) @MaxLength(1000) note: string;
}
class InvitationTokenDto {
  @IsString() @MinLength(20) @MaxLength(100) token: string;
}

class ModerationActionDto {
  @IsEnum(RestrictionScope) scope: RestrictionScope;
  @IsEnum(RestrictionAction) action: RestrictionAction;
  @IsString() @MinLength(5) @MaxLength(2000) reason: string;
  @IsOptional() @IsIn(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']) severity?: string;
  @IsOptional() @IsString() @MaxLength(100) caseId?: string;
  @IsOptional() @IsString() @MaxLength(500) evidenceRef?: string;
  @IsOptional() @IsISO8601() expiresAt?: string;
  @IsString() @MinLength(8) @MaxLength(120) idempotencyKey: string;
}

class ReasonDto {
  @IsString() @MinLength(5) @MaxLength(2000) reason: string;
}

class AppealDto {
  @IsUUID() restrictionId: string;
  @IsString() @MinLength(20) @MaxLength(4000) message: string;
}

class AppealDecisionDto {
  @IsIn(['UPHELD', 'OVERTURNED']) decision: 'UPHELD' | 'OVERTURNED';
  @IsString() @MinLength(5) @MaxLength(2000) note: string;
}

class SuperAdminRequestDto {
  @IsUUID() userId: string;
  @IsString() @MinLength(10) @MaxLength(2000) reason: string;
}

class SuperAdminDecisionDto {
  @IsIn(['APPROVE', 'REJECT']) decision: 'APPROVE' | 'REJECT';
  @IsString() @MinLength(5) @MaxLength(2000) note: string;
}

/** Super Admin governance: moderation, appeals, Customer 360, approvals, Super Admin grants. */
@Controller('admin')
export class GovernanceAdminController {
  constructor(
    private readonly moderation: ModerationService,
    private readonly c360: Customer360Service,
    private readonly approvals: ApprovalsService,
    private readonly superAdmins: SuperAdminAccessService,
    private readonly invitations: AdminInvitationsService,
  ) {}

  @Get('moderation/restrictions')
  restrictions(@CurrentActor() actor: AuthenticatedActor, @Query('state') state?: string, @Query('scope') scope?: string, @Query('action') action?: string, @Query('userId') userId?: string, @Query('q') q?: string) {
    return this.moderation.list(actor.userId, { state, scope, action, userId, q });
  }

  @Post('users/:id/moderation-actions')
  act(@CurrentActor() actor: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ModerationActionDto, @Req() req: Request) {
    return this.moderation.act(actor, id, dto, requestMeta(req));
  }

  @Post('moderation/restrictions/:id/lift')
  @HttpCode(200)
  lift(@CurrentActor() actor: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto, @Req() req: Request) {
    return this.moderation.lift(actor, id, dto.reason, requestMeta(req));
  }

  @Get('moderation/appeals')
  appeals(@CurrentActor() actor: AuthenticatedActor, @Query('status') status?: string) {
    return this.moderation.appeals(actor.userId, status);
  }

  @Post('moderation/appeals/:id/decision')
  @HttpCode(200)
  decideAppeal(@CurrentActor() actor: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AppealDecisionDto, @Req() req: Request) {
    return this.moderation.decideAppeal(actor, id, dto.decision, dto.note, requestMeta(req));
  }

  @Get('customers/:id/360')
  customer360(@CurrentActor() actor: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.c360.profile(actor.userId, id, requestMeta(req));
  }

  @Get('approvals')
  approvalInbox(@CurrentActor() actor: AuthenticatedActor) {
    return this.approvals.inbox(actor.userId);
  }

  @Get('super-admins')
  superAdminOverview(@CurrentActor() actor: AuthenticatedActor) {
    return this.superAdmins.overview(actor.userId);
  }

  @Post('super-admins/requests')
  requestSuperAdmin(@CurrentActor() actor: AuthenticatedActor, @Body() dto: SuperAdminRequestDto, @Req() req: Request) {
    return this.superAdmins.request(actor, dto.userId, dto.reason, requestMeta(req));
  }

  @Get('admin-invitations')
  listInvitations(@CurrentActor() actor: AuthenticatedActor) {
    return this.invitations.list(actor.userId);
  }

  @Post('admin-invitations')
  invite(@CurrentActor() actor: AuthenticatedActor, @Body() dto: InvitationDto, @Req() req: Request) {
    // Platform privilege grants need recent MFA (V4 guide section 4).
    assertStepUp(actor);
    return this.invitations.invite(actor.userId, dto, requestMeta(req));
  }

  @Post('admin-invitations/:id/revoke')
  @HttpCode(200)
  revokeInvitation(@CurrentActor() actor: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.invitations.revoke(actor.userId, id, requestMeta(req));
  }

  @Post('super-admins/requests/:id/decision')
  @HttpCode(200)
  decideSuperAdmin(@CurrentActor() actor: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SuperAdminDecisionDto, @Req() req: Request) {
    return this.superAdmins.decide(actor, id, dto.decision, dto.note, requestMeta(req));
  }
}

/** The signed-in customer's own restrictions and appeals. Reachable even while a system restriction is active. */
@Controller('user/account')
export class AccountRestrictionsController {
  constructor(private readonly moderation: ModerationService) {}

  @Get('restrictions')
  mine(@CurrentActor() actor: AuthenticatedActor) {
    return this.moderation.mine(actor.userId);
  }

  @Post('appeals')
  appeal(@CurrentActor() actor: AuthenticatedActor, @Body() dto: AppealDto, @Req() req: Request) {
    return this.moderation.appeal(actor.userId, dto.restrictionId, dto.message, requestMeta(req));
  }
}

/** The signed-in invitee previews and accepts an administrator invitation. */
@Controller('user/admin-invitations')
export class AdminInvitationAcceptController {
  constructor(private readonly invitations: AdminInvitationsService) {}

  @Post('preview')
  @HttpCode(200)
  preview(@CurrentActor() actor: AuthenticatedActor, @Body() dto: InvitationTokenDto) {
    return this.invitations.preview(actor.userId, dto.token);
  }

  @Post('accept')
  @HttpCode(200)
  accept(@CurrentActor() actor: AuthenticatedActor, @Body() dto: InvitationTokenDto, @Req() req: Request) {
    return this.invitations.accept(actor.userId, dto.token, requestMeta(req));
  }
}

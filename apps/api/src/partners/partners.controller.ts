import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { PartnerKind } from '@prisma/client';
import { Throttle } from '@nestjs/throttler';
import { IsBoolean, IsEnum, IsIn, IsInt, IsOptional, IsString, IsUrl, Length, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { Request } from 'express';
import { CurrentActor } from '../common/decorators/current-actor.decorator';
import { AuthenticatedActor } from '../common/types/actor.type';
import { requestMeta } from '../common/types/request-meta.type';
import { PartnersService } from './partners.service';

class ApplyDto {
  @IsEnum(PartnerKind) kind: PartnerKind;
  @IsString() @MinLength(2) @MaxLength(120) displayName: string;
  @IsOptional() @IsUrl({ require_protocol: true }) @MaxLength(300) website?: string | null;
  @Matches(/^[A-Za-z]{2}$/) country: string;
  @IsOptional() @IsString() @MaxLength(2000) note?: string | null;
}

class AttributeDto {
  @IsString() @Length(4, 20) code: string;
}

class DecisionDto {
  @IsIn(['APPROVE', 'REJECT', 'SUSPEND']) decision: 'APPROVE' | 'REJECT' | 'SUSPEND';
  @IsString() @MinLength(5) @MaxLength(2000) note: string;
  @IsOptional() @IsString() @MaxLength(200) agreementRef?: string;
  @IsOptional() @IsString() @MaxLength(40) agreementVersion?: string;
}

class ProgramDto {
  @IsEnum(PartnerKind) kind: PartnerKind;
  @IsString() @MinLength(2) @MaxLength(120) name: string;
  @IsInt() @Min(0) @Max(5000) rateBps: number;
  @IsOptional() @IsInt() @Min(1) @Max(60) durationMonths?: number | null;
  @IsInt() @Min(0) @Max(180) holdDays: number;
  @IsOptional() @IsInt() @Min(0) payoutThresholdMinor?: number | null;
  @Matches(/^[A-Za-z]{3}$/) currency: string;
  @IsString() @MinLength(5) @MaxLength(2000) note: string;
}

class ProgramDecisionDto {
  @IsBoolean() approve: boolean;
  @IsString() @MinLength(5) @MaxLength(2000) note: string;
}

class ReverseDto {
  @IsString() @MinLength(5) @MaxLength(500) reason: string;
}

/** Customer side: apply, see status and earnings, link attribution, payout requests. */
@Controller('user/partners')
export class PartnersController {
  constructor(private readonly partners: PartnersService) {}

  @Get('me')
  me(@CurrentActor() a: AuthenticatedActor) {
    return this.partners.mine(a.userId);
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('apply')
  apply(@CurrentActor() a: AuthenticatedActor, @Body() dto: ApplyDto) {
    return this.partners.apply(a.userId, dto);
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('attribution')
  attribute(@CurrentActor() a: AuthenticatedActor, @Body() dto: AttributeDto) {
    return this.partners.attribute(a.userId, dto.code);
  }

  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @Post('payouts')
  payout(@CurrentActor() a: AuthenticatedActor) {
    return this.partners.requestPayout(a.userId);
  }
}

/** Partnerships & Affiliates (V12 admin group). */
@Controller('admin/partners')
export class PartnersAdminController {
  constructor(private readonly partners: PartnersService) {}

  @Get()
  directory(@CurrentActor() a: AuthenticatedActor, @Query('status') status?: string) {
    return this.partners.directory(a.userId, status);
  }

  @Post(':id/decision')
  decide(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DecisionDto, @Req() req: Request) {
    return this.partners.decide(a, id, dto, requestMeta(req));
  }

  @Get('programs')
  programs(@CurrentActor() a: AuthenticatedActor) {
    return this.partners.programs(a.userId);
  }

  @Post('programs')
  requestProgram(@CurrentActor() a: AuthenticatedActor, @Body() dto: ProgramDto, @Req() req: Request) {
    return this.partners.requestProgram(a, dto, requestMeta(req));
  }

  @Post('programs/:id/decision')
  decideProgram(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ProgramDecisionDto, @Req() req: Request) {
    return this.partners.decideProgram(a, id, dto.approve, dto.note, requestMeta(req));
  }

  @Get('ledger')
  ledger(@CurrentActor() a: AuthenticatedActor, @Query('partnerId') partnerId?: string, @Query('type') type?: string) {
    return this.partners.ledger(a.userId, { partnerId, type });
  }

  @Post('ledger/:id/reverse')
  reverse(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReverseDto, @Req() req: Request) {
    return this.partners.reverse(a, id, dto.reason, requestMeta(req));
  }

  @Get('report')
  report(@CurrentActor() a: AuthenticatedActor) {
    return this.partners.report(a.userId);
  }
}

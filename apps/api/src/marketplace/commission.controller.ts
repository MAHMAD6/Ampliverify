import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { CommissionRuleScope } from '@prisma/client';
import { IsBoolean, IsEnum, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Length, Max, MaxLength, Min, MinLength } from 'class-validator';
import { Request } from 'express';
import { CurrentActor } from '../common/decorators/current-actor.decorator';
import { AuthenticatedActor } from '../common/types/actor.type';
import { requestMeta } from '../common/types/request-meta.type';
import { CommissionService } from './commission.service';

class RuleDto {
  @IsEnum(CommissionRuleScope) scope: CommissionRuleScope;
  @IsOptional() @IsString() @MaxLength(120) targetKey?: string | null;
  @IsInt() @Min(0) @Max(5000) rateBps: number;
  @IsOptional() @IsInt() @Min(0) @Max(5000) minAffiliateBps?: number | null;
  @IsOptional() @IsISO8601() effectiveFrom?: string | null;
  @IsOptional() @IsISO8601() effectiveTo?: string | null;
  @IsOptional() @IsString() @MaxLength(200) agreementRef?: string | null;
  @IsString() @MinLength(5) @MaxLength(2000) note: string;
}

class DecisionDto {
  @IsBoolean() approve: boolean;
  @IsString() @MinLength(5) @MaxLength(2000) note: string;
}

class CalculateDto {
  @IsOptional() @IsUUID() listingId?: string;
  @IsOptional() @IsUUID() sellerId?: string;
  @IsOptional() @IsString() @MaxLength(80) category?: string;
  @IsInt() @Min(0) priceMinor: number;
  @IsOptional() @IsString() @Length(3, 3) currency?: string;
}

/** Commission & Payout Policy, System/Category/Product commission and the Commission Calculator (V12 Marketplace Management). */
@Controller('admin/marketplace/commission')
export class CommissionAdminController {
  constructor(private readonly commission: CommissionService) {}

  @Get('rules')
  rules(@CurrentActor() a: AuthenticatedActor, @Query('scope') scope?: string, @Query('status') status?: string) {
    return this.commission.list(a.userId, { scope, status });
  }

  @Post('rules')
  request(@CurrentActor() a: AuthenticatedActor, @Body() dto: RuleDto, @Req() req: Request) {
    return this.commission.request(a, dto, requestMeta(req));
  }

  @Post('rules/:id/decision')
  decide(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DecisionDto, @Req() req: Request) {
    return this.commission.decide(a, id, dto.approve, dto.note, requestMeta(req));
  }

  @Post('calculate')
  calculate(@CurrentActor() a: AuthenticatedActor, @Body() dto: CalculateDto) {
    return this.commission.calculate(a.userId, dto);
  }
}

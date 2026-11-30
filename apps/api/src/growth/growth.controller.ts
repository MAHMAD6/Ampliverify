import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { PromoDuration } from '@prisma/client';
import { IsBoolean, IsDateString, IsEnum, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { Request } from 'express';
import { CurrentActor } from '../common/decorators/current-actor.decorator';
import { AuthenticatedActor } from '../common/types/actor.type';
import { requestMeta } from '../common/types/request-meta.type';
import { GrowthService } from './growth.service';

class PromoDto {
  @IsString() @Matches(/^[A-Za-z0-9][A-Za-z0-9_-]{2,39}$/) code: string;
  @IsString() @MinLength(2) @MaxLength(120) name: string;
  @IsOptional() @IsInt() @Min(1) @Max(10_000) percentOffBps?: number | null;
  @IsOptional() @IsInt() @Min(1) amountOffMinor?: number | null;
  @IsOptional() @IsString() @Matches(/^[A-Za-z]{3}$/) currency?: string | null;
  @IsEnum(PromoDuration) duration: PromoDuration;
  @IsOptional() @IsInt() @Min(1) @Max(36) durationMonths?: number | null;
  @IsOptional() @IsInt() @Min(1) maxRedemptions?: number | null;
  @IsOptional() @IsDateString() expiresAt?: string | null;
  @IsOptional() @IsBoolean() firstTimeOnly?: boolean;
  @IsString() @MinLength(5) @MaxLength(2000) note: string;
}
class DecisionDto {
  @IsBoolean() approve: boolean;
  @IsString() @MinLength(5) @MaxLength(2000) note: string;
}
class ReasonDto {
  @IsString() @MinLength(5) @MaxLength(1000) reason: string;
}

@Controller('admin/growth')
export class GrowthController {
  constructor(private readonly growth: GrowthService) {}

  @Get('overview')
  overview(@CurrentActor() a: AuthenticatedActor) {
    return this.growth.overview(a.userId);
  }

  @Get('funnel')
  funnel(@CurrentActor() a: AuthenticatedActor, @Query('months') months?: string) {
    return this.growth.funnel(a.userId, Number(months ?? 6));
  }

  @Get('promos')
  promos(@CurrentActor() a: AuthenticatedActor) {
    return this.growth.promos(a.userId);
  }

  @Post('promos')
  requestPromo(@CurrentActor() a: AuthenticatedActor, @Body() dto: PromoDto, @Req() req: Request) {
    return this.growth.requestPromo(a.userId, dto, requestMeta(req));
  }

  @Post('promos/sync')
  sync(@CurrentActor() a: AuthenticatedActor) {
    return this.growth.syncRedemptions(a.userId);
  }

  @Post('promos/:id/decision')
  decide(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DecisionDto, @Req() req: Request) {
    return this.growth.decidePromo(a, id, dto.approve, dto.note, requestMeta(req));
  }

  @Post('promos/:id/deactivate')
  deactivate(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto, @Req() req: Request) {
    return this.growth.deactivatePromo(a.userId, id, dto.reason, requestMeta(req));
  }
}

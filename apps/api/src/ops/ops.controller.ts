import { Body, Controller, Get, Headers, Post, Put, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { BackupStatus, BudgetMode, DrillOutcome } from '@prisma/client';
import { IsDateString, IsEnum, IsIn, IsInt, IsOptional, IsString, IsUrl, IsUUID, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { Request } from 'express';
import { CurrentActor } from '../common/decorators/current-actor.decorator';
import { Public } from '../common/decorators/public.decorator';
import { AuthenticatedActor } from '../common/types/actor.type';
import { requestMeta } from '../common/types/request-meta.type';
import { BUDGET_PROVIDERS, OpsService } from './ops.service';

class BackupReportDto {
  @IsString() @Matches(/^[a-z0-9][a-z0-9_.-]{1,40}$/) kind: string;
  @IsEnum(BackupStatus) status: BackupStatus;
  @IsDateString() startedAt: string;
  @IsDateString() finishedAt: string;
  @IsOptional() @IsInt() @Min(0) sizeBytes?: number | null;
  @IsOptional() @IsString() @MaxLength(128) checksum?: string | null;
  @IsOptional() @IsString() @MaxLength(500) location?: string | null;
  @IsOptional() @IsString() @MaxLength(2000) error?: string | null;
  @IsOptional() @IsString() @MaxLength(120) host?: string | null;
}
class DrillDto {
  @IsOptional() @IsUUID() backupRunId?: string | null;
  @IsString() @MinLength(2) @MaxLength(60) environment: string;
  @IsDateString() startedAt: string;
  @IsDateString() restoredAt: string;
  @IsInt() @Min(0) @Max(525_600) rpoMinutes: number;
  @IsInt() @Min(0) @Max(525_600) rtoMinutes: number;
  @IsEnum(DrillOutcome) outcome: DrillOutcome;
  @IsString() @MinLength(10) @MaxLength(5000) checks: string;
  @IsOptional() @IsUrl({ require_protocol: true, protocols: ['https'] }) evidenceUrl?: string | null;
}
class BudgetDto {
  @IsIn(BUDGET_PROVIDERS as unknown as string[]) provider: string;
  @IsOptional() @IsInt() @Min(0) capMinor?: number | null;
  @IsOptional() @IsString() @Matches(/^[A-Za-z]{3}$/) currency?: string | null;
  @IsOptional() @IsInt() @Min(0) capUnits?: number | null;
  @IsEnum(BudgetMode) mode: BudgetMode;
  @IsString() @MinLength(5) @MaxLength(1000) note: string;
}

@Controller()
export class OpsController {
  constructor(private readonly ops: OpsService) {}

  /** Backup job report (machine-to-machine; X-Backup-Secret). */
  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('internal/ops/backups')
  report(@Headers('x-backup-secret') secret: string | undefined, @Body() dto: BackupReportDto) {
    return this.ops.reportBackup(secret, dto);
  }

  @Get('admin/ops/backups')
  backups(@CurrentActor() a: AuthenticatedActor) {
    return this.ops.backups(a.userId);
  }

  @Post('admin/ops/recovery-drills')
  drill(@CurrentActor() a: AuthenticatedActor, @Body() dto: DrillDto, @Req() req: Request) {
    return this.ops.recordDrill(a, dto, requestMeta(req));
  }

  @Get('admin/ops/budgets')
  budgets(@CurrentActor() a: AuthenticatedActor) {
    return this.ops.budgetList(a.userId);
  }

  @Put('admin/ops/budgets')
  setBudget(@CurrentActor() a: AuthenticatedActor, @Body() dto: BudgetDto, @Req() req: Request) {
    return this.ops.setBudget(a, dto, requestMeta(req));
  }

  @Get('admin/ops/storage')
  storage(@CurrentActor() a: AuthenticatedActor) {
    return this.ops.storageSettings(a.userId);
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('admin/ops/storage/test')
  testStorage(@CurrentActor() a: AuthenticatedActor, @Req() req: Request) {
    return this.ops.testStorage(a.userId, requestMeta(req));
  }

  @Get('admin/ops/integrations')
  integrations(@CurrentActor() a: AuthenticatedActor) {
    return this.ops.integrations(a.userId);
  }

  @Get('admin/ops/fraud')
  fraud(@CurrentActor() a: AuthenticatedActor) {
    return this.ops.fraudSignals(a.userId);
  }
}

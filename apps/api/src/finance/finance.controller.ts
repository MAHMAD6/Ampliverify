import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res } from '@nestjs/common';
import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { Request, Response } from 'express';
import { CurrentActor } from '../common/decorators/current-actor.decorator';
import { AuthenticatedActor } from '../common/types/actor.type';
import { requestMeta } from '../common/types/request-meta.type';
import { FinanceService } from './finance.service';
import { ReconciliationService } from './reconciliation.service';

class ReconcileDto {
  @IsOptional() @Matches(/^\d{4}-\d{2}$/) from?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}$/) to?: string;
}

class CaseUpdateDto {
  @IsIn(['INVESTIGATING', 'RESOLVED']) status: 'INVESTIGATING' | 'RESOLVED';
  @IsOptional() @IsString() @MaxLength(2000) note?: string;
}

/**
 * Revenue & Financial Management (V12 group 2). Reads need global
 * `billing.read`; exports need `finance.export`; reconciliation runs and
 * case decisions need `finance.reconcile`. Periods are `YYYY-MM` months.
 */
@Controller('admin/finance')
export class FinanceController {
  constructor(
    private readonly finance: FinanceService,
    private readonly recon: ReconciliationService,
  ) {}

  @Get('overview')
  overview(@CurrentActor() a: AuthenticatedActor, @Query('from') from?: string, @Query('to') to?: string) {
    return this.finance.overview(a.userId, from, to);
  }

  @Get('subscriptions')
  subscriptions(@CurrentActor() a: AuthenticatedActor, @Query('from') from?: string, @Query('to') to?: string) {
    return this.finance.subscriptions(a.userId, from, to);
  }

  @Get('credit-sales')
  creditSales(@CurrentActor() a: AuthenticatedActor, @Query('from') from?: string, @Query('to') to?: string) {
    return this.finance.creditSales(a.userId, from, to);
  }

  @Get('marketplace')
  marketplace(@CurrentActor() a: AuthenticatedActor, @Query('from') from?: string, @Query('to') to?: string) {
    return this.finance.marketplace(a.userId, from, to);
  }

  @Get('liabilities')
  liabilities(@CurrentActor() a: AuthenticatedActor) {
    return this.finance.liabilities(a.userId);
  }

  @Get('seller-ledger')
  sellerLedger(@CurrentActor() a: AuthenticatedActor, @Query('sellerId') sellerId?: string, @Query('type') type?: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.finance.sellerLedger(a.userId, { sellerId, type, from, to });
  }

  @Get('exports/:report')
  async export(@CurrentActor() a: AuthenticatedActor, @Param('report') report: string, @Req() req: Request, @Res() res: Response, @Query('from') from?: string, @Query('to') to?: string) {
    const { filename, csv } = await this.finance.exportCsv(a.userId, report, from, to, requestMeta(req));
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', `attachment; filename="${filename}"`);
    res.setHeader('cache-control', 'no-store');
    res.send(csv);
  }

  @Get('reconciliation/runs')
  runs(@CurrentActor() a: AuthenticatedActor) {
    return this.recon.runs(a.userId);
  }

  @Post('reconciliation/runs')
  @HttpCode(202)
  start(@CurrentActor() a: AuthenticatedActor, @Body() dto: ReconcileDto, @Req() req: Request) {
    return this.recon.start(a.userId, dto.from, dto.to, requestMeta(req));
  }

  @Get('reconciliation/cases')
  cases(@CurrentActor() a: AuthenticatedActor, @Query('status') status?: string, @Query('runId') runId?: string) {
    return this.recon.cases(a.userId, status, runId);
  }

  @Patch('reconciliation/cases/:id')
  updateCase(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CaseUpdateDto, @Req() req: Request) {
    return this.recon.updateCase(a.userId, id, dto, requestMeta(req));
  }
}
